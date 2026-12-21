import { render, screen, waitFor } from '@testing-library/react';
import { templateSeedSpecs } from '@lifting-logbook/view-models';
import { fetchCustomProgram } from './actions';
import EditorTab from './EditorTab';

// The editor itself is under test elsewhere; this stub shows what EditorTab opened it on.
jest.mock('./ProgramEditor', () => ({
  __esModule: true,
  default: ({ mode, existing, baseTemplateId }: { mode: string; existing?: { name: string }; baseTemplateId?: string }) => (
    <p data-testid="editor">
      {mode}:{existing?.name ?? baseTemplateId ?? ''}
    </p>
  ),
}));
jest.mock('./actions', () => ({
  fetchCustomProgram: jest.fn(),
  deleteCustomProgram: jest.fn(),
}));

const CUSTOM_ID = '0b6f1c9e-4a52-4c1e-9d1b-1a2b3c4d5e6f';

function renderTab(deepLink: Parameters<typeof EditorTab>[0]['deepLink']) {
  return render(
    <EditorTab
      activeProgram={null}
      defaultWeightIncrement={null}
      customPrograms={[{ id: CUSTOM_ID, name: 'My Strength Block' } as never]}
      complexes={[]}
      volumeInputs={{} as never}
      deepLink={deepLink}
      onProgramSaved={jest.fn()}
    />,
  );
}

describe('EditorTab — opened from a link (#976)', () => {
  beforeEach(() => jest.mocked(fetchCustomProgram).mockReset());

  it('loads the linked custom program into the editor', async () => {
    jest.mocked(fetchCustomProgram).mockResolvedValue({ id: CUSTOM_ID, name: 'My Strength Block' } as never);
    renderTab({ mode: 'edit', programId: CUSTOM_ID });
    expect(await screen.findByTestId('editor')).toHaveTextContent('edit:My Strength Block');
    expect(fetchCustomProgram).toHaveBeenCalledTimes(1);
    expect(fetchCustomProgram).toHaveBeenCalledWith(CUSTOM_ID);
  });

  it('shows the Edit Custom list with the error when the program fails to load', async () => {
    jest.mocked(fetchCustomProgram).mockRejectedValue(new Error('Program not found.'));
    renderTab({ mode: 'edit', programId: CUSTOM_ID });
    expect(await screen.findByRole('alert')).toHaveTextContent('Program not found.');
    expect(screen.getByText('My Strength Block')).toBeInTheDocument();
    expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
  });

  it('opens Clone Template with the linked template selected and explains why', async () => {
    renderTab({ mode: 'clone', templateId: '531' });
    expect(screen.getByLabelText('Template to Clone')).toHaveValue('531');
    expect(screen.getByTestId('editor')).toHaveTextContent('clone:531');
    expect(screen.getByText(/A built-in program can’t be changed/)).toBeInTheDocument();
    // The editor seeds from that template, so the copy isn't an empty form.
    expect(templateSeedSpecs('531').length).toBeGreaterThan(0);
    await waitFor(() => expect(fetchCustomProgram).not.toHaveBeenCalled());
  });

  it('opens New Program with no link', () => {
    renderTab(null);
    expect(screen.getByTestId('editor')).toHaveTextContent('new:');
  });
});
