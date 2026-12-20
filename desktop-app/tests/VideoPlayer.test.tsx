import { createRef } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import VideoPlayer, {
  toMediaUrl,
  type VideoPlayerMethods,
} from '../src/components/VideoPlayer';

function setMediaProp(el: HTMLVideoElement, prop: string, value: unknown) {
  Object.defineProperty(el, prop, { value, configurable: true, writable: true });
}

describe('VideoPlayer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders Open File button', () => {
    render(<VideoPlayer />);
    expect(screen.getByText('Open File')).toBeInTheDocument();
  });

  describe('toMediaUrl', () => {
    it('passes through existing URL schemes', () => {
      expect(toMediaUrl('blob:http://localhost/abc')).toBe('blob:http://localhost/abc');
      expect(toMediaUrl('media:///tmp/a.mp4')).toBe('media:///tmp/a.mp4');
      expect(toMediaUrl('https://example.com/a.mp4')).toBe('https://example.com/a.mp4');
      expect(toMediaUrl('file:///tmp/a.mp4')).toBe('file:///tmp/a.mp4');
    });

    it('encodes POSIX path segments', () => {
      expect(toMediaUrl('/tmp/test dir/clip 1.mp4')).toBe(
        'media:///tmp/test%20dir/clip%201.mp4'
      );
    });

    it('converts Windows drive paths', () => {
      expect(toMediaUrl('C:\\Users\\me\\clip 1.mp4')).toBe(
        'media:///C:/Users/me/clip%201.mp4'
      );
    });
  });

  describe('imperative methods', () => {
    function setup() {
      const play = vi
        .spyOn(HTMLMediaElement.prototype, 'play')
        .mockImplementation(() => Promise.resolve());
      const pause = vi
        .spyOn(HTMLMediaElement.prototype, 'pause')
        .mockImplementation(() => {});
      const load = vi
        .spyOn(HTMLMediaElement.prototype, 'load')
        .mockImplementation(() => {});
      const ref = createRef<VideoPlayerMethods>();
      render(<VideoPlayer ref={ref} />);
      const video = document.querySelector('video') as HTMLVideoElement;
      setMediaProp(video, 'duration', 100);
      setMediaProp(video, 'currentTime', 10);
      setMediaProp(video, 'volume', 0.5);
      setMediaProp(video, 'playbackRate', 1);
      setMediaProp(video, 'muted', true);
      setMediaProp(video, 'paused', false);
      return { ref, video, play, pause, load };
    }

    it('seeks, clamps and reports getters', () => {
      const { ref, video } = setup();
      const api = ref.current!;

      expect(api.getCurrentTime()).toBe(10);
      expect(api.getDuration()).toBe(100);
      expect(api.getVolume()).toBe(0.5);
      expect(api.getPlaybackRate()).toBe(1);
      expect(api.isPaused()).toBe(false);
      expect(video.currentTime).toBe(10);

      act(() => api.seekTo(150));
      expect(video.currentTime).toBe(100);
      expect(api.getCurrentTime()).toBe(100);

      act(() => api.seekTo(-5));
      expect(video.currentTime).toBe(0);

      act(() => api.seekForward(10));
      expect(video.currentTime).toBe(10);
      act(() => api.seekBackward(15));
      expect(video.currentTime).toBe(0);
    });

    it('adjusts and clamps volume and unmutes', () => {
      const { ref, video } = setup();
      const api = ref.current!;

      act(() => api.setVolume(0.3));
      expect(video.volume).toBeCloseTo(0.3);
      expect(video.muted).toBe(false);

      act(() => api.volumeUp(0.1));
      expect(video.volume).toBeCloseTo(0.4);
      act(() => api.volumeUp(5));
      expect(video.volume).toBe(1);
      act(() => api.volumeDown(5));
      expect(video.volume).toBe(0);

      act(() => api.muteUnmute());
      expect(video.muted).toBe(true);
      act(() => api.muteUnmute());
      expect(video.muted).toBe(false);
    });

    it('adjusts and clamps playback rate', () => {
      const { ref, video } = setup();
      const api = ref.current!;

      act(() => api.setRate(1.5));
      expect(video.playbackRate).toBeCloseTo(1.5);
      act(() => api.rateUp(1));
      expect(video.playbackRate).toBe(2);
      act(() => api.rateDown(5));
      expect(video.playbackRate).toBe(0.5);
    });

    it('playPause toggles play/pause based on paused state', () => {
      const { ref, video, play, pause } = setup();
      const api = ref.current!;

      setMediaProp(video, 'paused', true);
      act(() => api.playPause());
      expect(play).toHaveBeenCalledTimes(1);

      setMediaProp(video, 'paused', false);
      act(() => api.playPause());
      expect(pause).toHaveBeenCalledTimes(1);
    });

    it('loadVideo sets media:// src, loads and starts playback', () => {
      const { ref, video, play, load } = setup();
      const api = ref.current!;

      act(() => api.loadVideo('/tmp/test dir/clip 1.mp4'));
      expect(video.src).toContain('media:///tmp/test%20dir/clip%201.mp4');
      expect(load).toHaveBeenCalledTimes(1);
      expect(play).toHaveBeenCalledTimes(1);
    });
  });
});
