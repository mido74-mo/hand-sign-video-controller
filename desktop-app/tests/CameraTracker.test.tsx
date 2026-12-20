import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CameraTracker } from '../src/components/CameraTracker';

const hoisted = vi.hoisted(() => ({
  createFromOptions: vi.fn(),
  detectForVideo: vi.fn(() => ({ landmarks: [], handedness: [] })),
  close: vi.fn(),
}));

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: {
    forVisionTasks: vi.fn(async () => ({})),
  },
  HandLandmarker: {
    createFromOptions: hoisted.createFromOptions,
  },
}));

function makeStream() {
  const track = { stop: vi.fn() };
  const stream = {
    getTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track };
}

describe('CameraTracker lifecycle', () => {
  let getUserMedia: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.createFromOptions.mockImplementation(async () => ({
      detectForVideo: hoisted.detectForVideo,
      close: hoisted.close,
    }));
    getUserMedia = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stops the camera stream when video.play() rejects after acquisition', async () => {
    const { stream, track } = makeStream();
    getUserMedia.mockResolvedValue(stream);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(
      new Error('play failed')
    );

    render(<CameraTracker autoStart />);

    await waitFor(() => {
      expect(screen.getByText(/Camera error: play failed/)).toBeInTheDocument();
    });
    expect(track.stop).toHaveBeenCalledTimes(1);
    const video = document.querySelector('video') as HTMLVideoElement;
    expect(video.srcObject).toBeNull();
  });

  it('stops a stream that resolves after the component unmounts', async () => {
    const { stream, track } = makeStream();
    let resolveStream: ((value: MediaStream) => void) | undefined;
    getUserMedia.mockReturnValue(
      new Promise<MediaStream>((resolve) => {
        resolveStream = resolve;
      })
    );

    const { unmount } = render(<CameraTracker autoStart />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());

    unmount();
    await act(async () => {
      resolveStream?.(stream);
      await Promise.resolve();
    });

    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('restarts tracking when control is enabled after a manual stop', async () => {
    const { stream } = makeStream();
    getUserMedia.mockResolvedValue(stream);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const { rerender, unmount } = render(<CameraTracker autoStart />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByText('Camera active')).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stop tracking' }));
    expect(
      screen.getByRole('button', { name: 'Start tracking' })
    ).toBeInTheDocument();

    rerender(<CameraTracker autoStart controlActive />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    unmount();
  });

  it('retries MediaPipe initialization from the error state', async () => {
    const { stream } = makeStream();
    getUserMedia.mockResolvedValue(stream);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    hoisted.createFromOptions
      .mockRejectedValueOnce(new Error('GPU init failed'))
      .mockRejectedValueOnce(new Error('CPU init failed'));

    render(<CameraTracker autoStart />);
    await waitFor(() =>
      expect(
        screen.getByText(/Camera error: CPU init failed/)
      ).toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry camera' }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByText('Camera active')).toBeInTheDocument()
    );
  });
});
