import { render, screen } from '@testing-library/react';
import LiftSelect from './LiftSelect';

const LIVE = { id: 'custom-lift-7', name: 'Banded Pull-Apart' };
const DELETED = { id: 'custom-lift-8', name: 'Zercher Hold', archived: true as const };

function optionLabels(): string[] {
  return screen.getAllByRole('option').map((o) => o.textContent ?? '');
}

describe('LiftSelect, with a deleted custom lift (#1293)', () => {
  it('offers the live custom lifts but not a deleted one', () => {
    render(<LiftSelect label="Lift" focusKey="lift" value="" storedName="" customLifts={[LIVE, DELETED]} onChange={() => {}} />);
    expect(optionLabels()).toContain('Banded Pull-Apart');
    expect(optionLabels()).not.toContain('Zercher Hold');
  });

  it('names a stored deleted lift by its name, keeping it as stored, not as "no longer a lift"', () => {
    render(
      <LiftSelect label="Lift" focusKey="lift" value={DELETED.id} storedName="" customLifts={[LIVE, DELETED]} onChange={() => {}} />,
    );
    const select = screen.getByRole('combobox', { name: 'Lift' }) as HTMLSelectElement;
    expect(select.value).toBe(DELETED.id);
    expect(select.selectedOptions[0]?.textContent).toContain('Zercher Hold');
    expect(select.selectedOptions[0]?.textContent).not.toContain('no longer a lift');
  });
});
