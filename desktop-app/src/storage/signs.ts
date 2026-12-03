/**
 * Persistent storage for signs and settings.
 *
 * Uses localStorage for renderer-process persistence.
 * Everything stays on the user's machine — no cloud sync.
 */

import type { Sign, Settings, SignMapping } from '../types/sign';
import { DEFAULT_SETTINGS } from '../types/sign';

const SIGNS_KEY = 'hand-sign-signs';
const SETTINGS_KEY = 'hand-sign-settings';
const MAPPINGS_KEY = 'hand-sign-mappings';
const SETUP_COMPLETE_KEY = 'hand-sign-setup-complete';

const SCHEMA_VERSION = 1;

export interface StorageData {
  schemaVersion: number;
  settings: Settings;
  signs: Sign[];
  mappings: SignMapping[];
  exportedAt: number;
}

/** Read signs from localStorage. */
export function loadSigns(): Sign[] {
  try {
    const raw = localStorage.getItem(SIGNS_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/** Write signs to localStorage. */
export function saveSigns(signs: Sign[]): void {
  localStorage.setItem(SIGNS_KEY, JSON.stringify(signs));
}

/** Add a new sign. */
export function addSign(sign: Sign): void {
  const signs = loadSigns();
  signs.push(sign);
  saveSigns(signs);
}

/** Update an existing sign by id. */
export function updateSign(id: string, patch: Partial<Sign>): void {
  const signs = loadSigns();
  const idx = signs.findIndex((s) => s.id === id);
  if (idx === -1) throw new Error(`Sign ${id} not found`);
  signs[idx] = { ...signs[idx], ...patch, updatedAt: Date.now() };
  saveSigns(signs);
}

/** Delete a sign by id. */
export function deleteSign(id: string): void {
  const signs = loadSigns().filter((s) => s.id !== id);
  saveSigns(signs);
}

/** Get all signs. */
export function getAllSigns(): Sign[] {
  return loadSigns();
}

/** Settings persistence. */
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Partial<Settings>): void {
  const current = loadSettings();
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...current, ...settings }));
}

/** Mappings persistence. */
export function loadMappings(): SignMapping[] {
  try {
    const raw = localStorage.getItem(MAPPINGS_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function saveMappings(mappings: SignMapping[]): void {
  localStorage.setItem(MAPPINGS_KEY, JSON.stringify(mappings));
}

/** Export all data to a JSON string. */
export function exportData(): string {
  const data: StorageData = {
    schemaVersion: SCHEMA_VERSION,
    settings: loadSettings(),
    signs: loadSigns(),
    mappings: loadMappings(),
    exportedAt: Date.now(),
  };
  return JSON.stringify(data, null, 2);
}

/** Import data from a JSON string. Validates schema version. */
export function importData(json: string): void {
  const data = JSON.parse(json) as StorageData;
  if (data.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported schema version: ${data.schemaVersion}`);
  }
  if (data.settings) saveSettings(data.settings);
  if (data.signs) saveSigns(data.signs);
  if (data.mappings) saveMappings(data.mappings);
}

/** Clear all stored data. */
export function clearAllData(): void {
  localStorage.setItem(SIGNS_KEY, JSON.stringify([]));
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS }));
  localStorage.setItem(MAPPINGS_KEY, JSON.stringify([]));
  localStorage.setItem(SETUP_COMPLETE_KEY, 'false');
}

/** Get whether setup has been completed. */
export function getSetupComplete(): boolean {
  try {
    return localStorage.getItem(SETUP_COMPLETE_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Set whether setup has been completed. */
export function setSetupComplete(done: boolean): void {
  localStorage.setItem(SETUP_COMPLETE_KEY, String(!!done));
}
