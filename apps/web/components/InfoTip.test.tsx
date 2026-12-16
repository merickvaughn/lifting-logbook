/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import InfoTip from './InfoTip';

// jsdom lays nothing out, so each test says where the open hint's right edge falls.
function layout(tipRight: number, screenWidth: number) {
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ right: tipRight } as DOMRect);
  jest.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(screenWidth);
}

afterEach(() => jest.restoreAllMocks());

async function open() {
  const user = userEvent.setup();
  render(<InfoTip label="Chest" hint="Around the fullest part." />);
  const button = screen.getByRole('button', { name: 'How to measure Chest' });
  await user.click(button);
  return { user, button, tip: screen.getByRole('tooltip') };
}

describe('InfoTip', () => {
  it('describes its button, and closes on Escape', async () => {
    const { user, button, tip } = await open();
    expect(tip).toBeVisible();
    expect(button).toHaveAttribute('aria-describedby', tip.id);
    expect(button).toHaveAccessibleDescription('Around the fullest part.');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('moves left by what would pass the right edge, keeping a gap (#2303)', async () => {
    layout(422, 375);
    const { tip } = await open();
    expect(tip).toHaveStyle({ left: '-55px' });
  });

  it('opens beside its button where there is room', async () => {
    layout(600, 1280);
    const { tip } = await open();
    expect(tip).toHaveStyle({ left: '0px' });
  });
});
