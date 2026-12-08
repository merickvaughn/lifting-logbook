import { render } from '@testing-library/react';
import { onRouterTransitionStart } from '@/instrumentation-client';
import ScrollToTopOnEnter from './ScrollToTopOnEnter';

describe('ScrollToTopOnEnter', () => {
  let scrollTo: jest.SpyInstance;

  beforeEach(() => {
    scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });
  afterEach(() => scrollTo.mockRestore());

  // First, while no navigation has been recorded yet.
  it('leaves a document load where the browser put it', () => {
    render(<ScrollToTopOnEnter />);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it.each(['push', 'replace'] as const)('scrolls to the top after a %s', (type) => {
    onRouterTransitionStart('/settings', type);
    render(<ScrollToTopOnEnter />);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('leaves Back and Forward to the browser', () => {
    onRouterTransitionStart('/settings', 'traverse');
    render(<ScrollToTopOnEnter />);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
