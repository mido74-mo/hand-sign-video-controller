import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from '../src/App';

// Mock storage module
vi.mock('../src/storage/signs', () => ({
  getSigns: () => [],
  loadSigns: () => [],
  saveSigns: () => {},
  addSign: () => {},
  updateSign: () => {},
  deleteSign: () => {},
  getAllSigns: () => [],
  loadSettings: () => ({
    dominantHand: 'right',
    holdTimeMs: 500,
    cooldownMs: 1000,
    idleTimeoutMs: 5000,
    kNeighbors: 5,
    seekStepSeconds: 10,
    scrubSensitivity: 1.0,
    volumeSensitivity: 1.0,
    previewEnabled: true,
    feedbackLevel: 'full',
    previewMode: 'overlay',
    shortcut: 'Alt+Shift+H',
  }),
  saveSettings: () => {},
  loadMappings: () => [],
  saveMappings: () => {},
  exportData: () => '{}',
  importData: () => {},
  clearAllData: () => {},
  getSetupComplete: () => true,
  setSetupComplete: () => {},
}));

describe('App', () => {
  it('renders the app title', () => {
    render(<App />);
    expect(screen.getByText(/Hand Sign Video Controller/)).toBeInTheDocument();
  });

  it('renders the Open File button', () => {
    render(<App />);
    expect(screen.getByText('Open File')).toBeInTheDocument();
  });

  it('renders Loading status before IPC resolves', () => {
    render(<App />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });
});
