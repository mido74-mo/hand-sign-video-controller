import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import AccuracyTest from '../src/components/AccuracyTest';
import type { Sign } from '../src/types/sign';

const hoisted = vi.hoisted(() => ({
  cameraProps: null as { onResult?: (result: unknown) => void } | null,
  signs: [] as Sign[],
}));

vi.mock('../src/components/CameraTracker', async () => {
  const React = await import('react');
  return {
    default: (props: { onResult?: (result: unknown) => void }) => {
      hoisted.cameraProps = props;
      return React.createElement('div', { 'data-testid': 'camera' });
    },
  };
});

vi.mock('../src/storage/signs', () => ({
  loadSigns: () => hoisted.signs,
}));

function makeSign(id: string, name: string, vector: number[], handRole: 'left' | 'right' = 'right'): Sign {
  return {
    id,
    name,
    samples: [{ landmarks: vector, confidence: 0.9, timestamp: 0 }],
    handRole,
    createdAt: 0,
    updatedAt: 0,
  };
}

const vecA = new Array(63).fill(0);
const vecB = new Array(63).fill(0.15);

function emitPrediction(vector: number[]) {
  act(() => {
    hoisted.cameraProps?.onResult?.({
      hands: [
        { handedness: 'Right', landmarks: vector, confidence: 0.9, wrist: { x: 0.5, y: 0.5 } },
      ],
      timestamp: 1,
    });
  });
}

describe('AccuracyTest', () => {
  beforeEach(() => {
    hoisted.signs = [makeSign('a', 'Alpha', vecA), makeSign('b', 'Beta', vecB)];
    hoisted.cameraProps = null;
  });

  it('shows empty state when no signs recorded', () => {
    hoisted.signs = [];
    render(<AccuracyTest />);
    expect(screen.getByText(/No signs recorded yet/)).toBeInTheDocument();
  });

  it('counts one outcome per recognized-sign transition and stops at target', () => {
    render(<AccuracyTest initialSignId="a" />);

    const attemptsInput = document.querySelector('input[type="number"]') as HTMLInputElement;
    fireEvent.change(attemptsInput, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run test' }));

    // First recognized target sign -> 1 hit / 1 attempt.
    emitPrediction(vecA);
    expect(screen.getByText(/100% hit rate \(1\/1\)/)).toBeInTheDocument();
    // Same prediction repeated -> no extra attempt.
    emitPrediction(vecA);
    expect(screen.getByText(/100% hit rate \(1\/1\)/)).toBeInTheDocument();
    // Unmatched frame is ignored, not counted as a miss.
    emitPrediction(new Array(63).fill(1));
    expect(screen.getByText(/100% hit rate \(1\/1\)/)).toBeInTheDocument();
    // Wrong sign transition -> 2nd attempt, miss -> 50% hit rate and complete.
    emitPrediction(vecB);
    expect(screen.getByText(/50% hit rate \(1\/2\)/)).toBeInTheDocument();
    expect(screen.getByText(/Test complete/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run test' })).not.toBeDisabled();
  });

  it('uses the selected sign hand role', () => {
    hoisted.signs = [makeSign('a', 'Alpha', vecA, 'left')];
    render(<AccuracyTest initialSignId="a" />);
    fireEvent.click(screen.getByRole('button', { name: 'Run test' }));

    // Right-hand input is ignored for a left-hand sign.
    emitPrediction(vecA);
    expect(screen.queryByText(/hit rate/)).not.toBeInTheDocument();

    act(() => {
      hoisted.cameraProps?.onResult?.({
        hands: [
          { handedness: 'Left', landmarks: vecA, confidence: 0.9, wrist: { x: 0.5, y: 0.5 } },
        ],
        timestamp: 1,
      });
    });
    expect(screen.getByText(/100% hit rate \(1\/1\)/)).toBeInTheDocument();
  });

  it('resets result when selection changes', () => {
    const { container } = render(<AccuracyTest initialSignId="a" />);
    fireEvent.click(screen.getByRole('button', { name: 'Run test' }));
    emitPrediction(vecA);
    expect(screen.getByText(/100% hit rate/)).toBeInTheDocument();

    const select = container.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'b' } });
    expect(screen.queryByText(/hit rate/)).not.toBeInTheDocument();
    expect(screen.getByText('Ready to test')).toBeInTheDocument();
  });
});
