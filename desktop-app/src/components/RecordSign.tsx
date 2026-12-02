/**
 * Sign recording component (spec Phase D3).
 *
 * Guides the user through recording a sign:
 *  1. Countdown (3 seconds) to get ready
 *  2. Capture ~40 frames while holding the sign steadily
 *  3. Discard low-confidence frames
 *  4. Show progress and save the sign
 *
 * Works with the camera tracker: listens for HAND_LANDMARKS events and
 * captures frames during the recording window.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Sign, HandRole } from '../types/sign';

export interface RecordSignProps {
  onSignRecorded: (sign: Sign) => void;
  onCancel?: () => void;
  initialHandRole?: HandRole;
}

interface RecordSignState {
  status: 'idle' | 'countdown' | 'recording' | 'done' | 'error';
  frame: number;
  targetFrames: number;
  message: string;
  capturedFrames: { landmarks: number[]; confidence: number; timestamp: number }[];
}

const TARGET_FRAMES = 40;
const COUNTDOWN_SECONDS = 3;
const MIN_CONFIDENCE = 0.5;

export function RecordSign({ onSignRecorded, onCancel, initialHandRole = 'right' }: RecordSignProps) {
  const [state, setState] = useState<RecordSignState>({
    status: 'idle',
    frame: 0,
    targetFrames: TARGET_FRAMES,
    message: 'Ready to record',
    capturedFrames: [],
  });
  const [handRole, setHandRole] = useState<HandRole>(initialHandRole);
  const rafRef = useRef<number | null>(null);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  // Listen for landmarks from camera tracker
  useEffect(() => {
    if (!window.electronAPI) return;

    const unsub = window.electronAPI.on(
      'hand-landmarks',
      (...args: unknown[]) => {
        const payload = args[1] as { hands: Array<{ handedness: string; landmarks: number[]; confidence: number; wrist: { x: number; y: number } }>; timestamp: number };
        if (state.status !== 'recording') return;

        const hands = payload.hands;
        const matchingHand = hands.find((h) => h.handedness === handRole);
        if (matchingHand && matchingHand.confidence >= MIN_CONFIDENCE) {
          setState((prev) => ({
            ...prev,
            capturedFrames: [...prev.capturedFrames, {
              landmarks: matchingHand.landmarks,
              confidence: matchingHand.confidence,
              timestamp: payload.timestamp,
            }],
            frame: prev.capturedFrames.length + 1,
          }));
        }
      }
    );
    return unsub;
  }, [state.status, handRole]);

  const startRecording = useCallback(() => {
    setState({
      status: 'countdown',
      frame: 0,
      targetFrames: TARGET_FRAMES,
      message: 'Get ready...',
      capturedFrames: [],
    });
  }, []);

  const cancelRecording = useCallback(() => {
    setState({
      status: 'idle',
      frame: 0,
      targetFrames: TARGET_FRAMES,
      message: 'Cancelled',
      capturedFrames: [],
    });
    onCancel?.();
  }, [onCancel]);

  const completeRecording = useCallback(() => {
    const { capturedFrames } = state;
    const validFrames = capturedFrames.filter((f) => f.confidence >= MIN_CONFIDENCE);

    if (validFrames.length < 10) {
      setState({
        status: 'error',
        frame: state.frame,
        targetFrames: TARGET_FRAMES,
        message: `Too few valid frames (${validFrames.length}). Need at least 10.`,
        capturedFrames: [],
      });
      return;
    }

    const sign: Sign = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`,
      name: `Sign ${Date.now().toString(36).slice(2, 6)}`,
      samples: validFrames.map((f, _i) => ({
        landmarks: f.landmarks,
        confidence: f.confidence,
        timestamp: f.timestamp,
      })),
      handRole,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    onSignRecorded(sign);
    setState({
      status: 'done',
      frame: state.frame,
      targetFrames: TARGET_FRAMES,
      message: 'Sign recorded!',
      capturedFrames: [],
    });
  }, [state, handRole, onSignRecorded]);

  // Countdown and recording frame loop
  useEffect(() => {
    if (state.status === 'countdown') {
      let seconds = COUNTDOWN_SECONDS;
      setState((prev) => ({ ...prev, message: `${seconds}...` }));

      const interval = setInterval(() => {
        seconds -= 1;
        if (seconds > 0) {
          setState((prev) => ({ ...prev, message: `${seconds}...` }));
        } else {
          setState((prev) => ({ ...prev, status: 'recording', frame: 0, message: 'Hold the sign steadily...' }));
        }
      }, 1000);

      return () => clearInterval(interval);
    }

    if (state.status === 'recording' && state.frame >= state.targetFrames) {
      completeRecording();
    }
  }, [state.status, state.frame, state.targetFrames, completeRecording]);

  const progress = state.targetFrames > 0 ? (state.frame / state.targetFrames) * 100 : 0;

  return (
    <div
      style={{
        padding: 24,
        fontFamily: 'system-ui, sans-serif',
        maxWidth: 560,
        margin: '0 auto',
      }}
    >
      <h1 style={{ fontSize: 20, margin: '0 0 8' }}>Record sign</h1>
      <p style={{ fontSize: 14, color: '#64748b', marginBottom: 16 }}>
        {state.status === 'idle'
          ? 'Hold your hand steadily while frames are captured.'
          : state.status === 'countdown'
          ? 'Get into position...'
          : state.status === 'recording'
          ? 'Hold the sign. Do not move.'
          : state.status === 'done'
          ? 'Sign captured successfully!'
          : 'Recording failed — try again.'}
      </p>

      {state.status === 'idle' && (
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: 12, color: '#64748b', marginBottom: 6 }}>
            Hand role
          </label>
          <select
            value={handRole}
            onChange={(e) => setHandRole(e.target.value as HandRole)}
            style={{ width: 140, padding: 6 }}
          >
            <option value="right">Right hand</option>
            <option value="left">Left hand</option>
          </select>
        </div>
      )}

      <div style={{ marginBottom: 16, fontSize: 13, color: '#475569' }}>
        {state.message}
      </div>

      <div style={{ background: '#e2e8f0', height: 10, borderRadius: 5, marginBottom: 16, overflow: 'hidden' }}>
        <div
          style={{
            background: '#2563eb',
            height: '100%',
            width: `${Math.min(progress, 100)}%`,
            transition: 'width 0.2s',
          }}
        />
      </div>

      <div style={{ textAlign: 'center', fontSize: 12, color: '#64748b', marginBottom: 20 }}>
        {state.frame} / {state.targetFrames} frames
      </div>

      <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
        {state.status === 'idle' && (
          <button
            onClick={startRecording}
            style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 6 }}
          >
            Start recording
          </button>
        )}
        {(state.status === 'countdown' || state.status === 'recording') && (
          <button
            onClick={cancelRecording}
            style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: 6 }}
          >
            Cancel
          </button>
        )}
        {state.status === 'done' && (
          <>
            <button
              onClick={() => {
                setState({
                  status: 'idle',
                  frame: 0,
                  targetFrames: TARGET_FRAMES,
                  message: 'Ready to record',
                  capturedFrames: [],
                });
              }}
              style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 6 }}
            >
              Done
            </button>
            <button
              onClick={() => {
                setState({
                  status: 'idle',
                  frame: 0,
                  targetFrames: TARGET_FRAMES,
                  message: 'Ready to record',
                  capturedFrames: [],
                });
              }}
              style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer', background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6 }}
            >
              Record another
            </button>
          </>
        )}
        {state.status === 'error' && (
          <button
            onClick={() => {
              setState({
                status: 'idle',
                frame: 0,
                targetFrames: TARGET_FRAMES,
                message: 'Ready to record',
                capturedFrames: [],
              });
            }}
            style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer', background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6 }}
          >
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
