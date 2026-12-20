import { useLayoutEffect, useRef } from 'react';
import { render, screen } from '@testing-library/react';
import { onRouterTransitionStart } from '@/instrumentation-client';
import { SkipTarget } from '@/components/SkipLink';
import { SKIP_TARGET_ID } from '@/lib/focus-main';
import ScrollToTopOnNavigate from './ScrollToTopOnNavigate';

let mockPathname = '/programs';
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname }));

describe('ScrollToTopOnNavigate', () => {
  let scrollTo: jest.SpyInstance;

  beforeEach(() => {
    mockPathname = '/programs';
    window.history.replaceState(null, '', '/programs');
    scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });
  afterEach(() => scrollTo.mockRestore());

  function navigate(to: string, type: 'push' | 'replace' | 'traverse') {
    const view = render(<ScrollToTopOnNavigate />);
    onRouterTransitionStart(to, type);
    mockPathname = to.split('#')[0];
    window.history.replaceState(null, '', to);
    view.rerender(<ScrollToTopOnNavigate />);
  }

  it('leaves the first render where the browser put it', () => {
    onRouterTransitionStart('/programs', 'push');
    render(<ScrollToTopOnNavigate />);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it.each(['push', 'replace'] as const)('scrolls to the top when a %s changes the page', (type) => {
    navigate('/glossary', type);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('leaves Back and Forward to the browser', () => {
    navigate('/glossary', 'traverse');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leaves a link with a hash to scroll to its target', () => {
    navigate('/glossary#macrocycle', 'push');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leaves a page rewriting its own address alone', () => {
    const view = render(<ScrollToTopOnNavigate />);
    onRouterTransitionStart('/non-cycle/new', 'push');
    mockPathname = '/non-cycle/new';
    view.rerender(<ScrollToTopOnNavigate />);
    scrollTo.mockClear();
    // history.replaceState: the path changes with no router navigation.
    mockPathname = '/non-cycle/7';
    view.rerender(<ScrollToTopOnNavigate />);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  describe('keyboard focus (#2513)', () => {
    /** The page changes from one whose link has focus to one with `next` in its `<main>`. */
    function follow(to: string, type: 'push' | 'traverse', next: React.ReactNode, header?: React.ReactNode) {
      const page = (content: React.ReactNode) => (
        <>
          {header}
          <ScrollToTopOnNavigate />
          {content}
        </>
      );
      const view = render(page(<main key="old"><a href="/glossary">Old page link</a></main>));
      screen.getByRole('link', { name: header ? 'Header link' : 'Old page link' }).focus();
      onRouterTransitionStart(to, type);
      mockPathname = to.split('#')[0];
      window.history.replaceState(null, '', to);
      view.rerender(page(<main key="new">{next}</main>));
    }

    it.each(['push', 'traverse'] as const)('moves to <main> when the link went with the old page (%s)', (type) => {
      follow('/glossary', type, 'Glossary');
      expect(screen.getByRole('main')).toHaveFocus();
      expect(screen.getByRole('main')).toHaveTextContent('Glossary');
    });

    it('moves to <main> when focus was on the skip link’s target around the page (#2573)', () => {
      const page = (content: React.ReactNode) => (
        <>
          <ScrollToTopOnNavigate />
          <SkipTarget>{content}</SkipTarget>
        </>
      );
      const view = render(page(<main key="old">Old page</main>));
      // A click on blank space, or on a link in Safari, focuses the target, which stays across pages.
      document.getElementById(SKIP_TARGET_ID)?.focus();
      expect(document.getElementById(SKIP_TARGET_ID)).toHaveFocus();
      onRouterTransitionStart('/glossary', 'push');
      mockPathname = '/glossary';
      window.history.replaceState(null, '', '/glossary');
      view.rerender(page(<main key="new">Glossary</main>));

      expect(screen.getByRole('main')).toHaveFocus();
    });

    it('is left to the new page when the link has a hash', () => {
      follow('/glossary#macrocycle', 'push', <h2 id="macrocycle">Macrocycle</h2>);
      expect(document.body).toHaveFocus();
    });

    it('stays on a link that is still there', () => {
      follow('/glossary', 'push', 'Glossary', <a href="/glossary">Header link</a>);
      expect(screen.getByRole('link', { name: 'Header link' })).toHaveFocus();
    });

    it('stays on a field the new page focused itself', () => {
      follow('/glossary', 'push', <input aria-label="Search" autoFocus />);
      expect(screen.getByRole('textbox', { name: 'Search' })).toHaveFocus();
    });

    it('leaves <main> unfocusable when the new page focuses its own message', () => {
      function Message() {
        const ref = useRef<HTMLParagraphElement>(null);
        useLayoutEffect(() => ref.current?.focus(), []);
        return (
          <p ref={ref} tabIndex={-1} role="status">
            Finished
          </p>
        );
      }
      follow('/history', 'push', <Message />);
      expect(screen.getByRole('status')).toHaveFocus();
      // With a tabindex, Next.js's focus call on the new page would take focus from the message.
      expect(screen.getByRole('main')).not.toHaveAttribute('tabindex');
    });

    it('moves nothing when a page first loads', () => {
      render(
        <main>
          <ScrollToTopOnNavigate />
        </main>,
      );
      expect(document.body).toHaveFocus();
    });
  });

  it('leaves a change that keeps the path alone', () => {
    const view = render(<ScrollToTopOnNavigate />);
    onRouterTransitionStart('/programs?block=2', 'push');
    view.rerender(<ScrollToTopOnNavigate />);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
