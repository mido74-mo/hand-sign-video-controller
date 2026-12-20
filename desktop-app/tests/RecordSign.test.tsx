import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecordSign } from '../src/components/RecordSign';
import type { TrackerResult } from '../src/components/CameraTracker';
import type { Sign } from '../src/types/sign';

const hoisted = vi.hoisted(() => ({
  cameraProps: null as null | { onResult?: (result: TrackerResult) => void },
}));

vi.mock('../src/components/CameraTracker', async () => {
  const React = await import('react');
  return {
    default: (props: { onResult?: (result: TrackerResult) => void }) => {
      hoisted.cameraProps = props;
      return React.createElement('div', { 'data-testid': 'camera' });
    },
  };
});

function frame(
  timestamp: number,
  hands: TrackerResult['hands']
): TrackerResult {
  return { hands, timestamp };
}

function hand(handedness: 'Left' | 'Right', value: number) {
  return {
    handedness,
    landmarks: new Array(63).fill(value),
    confidence: 0.9,
    wrist: { x: 0.5, y: 0.5 },
  };
}

describe('RecordSign', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    hoisted.cameraProps = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('captures the selected hand and keeps reserved/action mutually exclusive', () => {
    const onSignRecorded = vi.fn<(sign: Sign) => void>();
    render(
      <RecordSign
        onSignRecorded={onSignRecorded}
        initialHandRole="left"
        reserved="wake"
        action="play-pause"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText('Hold the sign. Do not move.')).toBeInTheDocument();

    // Frames from the non-selected hand are ignored.
    act(() => {
      for (let i = 0; i < 20; i += 1) {
        hoisted.cameraProps?.onResult?.(
          frame(i * 33, [hand('Right', 0.2)])
        );
      }
    });
    expect(onSignRecorded).not.toHaveBeenCalled();
    expect(screen.getByText('0 / 40 frames')).toBeInTheDocument();

    // 40 frames from the selected hand auto-complete the recording.
    act(() => {
      for (let i = 0; i < 40; i += 1) {
        hoisted.cameraProps?.onResult?.(
          frame(1000 + i * 33, [hand('Left', 0.4), hand('Right', 0.2)])
        );
      }
    });

    expect(onSignRecorded).toHaveBeenCalledTimes(1);
    const sign = onSignRecorded.mock.calls[0][0];
    expect(sign.handRole).toBe('left');
    expect(sign.reserved).toBe('wake');
    expect(sign.action).toBeUndefined();
    expect(sign.samples).toHaveLength(40);
    expect(sign.samples.every((s) => s.confidence >= 0.5)).toBe(true);
    expect(sign.samples[0].landmarks[0]).toBe(0.4);
  });
});
