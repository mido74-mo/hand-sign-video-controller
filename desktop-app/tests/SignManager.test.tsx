import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import SignManager from '../src/components/SignManager';
import {
  saveSigns,
  loadSigns,
  saveMappings,
  loadMappings,
} from '../src/storage/signs';
import type { ActionType, ReservedSign, Sign } from '../src/types/sign';

function makeSign(
  id: string,
  name: string,
  opts: { reserved?: ReservedSign; action?: ActionType } = {}
): Sign {
  return {
    id,
    name,
    samples: [],
    handRole: 'right',
    reserved: opts.reserved,
    action: opts.action,
    createdAt: 0,
    updatedAt: 0,
  };
}

function rowFor(name: string): HTMLElement {
  const row = screen.getByText(name).closest('tr');
  if (!row) throw new Error(`Row not found for ${name}`);
  return row;
}

describe('SignManager', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows reserved and fallback actions, and blocks actions already in use', async () => {
    saveSigns([
      makeSign('wake', 'Wake', { reserved: 'wake' }),
      makeSign('alpha', 'Alpha', { action: 'play-pause' }),
      makeSign('beta', 'Beta'),
      makeSign('gamma', 'Gamma'),
    ]);
    saveMappings([{ signId: 'beta', action: 'scrub' }]);

    render(<SignManager />);
    await screen.findByText('Alpha');

    expect(within(rowFor('Wake')).getByText('reserved')).toBeInTheDocument();
    expect(within(rowFor('Alpha')).getByText(/Play \/ pause/)).toBeInTheDocument();
    expect(within(rowFor('Beta')).getByText(/Scrub/)).toBeInTheDocument();

    fireEvent.click(within(rowFor('Gamma')).getByRole('button', { name: 'assign' }));
    const select = within(rowFor('Gamma')).getByRole('combobox');

    // Stamped fallback actions and explicit mappings both count as taken.
    expect(
      within(select).queryByRole('option', { name: 'Play / pause' })
    ).not.toBeInTheDocument();
    expect(
      within(select).queryByRole('option', { name: 'Scrub' })
    ).not.toBeInTheDocument();
    expect(
      within(select).getByRole('option', { name: 'Mute / unmute' })
    ).toBeInTheDocument();
  });

  it('clears both mappings and stamped actions, then assigns a new mapping', async () => {
    saveSigns([
      makeSign('alpha', 'Alpha', { action: 'play-pause' }),
    ]);
    saveMappings([{ signId: 'alpha', action: 'scrub' }]);

    render(<SignManager />);
    await screen.findByText('Alpha');

    // Mapping takes precedence over the stale stamped action.
    expect(within(rowFor('Alpha')).getByText(/Scrub/)).toBeInTheDocument();

    fireEvent.click(within(rowFor('Alpha')).getByRole('button', { name: 'clear' }));

    await waitFor(() => {
      expect(loadMappings()).toEqual([]);
      expect(loadSigns()[0].action).toBeUndefined();
    });
    expect(
      within(rowFor('Alpha')).getByRole('button', { name: 'assign' })
    ).toBeInTheDocument();

    fireEvent.click(within(rowFor('Alpha')).getByRole('button', { name: 'assign' }));
    fireEvent.change(within(rowFor('Alpha')).getByRole('combobox'), {
      target: { value: 'mute-unmute' },
    });
    fireEvent.click(within(rowFor('Alpha')).getByRole('button', { name: 'OK' }));

    await waitFor(() => {
      expect(loadMappings()).toEqual([{ signId: 'alpha', action: 'mute-unmute' }]);
      expect(loadSigns()[0].action).toBeUndefined();
    });
    expect(within(rowFor('Alpha')).getByText(/Mute \/ unmute/)).toBeInTheDocument();
  });

  it('deletes a sign and its orphaned mappings', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    saveSigns([makeSign('alpha', 'Alpha'), makeSign('beta', 'Beta')]);
    saveMappings([{ signId: 'alpha', action: 'scrub' }]);

    render(<SignManager />);
    await screen.findByText('Alpha');

    fireEvent.click(within(rowFor('Alpha')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    });
    expect(loadMappings()).toEqual([]);
    expect(loadSigns().map((s) => s.id)).toEqual(['beta']);
  });
});
