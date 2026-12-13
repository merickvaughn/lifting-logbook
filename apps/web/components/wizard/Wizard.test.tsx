import { render, screen, within } from '@testing-library/react';
import { Wizard } from './Wizard';

// #1955: the progress dots reach assistive technology as a list of steps, with the current one marked.
describe('Wizard progress', () => {
  it('lists every step by name and marks the current one', () => {
    render(
      <Wizard
        title="Import"
        steps={['Source', 'Assign', 'Review']}
        current={1}
        progressLabel="Import progress"
        actions={null}
      >
        body
      </Wizard>,
    );
    const progress = screen.getByRole('navigation', { name: 'Import progress' });
    const steps = within(progress).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual(['Source, done', 'Assign', 'Review']);
    expect(within(progress).getByRole('listitem', { current: 'step' })).toHaveTextContent('Assign');
  });
});
