import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from '../src/App';

// Mock storage module
vi.mock('../src/storage/signs', () => ({
  getSigns: () => [],
  loadSigns: () => [],
  saveSigns: () => {},
  deleteSign: () => {},
  getAllSigns: () => [],
  loadSettings: () => ({}),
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
