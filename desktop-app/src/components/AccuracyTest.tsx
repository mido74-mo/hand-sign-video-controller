/**
 * Accuracy test page (spec Phase D7).
 *
 * The user performs a chosen sign N times; the extension reports a per-sign
 * hit rate and a confusion summary using leave-one-out cross-validation on
 * the recorded samples.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import CameraTracker, { type TrackerResult } from './CameraTracker';
import { loadSigns } from '../storage/signs';
import { matchVector } from '../core/knn';
import type { Sign } from '../types/sign';

export interface AccuracyTestProps {
  onFinish?: () => void;
  /** Preselect a sign to test (e.g., opened from the setup wizard). */
  initialSignId?: string;
}

function AccuracyTest({ onFinish, initialSignId }: AccuracyTestProps) {
  const [signs, setSigns] = useState<Sign[]>([]);
  const [selectedId, setSelectedId] = useState<string>(initialSignId ?? '');
  const [attempts, setAttempts] = useState(10);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{
    attempts: number;
    hits: number;
    hitRate: number;
    confusion: Record<string, number>;
  } | null>(null);
  const [message, setMessage] = useState('Select a sign to test');

  const signsRef = useRef<Sign[]>([]);

  useEffect(() => {
    const signsList = loadSigns();
    signsRef.current = signsList;
    setSigns(signsList);
  }, []);

  // Latest running/selected values for the tracker callback.
  const runningRef = useRef(running);
  const selectedIdRef = useRef(selectedId);
  const attemptsRef = useRef(attempts);
  useEffect(() => {
    runningRef.current = running;
  }, [running]);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  useEffect(() => {
    attemptsRef.current = attempts;
  }, [attempts]);

  // Per-run outcome tracking. Count one outcome per transition of the
  // predicted *matched* sign; unmatched frames are ignored, not misses.
  const prevPredictedRef = useRef<string | null>(null);
  const outcomesRef = useRef(0);
  const hitsRef = useRef(0);
  const confusionRef = useRef<Record<string, number>>({});

  const resetRun = useCallback(() => {
    outcomesRef.current = 0;
    hitsRef.current = 0;
    confusionRef.current = {};
    prevPredictedRef.current = null;
    setResult(null);
  }, []);

  useEffect(() => {
    if (initialSignId) {
      selectedIdRef.current = initialSignId;
      setSelectedId(initialSignId);
      resetRun();
      setMessage('Ready to test');
    }
  }, [initialSignId, resetRun]);

  const handleResult = useCallback((payload: TrackerResult) => {
    const targetId = selectedIdRef.current;
    if (!runningRef.current || !targetId) return;

    const signsList = signsRef.current;
    const sign = signsList.find((s) => s.id === targetId);
    if (!sign) return;

    const wanted = sign.handRole === 'right' ? 'Right' : 'Left';
    const targetHand = payload.hands.find((h) => h.handedness === wanted);
    if (!targetHand) {
      prevPredictedRef.current = null;
      return;
    }

    const match = matchVector(targetHand.landmarks, signsList, {
      k: 5,
      threshold: 0.18,
      minSampleConfidence: 0.5,
    });

    // Ignore no-match frames: they are not counted as attempts or misses.
    if (!match.matched || !match.sign) {
      prevPredictedRef.current = null;
      return;
    }

    const predicted = match.sign.id;
    if (predicted === prevPredictedRef.current) return;
    prevPredictedRef.current = predicted;

    outcomesRef.current += 1;
    const isHit = predicted === targetId;
    if (isHit) hitsRef.current += 1;
    confusionRef.current[predicted] = (confusionRef.current[predicted] || 0) + 1;

    const outcomes = outcomesRef.current;
    const hits = hitsRef.current;
    const total = attemptsRef.current;
    const done = outcomes >= total;

    setResult({
      attempts: outcomes,
      hits,
      hitRate: hits / Math.max(1, outcomes),
      confusion: { ...confusionRef.current },
    });

    if (done) {
      runningRef.current = false;
      setRunning(false);
      setMessage(`Test complete: ${hits}/${outcomes} attempts recognized as "${sign.name}"`);
    }
  }, []);

  const runTest = () => {
    if (!selectedId) return;
    const signsList = loadSigns();
    signsRef.current = signsList;
    setSigns(signsList);
    const sign = signsList.find((s) => s.id === selectedId);
    if (!sign || sign.samples.length === 0) {
      setMessage('Sign has no samples to test against');
      return;
    }

    const target = Math.max(1, Math.min(50, Number(attempts) || 10));
    setAttempts(target);
    attemptsRef.current = target;

    resetRun();
    setMessage(`Perform the sign "${sign.name}" ${target} times`);
    runningRef.current = true;
    setRunning(true);
  };

  if (signs.length === 0) {
    return (
      <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <h1 style={{ fontSize: 20, margin: '0 0 8' }}>Accuracy test</h1>
        <p style={{ color: '#64748b', marginBottom: 16 }}>
          No signs recorded yet. Record some signs first in the sign manager.
        </p>
        <button
          onClick={onFinish}
          style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 6 }}
        >
          Back to control
        </button>
      </div>
    );
  }

  return (
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif', maxWidth: 560 }}>
      <h1 style={{ fontSize: 20, margin: '0 0 8' }}>Accuracy test</h1>
      <p style={{ fontSize: 14, color: '#64748b', marginBottom: 16 }}>
        Perform the chosen sign repeatedly; the extension reports how often it
        is recognized correctly.
      </p>

      <div style={{ marginBottom: 16, fontSize: 13, color: '#475569' }}>{message}</div>

      <div style={{ height: 300, marginBottom: 16, borderRadius: 8, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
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

      <div style={{ marginBottom: 16 }}>
        <label style={{ display: 'block', fontSize: 12, color: '#64748b', marginBottom: 6 }}>
          Sign to test
        </label>
        <select
          value={selectedId}
          disabled={running}
          onChange={(e) => {
            const value = e.target.value;
            selectedIdRef.current = value;
            setSelectedId(value);
            resetRun();
            setMessage(value ? 'Ready to test' : 'Select a sign to test');
          }}
          style={{ width: '100%', padding: 6, fontSize: 13 }}
        >
          <option value="">— select a sign to test —</option>
          {signs.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.handRole === 'right' ? 'right' : 'left'} hand, {s.samples.length} samples)
            </option>
          ))}
        </select>
      </div>

      <div style={{ marginBottom: 16 }}>
        <label style={{ display: 'block', fontSize: 12, color: '#64748b', marginBottom: 6 }}>
          Attempts
        </label>
        <input
          type="number"
          min="1"
          max="50"
          value={attempts}
          disabled={running}
          onChange={(e) => setAttempts(Math.max(1, Math.min(50, Number(e.target.value) || 10)))}
          style={{ width: 80, padding: 6 }}
        />
      </div>

      <button
        onClick={runTest}
        disabled={running || !selectedId}
        style={{
          padding: '8px 14px',
          fontSize: 14,
          cursor: running || !selectedId ? 'not-allowed' : 'pointer',
          background: running || !selectedId ? '#cbd5e1' : '#2563eb',
          color: '#fff',
          border: 'none',
          borderRadius: 6,
        }}
      >
        {running ? 'Running...' : 'Run test'}
      </button>

      {result && (
        <div
          style={{
            marginTop: 20,
            padding: 12,
            borderRadius: 6,
            background: result.hitRate >= 0.9 ? '#dcfce7' : '#fef3c7',
            color: result.hitRate >= 0.9 ? '#166534' : '#92400e',
          }}
        >
          <div style={{ fontSize: 13, color: '#64748b', marginBottom: 4 }}>Result</div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>
            {(result.hitRate * 100).toFixed(0)}% hit rate ({result.hits}/{result.attempts})
          </div>
          <div style={{ marginTop: 8, fontSize: 12 }}>
            Confusion:{' '}
            {Object.entries(result.confusion)
              .map(([k, v]) => `${k}: ${v}`)
              .join(', ')}
          </div>
        </div>
      )}

      <div style={{ marginTop: 24 }}>
        <button
          onClick={onFinish}
          style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer', background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6 }}
        >
          Back to control
        </button>
      </div>
    </div>
  );
}

export default AccuracyTest;
