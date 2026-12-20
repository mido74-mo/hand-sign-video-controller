import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import Wizard from '../src/components/Wizard';
import { saveSigns } from '../src/storage/signs';

describe('Wizard', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('advances from action signs to accuracy and finish', async () => {
    saveSigns([
      {
        id: 'wake',
        name: 'Wake sign',
        samples: [],
        handRole: 'right',
        reserved: 'wake',
        createdAt: 0,
        updatedAt: 0,
      },
    ]);
    const onSetupComplete = vi.fn();
    const onStepChange = vi.fn();

    render(
      <Wizard
        initialStep="record-actions"
        onStepChange={onStepChange}
        onSetupComplete={onSetupComplete}
      />
    );

    expect(screen.getByRole('heading', { name: 'Record action signs' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('heading', { name: 'Accuracy check' })).toBeInTheDocument();
    expect(onStepChange).toHaveBeenCalledWith('accuracy');

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('heading', { name: 'You’re all set' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }));
    await waitFor(() => expect(onSetupComplete).toHaveBeenCalledTimes(1));
  });
});
