import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SwitchProgramDialog from './SwitchProgramDialog';
import { switchProgram } from './actions';

jest.mock('./actions', () => ({ switchProgram: jest.fn() }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));

// The dialog as BrowseTab mounts it: only while a program is chosen.
function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Choose This Program
      </button>
      <button type="button">Behind the dialog</button>
      {open && (
        <SwitchProgramDialog
          programId="5-3-1"
          programName="5/3/1"
          currentProgramId={null}
          workoutSchedule={null}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

// #2227: the dialog is named, takes focus, keeps it, and gives it back.
describe('SwitchProgramDialog — focus and name', () => {
  it('is named by its title and moves focus to Cancel', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Choose This Program' }));
    expect(screen.getByRole('dialog', { name: 'Switch to 5/3/1?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('keeps Tab and Shift+Tab inside the dialog', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Choose This Program' }));
    await user.tab();
    expect(screen.getByRole('button', { name: 'Confirm Switch' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Confirm Switch' })).toHaveFocus();
  });

  it('closes on Escape and returns focus to the button that opened it', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Choose This Program' });
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('returns focus to the opener on Cancel', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Choose This Program' });
    await user.click(opener);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(opener).toHaveFocus();
  });

  it('announces a failed switch', async () => {
    const user = userEvent.setup();
    (switchProgram as jest.Mock).mockRejectedValue(new Error('Switch failed on the server'));
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Choose This Program' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Switch' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Switch failed on the server');
  });
});
