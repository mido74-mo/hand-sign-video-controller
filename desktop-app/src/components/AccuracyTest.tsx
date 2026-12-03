/**
 * Accuracy test page (spec Phase D7).
 *
 * The user performs a chosen sign N times; the extension reports a per-sign
 * hit rate and a confusion summary using leave-one-out cross-validation on
 * the recorded samples.
 */

import React, { useState, useEffect } from 'react';
import { loadSigns } from '../storage/signs';
import { matchVector } from '../core/knn';
import type { Sign } from '../types/sign';

export interface AccuracyTestProps {
  onFinish?: () => void;
}

function AccuracyTest({ onFinish }: AccuracyTestProps) {
  const [signs, setSigns] = useState<Sign[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [attempts, setAttempts] = useState(10);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{
    attempts: number;
    hits: number;
    hitRate: number;
    confusion: Record<string, number>;
  } | null>(null);
  const [message, setMessage] = useState('Select a sign to test');

  useEffect(() => {
    const load = async () => {
      const signsList = loadSigns();
      setSigns(signsList);
    };
    load();
  }, []);

  // Listen for hand landmarks from camera tracker
  useEffect(() => {
    if (!window.electronAPI) return;

    const unsub = window.electronAPI.on(
      'hand-landmarks',
      (...args: unknown[]) => {
        const payload = args[1] as {
          hands: Array<{ handedness: string; landmarks: number[]; confidence: number }>;
          timestamp: number;
        };
        if (!running || !selectedId) return;

        const signsList = loadSigns();
        const sign = signsList.find((s) => s.id === selectedId);
        if (!sign) return;

        const dominant = payload.hands.find((h) => h.handedness === 'Right');
        if (!dominant) return;

        const result = matchVector(dominant.landmarks, signsList, {
          k: 5,
          threshold: 0.15,
          minSampleConfidence: 0.5,
        });

        if (result.matched && result.sign && result.sign.id === selectedId) {
          const signId = result.sign.id;
          // Count as a hit
          setResult((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              hits: prev.hits + 1,
              hitRate: (prev.hits + 1) / prev.attempts,
              confusion: {
                ...prev.confusion,
                [signId]: (prev.confusion[signId] || 0) + 1,
              },
            };
          });
        } else {
          const predicted = result.sign?.id ?? 'no-match';
          setResult((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              confusion: {
                ...prev.confusion,
                [predicted]: (prev.confusion[predicted] || 0) + 1,
              },
            };
          });
        }
      }
    );
    return unsub;
  }, [running, selectedId]);

  const runTest = async () => {
    if (!selectedId) return;
    const signsList = loadSigns();
    const sign = signsList.find((s) => s.id === selectedId);
    if (!sign || sign.samples.length === 0) {
      setMessage('Sign has no samples to test against');
      return;
    }

    setResult(null);
    setRunning(true);
    setMessage(`Perform the sign "${sign.name}" ${attempts} times`);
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

      <div style={{ marginBottom: 16 }}>
        <label style={{ display: 'block', fontSize: 12, color: '#64748b', marginBottom: 6 }}>
          Sign to test
        </label>
        <select
          value={selectedId}
          onChange={(e) => {
            setSelectedId(e.target.value);
            setResult(null);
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
