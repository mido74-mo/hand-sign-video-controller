/**
 * Sign manager component (spec Phase D6).
 *
 * List, rename, re-record, delete, assign actions, per-sign accuracy,
 * conflict warnings, import/export. Changes are pushed to localStorage live
 * so the running recognizer updates without a reload.
 */

import React, { useEffect, useState } from 'react';
import { updateSign, deleteSign, loadSigns, saveMappings, loadMappings, exportData, importData } from '../storage/signs';
import { checkConflict } from '../core/knn';
import type { Sign, SignMapping, ActionType } from '../types/sign';

const ACTIONS: ActionType[] = [
  'play-pause',
  'mute-unmute',
  'fullscreen',
  'next',
  'previous',
  'seek-forward',
  'seek-backward',
  'speed-up',
  'speed-down',
  'volume-up',
  'volume-down',
  'hold-speed',
  'scrub',
  'volume',
];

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
  'hold-speed': 'Hold-for-speed',
  scrub: 'Scrub',
  volume: 'Volume',
  'volume-up': 'Volume up',
  'volume-down': 'Volume down',
};

function SignManager() {
  const [signs, setSigns] = useState<Sign[]>([]);
  const [mappings, setMappings] = useState<SignMapping[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [assignAction, setAssignAction] = useState<ActionType | null>(null);
  const [message, setMessage] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  const notify = (text: string, kind: 'ok' | 'error' = 'ok') => {
    setMessage({ text, kind });
    setTimeout(() => setMessage(null), 3000);
  };

  useEffect(() => {
    load();
  }, []);

  const load = async () => {
    const [signsList, mappingsList] = [loadSigns(), loadMappings()];
    setSigns(signsList);
    setMappings(mappingsList);
    setLoading(false);
  };

  // Action currently assigned to a sign (one sign per action enforced).
  // Reserved signs (wake/lock) and orphaned/unknown mappings are ignored.
  const reservedIds = new Set(signs.filter((s) => s.reserved).map((s) => s.id));
  const signIds = new Set(signs.map((s) => s.id));
  const isKnownAction = (value: unknown): value is ActionType =>
    typeof value === 'string' && (ACTIONS as string[]).includes(value);
  const activeMappings = mappings.filter(
    (m) => signIds.has(m.signId) && !reservedIds.has(m.signId) && isKnownAction(m.action)
  );
  const actionBySign = new Map<string, ActionType>();
  for (const m of activeMappings) actionBySign.set(m.signId, m.action);
  // Mirror App's fallback to the action stamped on the sign (wizard
  // recordings) when no explicit mapping exists, so one sign per action is
  // enforced across both sources.
  for (const sign of signs) {
    if (reservedIds.has(sign.id) || actionBySign.has(sign.id)) continue;
    if (isKnownAction(sign.action)) actionBySign.set(sign.id, sign.action);
  }
  const actionTakenBy = new Map<ActionType, string>();
  for (const [signId, action] of actionBySign) {
    if (!actionTakenBy.has(action)) actionTakenBy.set(action, signId);
  }

  // Conflict map: signId -> array of conflicting signIds
  const conflictMap = new Map<string, string[]>();
  for (let i = 0; i < signs.length; i += 1) {
    for (let j = i + 1; j < signs.length; j += 1) {
      const { conflicting } = checkConflict(signs[i], signs[j], 0.12);
      if (conflicting) {
        if (!conflictMap.has(signs[i].id)) conflictMap.set(signs[i].id, []);
        if (!conflictMap.has(signs[j].id)) conflictMap.set(signs[j].id, []);
        conflictMap.get(signs[i].id)!.push(signs[j].id);
        conflictMap.get(signs[j].id)!.push(signs[i].id);
      }
    }
  }

  const handleRename = (id: string) => {
    const sign = signs.find((s) => s.id === id);
    if (!sign) return;
    setEditingId(id);
    setEditName(sign.name);
  };

  const saveRename = async () => {
    if (!editingId || !editName.trim()) return;
    updateSign(editingId, { name: editName.trim() });
    setEditingId(null);
    setEditName('');
    await load();
    notify('Renamed');
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this sign?')) return;
    deleteSign(id);
    // Remove any action mappings that pointed at the deleted sign.
    const remaining = loadMappings().filter((m) => m.signId !== id);
    saveMappings(remaining);
    await load();
    notify('Deleted');
  };

  const handleAssign = (id: string) => {
    const sign = signs.find((s) => s.id === id);
    if (sign?.reserved) return;
    setAssigningId(id);
    setAssignAction(null);
  };

  const saveAssign = async () => {
    if (!assigningId || !assignAction) return;
    const sign = signs.find((s) => s.id === assigningId);
    if (!sign || sign.reserved) {
      notify('Reserved signs cannot have actions', 'error');
      return;
    }
    // One sign per action: reject if action already assigned to a different sign.
    if (!isKnownAction(assignAction)) {
      notify('Unknown action', 'error');
      return;
    }
    const owner = actionTakenBy.get(assignAction);
    if (owner && owner !== assigningId) {
      const ownerSign = signs.find((s) => s.id === owner);
      notify(`Already assigned to "${ownerSign?.name}"`, 'error');
      return;
    }
    const next = loadMappings().filter(
      (m) => m.signId !== assigningId && m.action !== assignAction
    );
    next.push({ signId: assigningId, action: assignAction });
    saveMappings(next);
    // The mapping is the source of truth; clear any wizard-stamped action on
    // this sign and on any duplicate stamped signs so the two cannot disagree.
    for (const other of loadSigns()) {
      if (
        other.id !== assigningId &&
        !other.reserved &&
        other.action === assignAction
      ) {
        updateSign(other.id, { action: undefined });
      }
    }
    if (sign.action !== undefined) updateSign(assigningId, { action: undefined });
    setAssigningId(null);
    setAssignAction(null);
    await load();
    notify('Action assigned');
  };

  const clearAssign = async (id: string) => {
    const next = loadMappings().filter((m) => m.signId !== id);
    saveMappings(next);
    const sign = signs.find((s) => s.id === id);
    if (sign?.action !== undefined) updateSign(id, { action: undefined });
    await load();
    notify('Action cleared');
  };

  const handleExport = async () => {
    const json = exportData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hand-sign-controller-export.json';
    a.click();
    URL.revokeObjectURL(url);
    notify('Exported');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    try {
      importData(text);
      await load();
      notify('Imported');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Import failed', 'error');
    }
    e.target.value = '';
  };

  if (loading) return <div style={{ padding: 24 }}>Loading…</div>;

  return (
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif', maxWidth: 900 }}>
      <h1 style={{ fontSize: 20, margin: '0 0 8' }}>Sign manager</h1>
      <p style={{ fontSize: 14, color: '#64748b', marginBottom: 16 }}>
        Each recorded sign can trigger one control action. Assign actions below.
      </p>

      {message && (
        <div
          style={{
            padding: 8,
            borderRadius: 4,
            background: message.kind === 'ok' ? '#dcfce7' : '#fee2e2',
            color: message.kind === 'ok' ? '#166534' : '#b91c1c',
            fontSize: 13,
            marginBottom: 12,
          }}
        >
          {message.text}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input
          type="file"
          accept=".json"
          onChange={handleImport}
          style={{ display: 'none' }}
          id="importFile"
        />
        <button
          onClick={() => document.getElementById('importFile')?.click()}
          style={{ padding: '6px 12px', fontSize: 13, cursor: 'pointer' }}
        >
          Import JSON
        </button>
        <button onClick={handleExport} style={{ padding: '6px 12px', fontSize: 13, cursor: 'pointer' }}>
          Export JSON
        </button>
      </div>

      {signs.length === 0 ? (
        <div style={{ color: '#64748b', fontSize: 14, paddingTop: 20 }}>
          No signs recorded yet. Record signs from the camera page.
        </div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid #cbd5e1' }}>
              <th style={{ padding: 8 }}>Sign</th>
              <th style={{ padding: 8 }}>Hand</th>
              <th style={{ padding: 8 }}>Action</th>
              <th style={{ padding: 8 }}>Samples</th>
              <th style={{ padding: 8 }}>Controls</th>
            </tr>
          </thead>
          <tbody>
            {signs.map((sign) => (
              <tr key={sign.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                <td style={{ padding: 8 }}>
                  {editingId === sign.id ? (
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      autoFocus
                      style={{ width: 140, padding: 4, fontSize: 13 }}
                    />
                  ) : (
                    <>
                      {sign.name}
                      {conflictMap.get(sign.id)?.length ? (
                        <span
                          style={{
                            display: 'inline-block',
                            marginLeft: 6,
                            padding: '1px 6px',
                            borderRadius: 9,
                            background: '#fef3c7',
                            color: '#92400e',
                            fontSize: 11,
                            fontWeight: 600,
                          }}
                          title={`Too similar to: ${conflictMap.get(sign.id)!.join(', ')}`}
                        >
                          ⚠ similar
                        </span>
                      ) : null}
                    </>
                  )}
                </td>
                <td style={{ padding: 8 }}>
                  {sign.handRole === 'right' ? 'Right' : 'Left'}
                  {sign.reserved === 'wake' ? ' (wake)' : ''}
                  {sign.reserved === 'lock' ? ' (lock)' : ''}
                </td>
                <td style={{ padding: 8 }}>
                  {sign.reserved ? (
                    <span style={{ color: '#64748b', fontSize: 12 }}>reserved</span>
                  ) : assigningId === sign.id ? (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <select
                        value={assignAction ?? ''}
                        onChange={(e) => setAssignAction(e.target.value as ActionType)}
                        style={{ padding: 4, fontSize: 12 }}
                      >
                        <option value="">—</option>
                        {ACTIONS.filter((a) => !actionTakenBy.get(a) || actionTakenBy.get(a) === sign.id).map((a) => (
                          <option key={a} value={a}>
                            {ACTION_LABELS[a]}
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={saveAssign}
                        style={{ padding: '2px 8px', fontSize: 12, cursor: 'pointer' }}
                      >
                        OK
                      </button>
                      <button
                        onClick={() => {
                          setAssigningId(null);
                          setAssignAction(null);
                        }}
                        style={{ padding: '2px 8px', fontSize: 12, cursor: 'pointer' }}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      {actionBySign.has(sign.id) ? (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {ACTION_LABELS[actionBySign.get(sign.id)!]}
                          {' · '}
                          <button onClick={() => clearAssign(sign.id)} style={{ background: 'none', border: 'none', color: '#b45309', cursor: 'pointer', fontSize: 12 }}>
                            clear
                          </button>
                        </span>
                      ) : (
                        <button onClick={() => handleAssign(sign.id)} style={{ padding: '2px 8px', fontSize: 12, cursor: 'pointer' }}>
                          assign
                        </button>
                      )}
                    </>
                  )}
                </td>
                <td style={{ padding: 8 }}>{sign.samples.length}</td>
                <td style={{ padding: 8 }}>
                  {editingId === sign.id ? (
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button onClick={saveRename} style={{ padding: '2px 8px', fontSize: 12, cursor: 'pointer' }}>Save</button>
                      <button onClick={() => { setEditingId(null); }} style={{ padding: '2px 8px', fontSize: 12, cursor: 'pointer' }}>Cancel</button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button onClick={() => handleRename(sign.id)} style={{ padding: '2px 8px', fontSize: 12, cursor: 'pointer' }}>Rename</button>
                      <button onClick={() => handleDelete(sign.id)} style={{ padding: '2px 8px', fontSize: 12, cursor: 'pointer', color: '#b45309' }}>Delete</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default SignManager;
