import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SelectAllCheckbox from './SelectAllCheckbox';

const box = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select all in Pending' });

describe('SelectAllCheckbox (#2309)', () => {
  it('is unchecked with none ticked, and a click asks for all', async () => {
    const onChange = jest.fn();
    render(<SelectAllCheckbox label="Select all in Pending" text="Select all" total={3} selected={0} onChange={onChange} />);
    expect(box().checked).toBe(false);
    expect(box().indeterminate).toBe(false);
    await userEvent.click(box());
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('is mixed with some ticked, and a click asks for all', async () => {
    const onChange = jest.fn();
    render(<SelectAllCheckbox label="Select all in Pending" total={3} selected={1} onChange={onChange} />);
    expect(box().checked).toBe(false);
    expect(box().indeterminate).toBe(true);
    await userEvent.click(box());
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('is checked with all ticked, and a click clears them', async () => {
    const onChange = jest.fn();
    render(<SelectAllCheckbox label="Select all in Pending" total={3} selected={3} onChange={onChange} />);
    expect(box().checked).toBe(true);
    expect(box().indeterminate).toBe(false);
    await userEvent.click(box());
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('shows its text and is disabled with no rows', () => {
    render(<SelectAllCheckbox label="Select all in Pending" text="Select all" total={0} selected={0} onChange={jest.fn()} />);
    expect(screen.getByText('Select all')).toBeInTheDocument();
    expect(box()).toBeDisabled();
  });
});
