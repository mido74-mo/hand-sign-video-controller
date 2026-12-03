import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import VideoPlayer from '../src/components/VideoPlayer';

describe('VideoPlayer', () => {
  it('renders Open File button', () => {
    render(<VideoPlayer />);
    expect(screen.getByText('Open File')).toBeInTheDocument();
  });
});
