import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from '../src/App';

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
