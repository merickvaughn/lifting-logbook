import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SkipLink } from './SkipLink';

describe('SkipLink', () => {
  it('moves focus to <main> and makes it focusable by script only', async () => {
    const user = userEvent.setup();
    render(
      <>
        <SkipLink />
        <button type="button">Header control</button>
        <main>
          <button type="button">Content control</button>
        </main>
      </>,
    );
    const main = screen.getByRole('main');

    await user.click(screen.getByRole('link', { name: 'Skip to main content' }));

    expect(main).toHaveFocus();
    expect(main).toHaveAttribute('tabindex', '-1');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Content control' })).toHaveFocus();
  });

  it('keeps a tabindex that <main> already has', async () => {
    const user = userEvent.setup();
    render(
      <>
        <SkipLink />
        <main tabIndex={0}>Content</main>
      </>,
    );

    await user.click(screen.getByRole('link', { name: 'Skip to main content' }));

    expect(screen.getByRole('main')).toHaveFocus();
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '0');
  });

  it('does nothing on a page with no <main>', async () => {
    const user = userEvent.setup();
    render(<SkipLink />);
    const link = screen.getByRole('link', { name: 'Skip to main content' });

    await user.click(link);

    expect(link).toHaveFocus();
    expect(window.location.hash).toBe('');
  });
});
