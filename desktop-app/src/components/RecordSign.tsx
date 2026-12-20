/**
 * Sign recording component (spec Phase D3).
 *
 * Guides the user through recording a sign:
 *  1. Countdown (3 seconds) to get ready
 *  2. Capture ~40 frames while holding the sign steadily
 *  3. Discard low-confidence frames
 *   4. Show progress and save the sign
 *
 * Owns its own CameraTracker and captures frames through its onResult
 * callback while recording.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import CameraTracker, { type TrackerResult } from './CameraTracker';
import type { Sign, HandRole, ActionType } from '../types/sign';

export interface RecordSignProps {
  onSignRecorded: (sign: Sign) => void;
  onCancel?: () => void;
  initialHandRole?: HandRole;
  /** Display name for the recorded sign (defaults to an auto-generated one). */
  signName?: string;
  /** Stamp the sign as the reserved wake/lock control sign. */
  reserved?: 'wake' | 'lock';
  /** Stamp the sign with a control action. */
  action?: ActionType;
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

export function RecordSign({
  onSignRecorded,
  onCancel,
  initialHandRole = 'right',
  signName,
  reserved,
  action,
}: RecordSignProps) {
  const [state, setState] = useState<RecordSignState>({
    status: 'idle',
    frame: 0,
    targetFrames: TARGET_FRAMES,
    message: 'Ready to record',
    capturedFrames: [],
  });
  const [handRole, setHandRole] = useState<HandRole>(initialHandRole);

  // Latest status/handRole for the tracker callback (stable identity, so the
  // frame loop never restarts because of a re-render).
  const statusRef = useRef(state.status);
  const handRoleRef = useRef(handRole);
  useEffect(() => {
    statusRef.current = state.status;
  }, [state.status]);
  useEffect(() => {
    handRoleRef.current = handRole;
  }, [handRole]);

  // Capture frames from the camera tracker while recording.
  const handleResult = useCallback((result: TrackerResult) => {
    if (statusRef.current !== 'recording') return;

    const wanted = handRoleRef.current === 'right' ? 'Right' : 'Left';
    const matchingHand = result.hands.find((h) => h.handedness === wanted);
    if (matchingHand && matchingHand.confidence >= MIN_CONFIDENCE) {
      setState((prev) => {
        if (prev.status !== 'recording') return prev;
        return {
          ...prev,
          capturedFrames: [...prev.capturedFrames, {
            landmarks: matchingHand.landmarks,
            confidence: matchingHand.confidence,
            timestamp: result.timestamp,
          }],
          frame: prev.capturedFrames.length + 1,
        };
      });
    }
  }, []);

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
      name: signName ?? `Sign ${Date.now().toString(36).slice(2, 6)}`,
      samples: validFrames.map((f, _i) => ({
        landmarks: f.landmarks,
        confidence: f.confidence,
        timestamp: f.timestamp,
      })),
      handRole,
      // Reserved signs (wake/lock) and action signs are mutually exclusive.
      reserved,
      action: reserved ? undefined : action,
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
  }, [state, handRole, onSignRecorded, signName, reserved, action]);

  // Latest completeRecording for the completion effect below. Kept in a ref
  // because completeRecording's identity changes on every state update —
  // the countdown effect must not depend on it, or its own setState calls
  // would reset the timer forever (countdown stuck at "3...").
  const completeRecordingRef = useRef(completeRecording);
  useEffect(() => {
    completeRecordingRef.current = completeRecording;
  });

  // Countdown — depends only on status so state updates can't reset it.
  useEffect(() => {
    if (state.status !== 'countdown') return;

    let seconds = COUNTDOWN_SECONDS;
    setState((prev) => ({ ...prev, message: `${seconds}...` }));

    const interval = setInterval(() => {
      seconds -= 1;
      if (seconds > 0) {
        setState((prev) => ({ ...prev, message: `${seconds}...` }));
      } else {
        clearInterval(interval);
        setState((prev) => ({ ...prev, status: 'recording', frame: 0, message: 'Hold the sign steadily...' }));
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [state.status]);

  // Auto-complete once enough frames are captured.
  useEffect(() => {
    if (state.status === 'recording' && state.frame >= state.targetFrames) {
      completeRecordingRef.current();
    }
  }, [state.status, state.frame, state.targetFrames]);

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

      <div style={{ height: 320, marginBottom: 16, borderRadius: 8, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
        <CameraTracker
          autoStart
          config={{
            modelPath: './models/hand_landmarker.task',
            wasmBasePath: './models/',
            numHands: 2,
            minDetectionConfidence: 0.5,
            minPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          }}
          onResult={handleResult}
        />
      </div>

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
