import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftAliasResponse } from '@lifting-logbook/types';
import { deleteLiftAlias } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import LiftAliasesList from './LiftAliasesList';

jest.mock('@/lib/client-api', () => ({ deleteLiftAlias: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockedDelete = deleteLiftAlias as jest.Mock;

const alias = (id: string, name: string, lift: string): LiftAliasResponse => ({
  id,
  name,
  liftId: lift.toLowerCase().replace(/ /g, '-'),
  lift,
});
const SQAUT = alias('a-1', 'Sqaut', 'Back Squat');
const INCLINE = alias('a-2', 'Incl. Bench', 'Incline Bench Press');

beforeEach(() => jest.clearAllMocks());

describe('LiftAliasesList (#1574)', () => {
  it('lists each alias with the lift it means', () => {
    render(<LiftAliasesList initialAliases={[INCLINE, SQAUT]} />);
    const items = within(screen.getByRole('list', { name: 'Your lift aliases' })).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Incl. Bench means Incline Bench Press Remove Incl. Bench',
      'Sqaut means Back Squat Remove Sqaut',
    ]);
  });

  it('says so when there are none', () => {
    render(<LiftAliasesList initialAliases={[]} />);
    expect(screen.getByText('No aliases yet.')).toBeTruthy();
  });

  // globals.css strips a bare button's border and background (#1557). The e2e mock has no
  // aliases, so settings-buttons.spec.ts can't reach these.
  it('gives each Remove button the shared button style', () => {
    render(<LiftAliasesList initialAliases={[INCLINE, SQAUT]} />);
    for (const button of screen.getAllByRole('button')) expect(button.className).toBe('button');
  });

  it('removes an alias, says so and moves focus to the heading', async () => {
    const user = userEvent.setup();
    mockedDelete.mockResolvedValue(undefined);
    render(<LiftAliasesList initialAliases={[INCLINE, SQAUT]} />);

    await user.click(screen.getByRole('button', { name: 'Remove Sqaut' }));

    expect(mockedDelete).toHaveBeenCalledWith('a-1');
    // The list and status update after the delete settles, possibly after the click's act() (#2270).
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove Sqaut' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Remove Incl. Bench' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Removed Sqaut.');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Lift Aliases' }));
  });

  it('keeps the alias and reports a failed remove', async () => {
    const user = userEvent.setup();
    const failure = new Error('boom');
    mockedDelete.mockRejectedValue(failure);
    render(<LiftAliasesList initialAliases={[SQAUT]} />);

    await user.click(screen.getByRole('button', { name: 'Remove Sqaut' }));

    // setError runs after the rejected delete settles, so the render and the effect that focuses
    // the alert can land after the click's act() scope ends. Wait for both (#2270).
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Couldn’t remove the alias. Try again.');
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Remove Sqaut' })).toBeTruthy();
    expect(logClientError).toHaveBeenCalledWith('deleteLiftAlias', failure, { aliasId: 'a-1' });
  });

  // A failure after a remove must not leave the earlier "Removed" beside the error (#1590 review).
  it('clears the last removal when the next remove fails', async () => {
    const user = userEvent.setup();
    mockedDelete.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('boom'));
    render(<LiftAliasesList initialAliases={[INCLINE, SQAUT]} />);

    await user.click(screen.getByRole('button', { name: 'Remove Sqaut' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Removed Sqaut.'));
    await user.click(screen.getByRole('button', { name: 'Remove Incl. Bench' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('');
  });
});
