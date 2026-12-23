import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MoreDetail from './MoreDetail';

// #2096: the rest of an explanation, one activation away, by pointer, touch or keyboard.
describe('MoreDetail', () => {
  const setup = () => {
    render(
      <MoreDetail topic="deloads">
        <p>Drop the volume by half.</p>
      </MoreDetail>,
    );
    const summary = screen.getByText('More about deloads');
    const details = summary.closest('details');
    if (!details) throw new Error('Test setup: MoreDetail rendered no details element');
    return { summary, details };
  };

  it('starts closed, with the detail hidden', () => {
    const { details } = setup();
    expect(details).not.toHaveAttribute('open');
    expect(screen.getByText('Drop the volume by half.')).not.toBeVisible();
  });

  it('opens and closes on a click or tap, staying open until closed', async () => {
    const user = userEvent.setup();
    const { summary, details } = setup();
    await user.click(summary);
    expect(details).toHaveAttribute('open');
    expect(screen.getByText('Drop the volume by half.')).toBeVisible();
    await user.unhover(summary);
    expect(details).toHaveAttribute('open');
    await user.click(summary);
    expect(details).not.toHaveAttribute('open');
  });

  // jsdom neither focuses a summary nor opens it from the keyboard: e2e/program-explanations.spec.ts
  // checks focus and Enter in Chromium.

  it('is a native disclosure, whose expanded state the browser announces', () => {
    const { summary, details } = setup();
    expect(details.tagName).toBe('DETAILS');
    expect(summary.tagName).toBe('SUMMARY');
    expect(summary.parentElement).toBe(details);
  });
});
