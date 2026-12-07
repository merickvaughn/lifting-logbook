import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { SavedGroupResponse } from '@lifting-logbook/types';
import { createSavedGroup, deleteSavedGroup, updateSavedGroup } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import SavedGroupsEditor from './SavedGroupsEditor';

jest.mock('@/lib/client-api', () => ({
  createSavedGroup: jest.fn(),
  updateSavedGroup: jest.fn(),
  deleteSavedGroup: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const PUSH_PULL: SavedGroupResponse = {
  id: 'g-push-pull',
  name: 'Push Pull',
  lifts: [
    { lift: 'Bench Press', name: 'Bench Press' },
    { lift: 'Barbell Row', name: 'Barbell Row' },
  ],
  createdAt: '2026-12-07T00:00:00.000Z',
};

const ARMS: SavedGroupResponse = {
  id: 'g-arms',
  name: 'Arms',
  lifts: [
    { lift: 'Dip', name: 'Dip' },
    { lift: 'Face Pull', name: 'Face Pull' },
    { lift: 'Hammer Curl', name: 'Hammer Curl' },
  ],
  createdAt: '2026-12-07T00:00:00.000Z',
};

const HANG_CLEAN = { id: 'custom-1', name: 'Hang Clean' };

beforeEach(() => jest.clearAllMocks());

describe('SavedGroupsEditor (#1742)', () => {
  it('shows two lifts as a superset and three or more as a circuit', () => {
    render(<SavedGroupsEditor initialGroups={[PUSH_PULL, ARMS]} customLifts={[]} />);

    const list = within(screen.getByRole('list', { name: 'Your supersets and circuits' }));
    expect(list.getByText('Superset: Bench Press, Barbell Row')).toBeInTheDocument();
    expect(list.getByText('Circuit: Dip, Face Pull, Hammer Curl')).toBeInTheDocument();
  });

  it('creates a group from the lifter’s lifts, sending a custom lift by its id, and lists it', async () => {
    const user = userEvent.setup();
    const created: SavedGroupResponse = {
      id: 'g-new',
      name: 'Morning',
      lifts: [
        { lift: 'custom-1', name: 'Hang Clean' },
        { lift: 'Front Squat', name: 'Front Squat' },
        { lift: 'Push Press', name: 'Push Press' },
      ],
      createdAt: '2026-12-07T00:00:00.000Z',
    };
    jest.mocked(createSavedGroup).mockResolvedValue({ ok: true, data: created });
    render(<SavedGroupsEditor initialGroups={[]} customLifts={[HANG_CLEAN]} />);

    expect(screen.getByText('No supersets or circuits yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New group' }));
    await user.type(screen.getByLabelText('Group name'), 'Morning');
    await user.selectOptions(screen.getByLabelText('Group lift 1'), 'Hang Clean');
    await user.selectOptions(screen.getByLabelText('Group lift 2'), 'Front Squat');
    expect(screen.getByText('Superset')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add lift to group' }));
    expect(screen.getByText('Circuit')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Group lift 3'), 'Push Press');
    await user.click(screen.getByRole('button', { name: 'Save group' }));

    await waitFor(() =>
      expect(createSavedGroup).toHaveBeenCalledWith({ name: 'Morning', lifts: ['custom-1', 'Front Squat', 'Push Press'] }),
    );
    const list = within(await screen.findByRole('list', { name: 'Your supersets and circuits' }));
    expect(list.getByText('Circuit: Hang Clean, Front Squat, Push Press')).toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });

  it('edits a group: renames it, removes a lift, and shows the saved version', async () => {
    const user = userEvent.setup();
    const saved: SavedGroupResponse = { ...ARMS, name: 'Arm pair', lifts: ARMS.lifts.slice(0, 2) };
    jest.mocked(updateSavedGroup).mockResolvedValue({ ok: true, data: saved });
    render(<SavedGroupsEditor initialGroups={[ARMS]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Edit Arms' }));
    await user.clear(screen.getByLabelText('Group name'));
    await user.type(screen.getByLabelText('Group name'), 'Arm pair');
    await user.click(screen.getByRole('button', { name: 'Remove group lift 3' }));
    // Two lifts left, the fewest a group has.
    expect(screen.getByRole('button', { name: 'Remove group lift 1' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save group' }));

    await waitFor(() => expect(updateSavedGroup).toHaveBeenCalledWith('g-arms', { name: 'Arm pair', lifts: ['Dip', 'Face Pull'] }));
    expect(await screen.findByText('Superset: Dip, Face Pull')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Saved Arm pair.');
    // Opening the form again clears it, so it can't describe a later edit.
    await user.click(screen.getByRole('button', { name: 'Edit Arm pair' }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('deletes a group once confirmed', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteSavedGroup).mockResolvedValue(undefined);
    render(<SavedGroupsEditor initialGroups={[PUSH_PULL]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Delete Push Pull' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete Push Pull' }));

    await waitFor(() => expect(deleteSavedGroup).toHaveBeenCalledWith('g-push-pull'));
    expect(await screen.findByText('No supersets or circuits yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New group' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Deleted Push Pull.');
  });

  it('shows a name the API refuses on the name field and keeps the form open', async () => {
    const user = userEvent.setup();
    jest.mocked(createSavedGroup).mockResolvedValue({ ok: false, conflictMessage: "A complex named 'Bear' already exists" });
    render(<SavedGroupsEditor initialGroups={[]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'New group' }));
    await user.type(screen.getByLabelText('Group name'), 'bear');
    await user.selectOptions(screen.getByLabelText('Group lift 1'), 'Bench Press');
    await user.selectOptions(screen.getByLabelText('Group lift 2'), 'Barbell Row');
    await user.click(screen.getByRole('button', { name: 'Save group' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("A complex named 'Bear' already exists");
    expect(screen.getByLabelText('Group name')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Group name')).toHaveFocus();
    expect(screen.getByRole('form', { name: 'New group' })).toBeInTheDocument();
  });

  it('refuses a lift chosen twice before sending it, pointing at the repeat', async () => {
    const user = userEvent.setup();
    render(<SavedGroupsEditor initialGroups={[]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'New group' }));
    await user.type(screen.getByLabelText('Group name'), 'Twice');
    await user.selectOptions(screen.getByLabelText('Group lift 1'), 'Bench Press');
    await user.selectOptions(screen.getByLabelText('Group lift 2'), 'Bench Press');
    await user.click(screen.getByRole('button', { name: 'Save group' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Bench Press is in the group twice. A group has each lift once.');
    expect(screen.getByLabelText('Group lift 2')).toHaveAttribute('aria-invalid', 'true');
    expect(createSavedGroup).not.toHaveBeenCalled();
  });

  it('refuses an unchosen lift before sending it, pointing at that lift', async () => {
    const user = userEvent.setup();
    render(<SavedGroupsEditor initialGroups={[]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'New group' }));
    await user.type(screen.getByLabelText('Group name'), 'Half');
    await user.selectOptions(screen.getByLabelText('Group lift 1'), 'Bench Press');
    await user.click(screen.getByRole('button', { name: 'Save group' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Choose lift 2.');
    expect(screen.getByLabelText('Group lift 2')).toHaveFocus();
    expect(createSavedGroup).not.toHaveBeenCalled();
  });

  it('shows the API’s message for a refused save, and logs a failed save', async () => {
    const user = userEvent.setup();
    jest.mocked(updateSavedGroup).mockRejectedValue(new ApiClientError("'Bench Press' is not a lift", 400));
    render(<SavedGroupsEditor initialGroups={[PUSH_PULL]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Edit Push Pull' }));
    await user.click(screen.getByRole('button', { name: 'Save group' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("'Bench Press' is not a lift");
    expect(logClientError).toHaveBeenCalledWith('updateSavedGroup', expect.any(ApiClientError), { groupId: 'g-push-pull' });
  });

  it('logs a failed delete and says so', async () => {
    const user = userEvent.setup();
    const err = new Error('network down');
    jest.mocked(deleteSavedGroup).mockRejectedValue(err);
    render(<SavedGroupsEditor initialGroups={[PUSH_PULL]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Delete Push Pull' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete Push Pull' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t delete the group. Try again.');
    expect(logClientError).toHaveBeenCalledWith('deleteSavedGroup', err, { groupId: 'g-push-pull' });
    expect(screen.getByText('Push Pull')).toBeInTheDocument();
  });

  it('gives every button a class, since globals.css strips a bare button’s border and background', async () => {
    const user = userEvent.setup();
    render(<SavedGroupsEditor initialGroups={[PUSH_PULL]} customLifts={[]} />);
    await user.click(screen.getByRole('button', { name: 'Edit Push Pull' }));
    for (const button of screen.getAllByRole('button')) expect(button.className).not.toBe('');
  });

  it('announces Superset or Circuit as the form’s lifts change', async () => {
    const user = userEvent.setup();
    render(<SavedGroupsEditor initialGroups={[]} customLifts={[]} />);
    await user.click(screen.getByRole('button', { name: 'New group' }));

    expect(screen.getByText('Superset')).toHaveAttribute('aria-live', 'polite');
  });

  it('flags a lift that is no longer a lift, and still sends it as stored', async () => {
    const user = userEvent.setup();
    const stale: SavedGroupResponse = {
      ...PUSH_PULL,
      lifts: [
        { lift: 'custom-gone', name: 'Deleted lift' },
        { lift: 'Barbell Row', name: 'Barbell Row' },
      ],
    };
    jest.mocked(updateSavedGroup).mockResolvedValue({ ok: true, data: stale });
    render(<SavedGroupsEditor initialGroups={[stale]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Edit Push Pull' }));
    expect(screen.getByLabelText('Group lift 1')).toHaveDisplayValue('Deleted lift (no longer a lift)');
    await user.click(screen.getByRole('button', { name: 'Save group' }));

    await waitFor(() =>
      expect(updateSavedGroup).toHaveBeenCalledWith('g-push-pull', { name: 'Push Pull', lifts: ['custom-gone', 'Barbell Row'] }),
    );
  });

  describe('a group deleted while its form is open', () => {
    it('closes the form when the open group is deleted, and focuses New group', async () => {
      const user = userEvent.setup();
      jest.mocked(deleteSavedGroup).mockResolvedValue(undefined);
      render(<SavedGroupsEditor initialGroups={[PUSH_PULL, ARMS]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Push Pull' }));
      await user.click(screen.getByRole('button', { name: 'Delete Push Pull' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Push Pull' }));

      await waitFor(() => expect(screen.getByRole('button', { name: 'New group' })).toHaveFocus());
      expect(screen.queryByRole('form')).not.toBeInTheDocument();
    });

    it('keeps another group’s form open, and focuses its name', async () => {
      const user = userEvent.setup();
      jest.mocked(deleteSavedGroup).mockResolvedValue(undefined);
      render(<SavedGroupsEditor initialGroups={[PUSH_PULL, ARMS]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Arms' }));
      await user.click(screen.getByRole('button', { name: 'Delete Push Pull' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Push Pull' }));

      await waitFor(() => expect(screen.getByLabelText('Group name')).toHaveFocus());
      expect(screen.getByLabelText('Group name')).toHaveValue('Arms');
    });

    it('drops a group deleted elsewhere when its save gets a 404, closing the form and saying why', async () => {
      const user = userEvent.setup();
      jest.mocked(updateSavedGroup).mockRejectedValue(new ApiClientError("Group 'g-push-pull' not found", 404));
      render(<SavedGroupsEditor initialGroups={[PUSH_PULL, ARMS]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Push Pull' }));
      await user.click(screen.getByRole('button', { name: 'Save group' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('That group was deleted elsewhere, so it wasn’t saved.');
      expect(screen.queryByRole('form')).not.toBeInTheDocument();
      expect(screen.queryByText('Push Pull')).not.toBeInTheDocument();
      expect(screen.getByText('Arms')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'New group' })).toHaveFocus();
    });
  });

  describe('focus as lifts are removed and added', () => {
    it('moves to the lift now in the removed one’s place, or the last lift', async () => {
      const user = userEvent.setup();
      const four: SavedGroupResponse = { ...ARMS, lifts: [...ARMS.lifts, { lift: 'Dip', name: 'Dip' }] };
      render(<SavedGroupsEditor initialGroups={[four]} customLifts={[]} />);
      await user.click(screen.getByRole('button', { name: 'Edit Arms' }));

      await user.click(screen.getByRole('button', { name: 'Remove group lift 2' }));
      expect(screen.getByLabelText('Group lift 2')).toHaveFocus();
      expect(screen.getByLabelText('Group lift 2')).toHaveDisplayValue('Hammer Curl');
      await user.click(screen.getByRole('button', { name: 'Remove group lift 3' }));
      expect(screen.getByLabelText('Group lift 2')).toHaveFocus();
    });

    it('moves to the lift added', async () => {
      const user = userEvent.setup();
      render(<SavedGroupsEditor initialGroups={[]} customLifts={[]} />);
      await user.click(screen.getByRole('button', { name: 'New group' }));

      await user.click(screen.getByRole('button', { name: 'Add lift to group' }));
      expect(screen.getByLabelText('Group lift 3')).toHaveFocus();
    });
  });
});
