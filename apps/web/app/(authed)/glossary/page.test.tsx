import { act, render, screen, within } from '@testing-library/react';
import { GLOSSARY, GLOSSARY_TERMS } from '@lifting-logbook/view-models';
import { STRENGTH_QUALITIES } from '@lifting-logbook/types/values';
import GlossaryPage from './page';

describe('Glossary page', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('renders one labelled region per section', () => {
    render(<GlossaryPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Glossary' })).toBeInTheDocument();
    for (const section of GLOSSARY) {
      expect(screen.getByRole('region', { name: section.title })).toBeInTheDocument();
    }
  });

  it('renders every term at its anchor id, with its definition', () => {
    const { container } = render(<GlossaryPage />);
    for (const t of GLOSSARY_TERMS) {
      const entry = container.querySelector(`#${t.id}`);
      expect(entry).not.toBeNull();
      expect(entry).toHaveTextContent(t.term);
      expect(entry).toHaveTextContent(t.definition);
    }
  });

  it('lists the other meanings of an overloaded term', () => {
    const { container } = render(<GlossaryPage />);
    const cycle = container.querySelector('#cycle') as HTMLElement;
    const items = within(cycle).getAllByRole('listitem');
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(cycle).toHaveTextContent(/5\/3\/1/);
  });

  it('lists the eight strength qualities with what each means (#2306)', () => {
    const { container } = render(<GlossaryPage />);
    const entry = container.querySelector('#strength-quality') as HTMLElement;
    const items = within(entry).getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toContain('Grip: Holding on to a load, or hanging from a bar.');
    for (const quality of STRENGTH_QUALITIES) {
      expect(items.filter((text) => text?.startsWith(`${quality}: `))).toHaveLength(1);
    }
  });

  // A GlossaryLink click is a soft navigation: the URL changes via pushState,
  // which never updates CSS :target, so the page marks the entry itself.
  it('marks the entry named by a pushState hash, which :target would miss', () => {
    window.history.pushState(null, '', '/glossary#mesocycle');
    const { container } = render(<GlossaryPage />);
    expect(container.querySelector('#mesocycle')).toHaveAttribute('data-targeted', 'true');
    expect(container.querySelectorAll('[data-targeted]')).toHaveLength(1);
  });

  it('moves the mark when the hash changes', () => {
    window.history.pushState(null, '', '/glossary#mesocycle');
    const { container } = render(<GlossaryPage />);
    act(() => {
      window.history.pushState(null, '', '/glossary#training-max');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(container.querySelector('#training-max')).toHaveAttribute('data-targeted', 'true');
    expect(container.querySelector('#mesocycle')).not.toHaveAttribute('data-targeted');
  });

  it('focuses the entry the hash names, and nothing with no hash or an unknown one (#2414)', () => {
    window.history.pushState(null, '', '/glossary');
    const { container } = render(<GlossaryPage />);
    expect(document.body).toHaveFocus();
    act(() => {
      window.history.pushState(null, '', '/glossary#not-a-term');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(document.body).toHaveFocus();
    act(() => {
      window.history.pushState(null, '', '/glossary#training-max');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(container.querySelector('#training-max')).toHaveFocus();
  });

  it('ignores a malformed hash instead of throwing', () => {
    window.history.pushState(null, '', '/glossary#%E0');
    const { container } = render(<GlossaryPage />);
    expect(container.querySelectorAll('[data-targeted]')).toHaveLength(0);
    expect(screen.getByRole('heading', { level: 1, name: 'Glossary' })).toBeInTheDocument();
  });

  it('marks nothing without a hash', () => {
    const { container } = render(<GlossaryPage />);
    expect(container.querySelectorAll('[data-targeted]')).toHaveLength(0);
  });
});
