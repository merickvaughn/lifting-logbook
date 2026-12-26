import { render, screen } from '@testing-library/react';
import { fetchLiftModificationsByLift } from '@/lib/client-api';
import ProgramEditor from './ProgramEditor';

jest.mock('@/lib/client-api', () => ({
  fetchLiftModificationsByLift: jest.fn(),
  fetchProposedAdditions: jest.fn().mockResolvedValue([]),
}));
jest.mock('./actions', () => ({
  createCustomProgram: jest.fn(),
  updateCustomProgram: jest.fn(),
  switchProgram: jest.fn(),
  redateMacrocycle: jest.fn(),
}));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));

// The usability test of #976 found a template's copy named just " (copy)".
describe('ProgramEditor — a cloned template’s name (#976)', () => {
  beforeEach(() => jest.mocked(fetchLiftModificationsByLift).mockResolvedValue({}));

  it.each([
    ['531', '5/3/1 (copy)'],
    ['5-3-1', '5/3/1 (copy)'],
    ['leangains', 'Leangains (Berkhan) (copy)'],
  ])('names the copy of %s after the template', (templateId, expected) => {
    render(
      <ProgramEditor mode="clone" baseTemplateId={templateId} activeProgram={null} defaultWeightIncrement={null}
        onSaved={() => {}} onCancel={() => {}} />,
    );
    expect(screen.getByLabelText('Program Name')).toHaveValue(expected);
  });
});
