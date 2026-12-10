import { render } from '@testing-library/react';
import { onRouterTransitionStart } from '@/instrumentation-client';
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

  it('leaves a change that keeps the path alone', () => {
    const view = render(<ScrollToTopOnNavigate />);
    onRouterTransitionStart('/programs?block=2', 'push');
    view.rerender(<ScrollToTopOnNavigate />);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
