import { StrictMode, useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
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

  it('announces a failed switch and puts focus back on Cancel', async () => {
    const user = userEvent.setup();
    (switchProgram as jest.Mock).mockRejectedValue(new Error('Switch failed on the server'));
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Choose This Program' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Switch' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Switch failed on the server');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });

  it('keeps focus in the dialog while a retry runs, and clears the old error', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => {};
    (switchProgram as jest.Mock)
      .mockReset()
      .mockRejectedValueOnce(new Error('Switch failed on the server'))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ macrocycleNum: 2 }); }));
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Choose This Program' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Switch' }));
    await screen.findByRole('alert');
    // The error can show before the button stops reading "Switching…" (#2391).
    await user.click(await screen.findByRole('button', { name: 'Confirm Switch' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
    finish();
  });

  // Next runs development builds in Strict Mode, which runs each effect twice; the
  // usability test found focus left on the page after Escape there.
  it('returns focus to the opener under Strict Mode', async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <Harness />
      </StrictMode>,
    );
    const opener = screen.getByRole('button', { name: 'Choose This Program' });
    opener.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(opener).toHaveFocus();
  });
});

// spec: requirement-357
describe('SwitchProgramDialog — what a switch keeps (#3476)', () => {
  it('says a workout under way stays unfinished in the current program', () => {
    render(
      <SwitchProgramDialog
        programId="531-bbb"
        programName="5/3/1 Boring But Big"
        currentProgramId="5-3-1"
        workoutSchedule={null}
        onClose={() => {}}
      />,
    );
    expect(
      screen.getByText(/A workout you’ve started and not finished stays unfinished there: switch back to finish it\./),
    ).toBeInTheDocument();
  });
});
