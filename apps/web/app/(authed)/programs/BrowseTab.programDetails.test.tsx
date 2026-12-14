import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BrowseTab from './BrowseTab';

jest.mock('./SwitchProgramDialog', () => ({
  __esModule: true,
  default: () => null,
}));
// The detail is the shared component the next-macrocycle form's Program step also renders (#2317).
jest.mock('@/components/ProgramDetails', () => ({
  __esModule: true,
  default: ({ program, headingLevel }: { program: { name: string }; headingLevel: string }) => (
    <p>
      Shared details of {program.name} at {headingLevel}
    </p>
  ),
}));

describe('BrowseTab — program details (#2317)', () => {
  it("shows a program's details through the shared component, one level below its name", async () => {
    const user = userEvent.setup();
    render(<BrowseTab activeProgram={null} workoutSchedule={null} />);
    const card = screen.getByText('Leangains (Berkhan)').parentElement?.parentElement;
    if (!(card instanceof HTMLElement)) throw new Error('Test setup: no Leangains card');

    await user.click(within(card).getByRole('button', { name: 'View Details' }));

    // The programs are grouped under tier headings (h2), so a name is an h3 and its details h4.
    expect(within(card).getByText('Shared details of Leangains (Berkhan) at h4')).toBeInTheDocument();
  });
});
