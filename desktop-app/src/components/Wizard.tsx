/**
 * Setup wizard (spec Phase D7).
 *
 * Multi-step onboarding: welcome → camera permission → record wake → record lock
 * → record action signs → accuracy check → finish.
 * Sets setupComplete when done.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { loadSigns } from '../storage/signs';
import { getSetupComplete, setSetupComplete } from '../storage/signs';
import type { ActionType, Sign } from '../types/sign';

const ACTION_LABELS: Record<ActionType, string> = {
  'play-pause': 'Play / pause',
  'mute-unmute': 'Mute / unmute',
  fullscreen: 'Fullscreen',
  next: 'Next',
  previous: 'Previous',
  'seek-forward': 'Seek forward',
  'seek-backward': 'Seek backward',
  'speed-up': 'Speed up',
  'speed-down': 'Speed down',
  'volume-up': 'Volume up',
  'volume-down': 'Volume down',
  'hold-speed': 'Hold for speed',
  scrub: 'Scrub',
  volume: 'Volume',
};

const ACTION_TYPES = Object.keys(ACTION_LABELS) as ActionType[];

export type Step =
  | 'welcome'
  | 'permission'
  | 'record-wake'
  | 'record-lock'
  | 'record-actions'
  | 'accuracy'
  | 'finish';

const STEPS: Step[] = [
  'welcome',
  'permission',
  'record-wake',
  'record-lock',
  'record-actions',
  'accuracy',
  'finish',
];

const STEP_TITLES: Record<Step, string> = {
  welcome: 'Welcome',
  permission: 'Camera permission',
  'record-wake': 'Record wake sign',
  'record-lock': 'Record lock sign',
  'record-actions': 'Record action signs',
  accuracy: 'Accuracy check',
  finish: 'You’re all set',
};

export interface WizardProps {
  /** Open the recorder for a sign (id, display name, optional wake/lock). */
  onRecordSign?: (id: string, name: string, reserved?: 'wake' | 'lock') => void;
  /** Open the accuracy test preselected to a sign. */
  onOpenAccuracy?: (signId: string) => void;
  /** Setup finished — navigate back to the control view. */
  onSetupComplete?: () => void;
  /** Step to start on (restored by the parent after visiting other views). */
  initialStep?: Step;
  /** Notified whenever the step changes so the parent can restore it. */
  onStepChange?: (step: Step) => void;
}

