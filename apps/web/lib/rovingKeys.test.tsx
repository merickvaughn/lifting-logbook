import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { rovingKeyDown } from './rovingKeys';

function Group({ role, disabled = [] }: { role: 'tab' | 'radio'; disabled?: string[] }) {
  const [chosen, setChosen] = useState('A');
  const selected = role === 'tab' ? 'aria-selected' : 'aria-checked';
  return (
    <>
      <button type="button">before</button>
      <div role={role === 'tab' ? 'tablist' : 'radiogroup'} aria-label="Group" onKeyDown={(e) => rovingKeyDown(e, role)}>
        {['A', 'B', 'C'].map((name) => (
          <button
            key={name}
            type="button"
            role={role}
            {...{ [selected]: chosen === name }}
            tabIndex={chosen === name ? 0 : -1}
            disabled={disabled.includes(name)}
            onClick={() => setChosen(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <button type="button">after</button>
    </>
  );
}

describe('rovingKeyDown — tab list (#2261)', () => {
  const tab = (name: string) => screen.getByRole('tab', { name });

  it('is one Tab stop, at the selected tab', async () => {
    const user = userEvent.setup();
    render(<Group role="tab" />);
    await user.tab();
    await user.tab();
    expect(tab('A')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus();
  });

  it('moves focus and selection with Right and Left, wrapping at the ends', async () => {
    const user = userEvent.setup();
    render(<Group role="tab" />);
    tab('A').focus();
    await user.keyboard('{ArrowRight}');
    expect(tab('B')).toHaveFocus();
    expect(tab('B')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(tab('A')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(tab('C')).toHaveFocus();
    expect(tab('C')).toHaveAttribute('aria-selected', 'true');
  });

  it('jumps to the first and last tab with Home and End, and ignores Up and Down', async () => {
    const user = userEvent.setup();
    render(<Group role="tab" />);
    tab('A').focus();
    await user.keyboard('{End}');
    expect(tab('C')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(tab('A')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(tab('A')).toHaveFocus();
  });

  it('leaves modified arrows to the browser, such as Alt+Left for Back', async () => {
    const user = userEvent.setup();
    render(<Group role="tab" />);
    tab('A').focus();
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}{Control>}{ArrowRight}{/Control}{Meta>}{ArrowLeft}{/Meta}{Shift>}{ArrowRight}{/Shift}');
    expect(tab('A')).toHaveFocus();
    expect(tab('A')).toHaveAttribute('aria-selected', 'true');
  });
});

describe('rovingKeyDown — radio group (#2631)', () => {
  const radio = (name: string) => screen.getByRole('radio', { name });

  it('moves and chooses with all four arrows, wrapping, and skips a disabled option', async () => {
    const user = userEvent.setup();
    render(<Group role="radio" disabled={['B']} />);
    radio('A').focus();
    await user.keyboard('{ArrowDown}');
    expect(radio('C')).toHaveFocus();
    expect(radio('C')).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{ArrowRight}');
    expect(radio('A')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(radio('C')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(radio('A')).toHaveAttribute('aria-checked', 'true');
  });
});
