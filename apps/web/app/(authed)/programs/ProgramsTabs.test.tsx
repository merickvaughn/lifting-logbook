import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProgramsTabs from './ProgramsTabs';

// The tabs are under test, not their contents; both pull in server-only actions.
jest.mock('./BrowseTab', () => ({ __esModule: true, default: () => <p>browse view</p> }));
jest.mock('./EditorTab', () => ({ __esModule: true, default: () => <p>editor view</p> }));

describe('ProgramsTabs — selected view for assistive technology (#1974)', () => {
  it('marks the selected tab and labels the panel by it', async () => {
    const user = userEvent.setup();
    render(
      <ProgramsTabs
        activeProgram={null}
        workoutSchedule={null}
        defaultWeightIncrement={null}
        customPrograms={[]}
        complexes={[]}
        volumeInputs={{} as never}
      />,
    );
    expect(screen.getByRole('tablist', { name: 'Program views' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Browse Programs' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'My Programs' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tabpanel', { name: 'Browse Programs' })).toHaveTextContent('browse view');

    await user.click(screen.getByRole('tab', { name: 'My Programs' }));
    expect(screen.getByRole('tab', { name: 'My Programs' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Browse Programs' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tabpanel', { name: 'My Programs' })).toHaveTextContent('editor view');
  });

  it('opens on My Programs when linked to a program (#976)', () => {
    render(
      <ProgramsTabs
        activeProgram={null}
        workoutSchedule={null}
        defaultWeightIncrement={null}
        customPrograms={[]}
        complexes={[]}
        volumeInputs={{} as never}
        deepLink={{ mode: 'clone', templateId: '531' }}
      />,
    );
    expect(screen.getByRole('tab', { name: 'My Programs' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'My Programs' })).toHaveTextContent('editor view');
  });

  it('is one Tab stop, and the arrow keys move between the tabs (#2261)', async () => {
    const user = userEvent.setup();
    render(
      <ProgramsTabs
        activeProgram={null}
        workoutSchedule={null}
        defaultWeightIncrement={null}
        customPrograms={[]}
        complexes={[]}
        volumeInputs={{} as never}
      />,
    );
    expect(screen.getByRole('tab', { name: 'My Programs' })).toHaveAttribute('tabindex', '-1');
    await user.tab();
    expect(screen.getByRole('tab', { name: 'Browse Programs' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'My Programs' })).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'My Programs' })).toHaveTextContent('editor view');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Browse Programs' })).toHaveFocus();
  });
});