function Wizard({ onRecordSign, onOpenAccuracy, onSetupComplete, initialStep, onStepChange }: WizardProps) {
  const [step, setStepInternal] = useState<Step>(initialStep ?? 'welcome');
  const [setupDone, setSetupDone] = useState<boolean | null>(null);

  const setStep = useCallback(
    (nextStep: Step) => {
      setStepInternal(nextStep);
      onStepChange?.(nextStep);
    },
    [onStepChange]
  );

  useEffect(() => {
    const done = getSetupComplete();
    setSetupDone(done);
    if (done) setStepInternal('finish');
  }, []);

  const next = () => {
    const idx = STEPS.indexOf(step);
    if (idx < STEPS.length - 1) setStep(STEPS[idx + 1]);
  };

  const startRecording = (id: string, name: string, reserved?: 'wake' | 'lock') => {
    onRecordSign?.(id, name, reserved);
  };

  const completeSetup = async () => {
    await setSetupComplete(true);
    setSetupDone(true);
    setStep('finish');
    onSetupComplete?.();
  };

  return (
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif', maxWidth: 700 }}>
      <h1 style={{ fontSize: 20, margin: '0 0 8' }}>Setup wizard</h1>

      {/* Progress */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 20, fontSize: 12, color: '#64748b' }}>
        {STEPS.map((s, i) => {
          const active = s === step;
          const done = STEPS.indexOf(s) < STEPS.indexOf(step);
          return (
            <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {i > 0 && <span style={{ color: '#94a3b8' }}>›</span>}
              <span
                style={{
                  display: 'inline-block',
                  width: 20,
                  height: 20,
                  borderRadius: 50,
                  background: active ? '#2563eb' : done ? '#166534' : '#e2e8f0',
                  color: '#fff',
                  fontSize: 12,
                  fontWeight: 600,
                  textAlign: 'center',
                  lineHeight: '20px',
                }}
              >
                {done ? '✓' : i + 1}
              </span>
              <span style={{ fontWeight: active ? 600 : 400, color: active ? '#2563eb' : '#64748b' }}>
                {STEP_TITLES[s]}
              </span>
            </div>
          );
        })}
      </div>

      {step === 'welcome' && (
        <div>
          <h2 style={{ fontSize: 16, marginBottom: 8 }}>Welcome</h2>
          <p style={{ color: '#64748b', marginBottom: 12 }}>
            Set up hand-sign video control in a few steps. You’ll record a wake
            sign, a lock sign, and one sign per action you want to use.
          </p>
          <button onClick={next} style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer' }}>
            Get started
          </button>
        </div>
      )}

      {step === 'permission' && (
        <div>
          <h2 style={{ fontSize: 16, marginBottom: 8 }}>Camera permission</h2>
          <p style={{ color: '#64748b', marginBottom: 12 }}>
            Hand tracking uses your webcam locally. When you first enable
            control, Chrome will ask for camera permission. Grant it once and it
            will be remembered.
          </p>
          <button onClick={next} style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer' }}>
            Continue
          </button>
        </div>
      )}

      {step === 'record-wake' && (
        <div>
          <h2 style={{ fontSize: 16, marginBottom: 8 }}>Record wake sign</h2>
          <p style={{ color: '#64748b', marginBottom: 12 }}>
            Hold this sign to activate control. Record it now.
          </p>
          <button
            onClick={() => startRecording('wake', 'Wake sign', 'wake')}
            style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer' }}
          >
            Record wake sign
          </button>
        </div>
      )}

      {step === 'record-lock' && (
        <div>
          <h2 style={{ fontSize: 16, marginBottom: 8 }}>Record lock sign</h2>
          <p style={{ color: '#64748b', marginBottom: 12 }}>
            Hold this sign to return to locked (inactive) state. Record it now.
          </p>
          <button
            onClick={() => startRecording('lock', 'Lock sign', 'lock')}
            style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer' }}
          >
            Record lock sign
          </button>
        </div>
      )}

      {step === 'record-actions' && (
        <div>
          <h2 style={{ fontSize: 16, marginBottom: 8 }}>Record action signs</h2>
          <p style={{ color: '#64748b', marginBottom: 12 }}>
            Record one sign per action you want to control.
          </p>
          <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
            {ACTION_TYPES.map((action) => (
              <button
                key={action}
                onClick={() => startRecording(action, ACTION_LABELS[action])}
                style={{ padding: '8px 12px', fontSize: 13, textAlign: 'left', cursor: 'pointer', border: '1px solid #cbd5e1', background: '#fff', borderRadius: 6 }}
              >
                Record “{ACTION_LABELS[action]}” sign
              </button>
            ))}
          </div>
          <button onClick={next} style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer' }}>
            Continue
          </button>
        </div>
      )}

      {step === 'accuracy' && (
        <AccuracyStep onFinish={next} onOpenAccuracyTest={onOpenAccuracy} />
      )}

      {step === 'finish' && (
        <div>
          <h2 style={{ fontSize: 16, marginBottom: 8 }}>You’re all set</h2>
          <p style={{ color: '#64748b' }}>
            Hand sign video control is ready. Enable it from the popup or with
            the keyboard shortcut (Alt+Shift+H).
          </p>
          <button onClick={completeSetup} style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer' }}>
            Finish setup
          </button>
          {setupDone && (
            <p style={{ marginTop: 10, color: '#166534', fontSize: 13 }}>Setup complete.</p>
          )}
        </div>
      )}
    </div>
  );
}

function AccuracyStep({
  onFinish,
  onOpenAccuracyTest,
}: {
  onFinish: () => void;
  onOpenAccuracyTest?: (signId: string) => void;
}) {
  const [signs, setSigns] = useState<Sign[]>([]);

  useEffect(() => {
    const signsList = loadSigns();
    setSigns(signsList);
  }, []);

  const openAccuracyTest = (signId: string) => {
    onOpenAccuracyTest?.(signId);
  };

  return (
    <div>
      <h2 style={{ fontSize: 16, marginBottom: 8 }}>Accuracy check</h2>
      <p style={{ color: '#64748b', marginBottom: 12 }}>
        Try each recorded sign to confirm it's recognized reliably. Open the
        accuracy test for a sign, then perform it several times.
      </p>
      {signs.length === 0 ? (
        <p style={{ color: '#94a3b8', fontSize: 13, marginBottom: 12 }}>
          No signs recorded yet. You can still finish and record more later.
        </p>
      ) : (
        <>
          <div style={{ marginBottom: 12 }}>
            {signs.map((s) => (
              <div
                key={s.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '6px 10px',
                  border: '1px solid #e2e8f0',
                  borderRadius: 6,
                  marginBottom: 6,
                }}
              >
                <span style={{ fontSize: 13 }}>{s.name}</span>
                <span style={{ fontSize: 11, color: '#64748b', marginLeft: 'auto' }}>
                  {s.samples.length} samples
                </span>
                <button
                  onClick={() => openAccuracyTest(s.id)}
                  style={{ padding: '4px 10px', fontSize: 12, cursor: 'pointer', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 4 }}
                >
                  Test accuracy
                </button>
              </div>
            ))}
          </div>
          <button
            onClick={onFinish}
            style={{ padding: '8px 14px', fontSize: 14, cursor: 'pointer', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 6 }}
          >
            Continue
          </button>
        </>
      )}
    </div>
  );
}

export default Wizard;
