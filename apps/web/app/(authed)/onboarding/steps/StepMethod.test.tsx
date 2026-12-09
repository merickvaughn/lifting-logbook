import { render, screen } from '@testing-library/react';
import { StepMethod } from './StepMethod';

describe('StepMethod', () => {
  it('marks the chosen method with words as well as tint, and no other (#1860)', () => {
    render(<StepMethod method="estimate" onSelect={jest.fn()} />);
    const chosen = screen.getByRole('button', { name: /Estimate from a recent lift/ });
    expect(chosen).toHaveAttribute('aria-pressed', 'true');
    expect(chosen).toHaveTextContent('✓ Selected');
    // The mark is for sight; aria-pressed already tells a screen reader.
    expect(screen.getByText('✓ Selected')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByText('✓ Selected')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Enter manually/ })).not.toHaveTextContent('Selected');
  });
});
