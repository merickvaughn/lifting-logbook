import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { APP_NAV_TOOLS_ID } from '@/lib/app-nav-tools';
import AppNav from './AppNav';

jest.mock('next/navigation', () => ({
  usePathname: jest.fn(),
}));

import { usePathname } from 'next/navigation';

const mockedUsePathname = usePathname as unknown as jest.Mock;

describe('AppNav', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders the brand home-link and the eight primary links', () => {
    mockedUsePathname.mockReturnValue('/history');
    render(<AppNav />);

    expect(screen.getByRole('link', { name: 'Lifting Logbook' })).toHaveAttribute('href', '/macrocycle');
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    // First, so the dashboard leads the row and the phone menu (#2868).
    const dashboard = screen.getByRole('link', { name: 'Dashboard' });
    expect(dashboard).toHaveAttribute('href', '/macrocycle');
    expect(screen.getAllByRole('link').indexOf(dashboard)).toBe(1);
    expect(screen.getByRole('link', { name: 'History' })).toHaveAttribute('href', '/history');
    expect(screen.getByRole('link', { name: 'Physique' })).toHaveAttribute('href', '/physique');
    expect(screen.getByRole('link', { name: 'Programs' })).toHaveAttribute('href', '/programs');
    expect(screen.getByRole('link', { name: 'Calendar' })).toHaveAttribute('href', '/calendar');
    expect(screen.getByRole('link', { name: 'Supplements' })).toHaveAttribute('href', '/supplements');
    expect(screen.getByRole('link', { name: 'Glossary' })).toHaveAttribute('href', '/glossary');
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings',
    );
  });

  it('marks the active section with aria-current for any sub-route', () => {
    // Settings is active for the whole /settings/* subtree, not just the linked page.
    mockedUsePathname.mockReturnValue('/settings/weight-rounding');
    render(<AppNav />);

    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'History' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Programs' })).not.toHaveAttribute('aria-current');
  });

  it.each(['/macrocycle', '/macrocycle/102', '/macrocycle/102/workout/3'])(
    'marks Dashboard current on %s (#2868)',
    (path) => {
      mockedUsePathname.mockReturnValue(path);
      render(<AppNav />);

      const dashboard = screen.getByRole('link', { name: 'Dashboard' });
      expect(dashboard).toHaveAttribute('aria-current', 'page');
      expect(dashboard.className).toContain('active');
      expect(screen.getByRole('link', { name: 'History' })).not.toHaveAttribute('aria-current');
    },
  );

  it.each(['/history', '/programs', '/non-cycle/3', '/macrocycles'])('leaves Dashboard plain on %s', (path) => {
    mockedUsePathname.mockReturnValue(path);
    render(<AppNav />);

    const dashboard = screen.getByRole('link', { name: 'Dashboard' });
    expect(dashboard).not.toHaveAttribute('aria-current');
    expect(dashboard.className).not.toContain('active');
  });

  it('offers a non-cycle workout from every screen (#1577)', () => {
    mockedUsePathname.mockReturnValue('/history');
    render(<AppNav />);

    const start = screen.getByRole('link', { name: '+ Workout' });
    expect(start).toHaveAttribute('href', '/non-cycle/new');
    expect(start).not.toHaveAttribute('aria-current');
  });

  it('marks + Workout current on a non-cycle workout', () => {
    mockedUsePathname.mockReturnValue('/non-cycle/3');
    render(<AppNav />);

    const start = screen.getByRole('link', { name: '+ Workout' });
    expect(start).toHaveAttribute('aria-current', 'page');
    expect(start).toHaveAttribute('href', '/non-cycle/new');
    expect(screen.getByRole('link', { name: 'History' })).not.toHaveAttribute('aria-current');
  });

  describe('the phone Menu button (#2191)', () => {
    const menu = () => screen.getByRole('button', { name: /^Menu\b/ });

    // #2927: the links are hidden on a phone until Menu opens, so Menu names the section.
    // spec: requirement-262
    it.each([
      ['/history', 'History'],
      ['/programs/focus', 'Programs'],
      ['/macrocycle/1/workout/2', 'Dashboard'],
      ['/non-cycle/new', 'Workout'],
    ])('names the current section on %s in its text and its accessible name', (path, section) => {
      mockedUsePathname.mockReturnValue(path);
      render(<AppNav />);

      expect(screen.getByRole('button', { name: `Menu, ${section}` })).toHaveTextContent(section);
    });

    it('is plain Menu on a page in no section', () => {
      mockedUsePathname.mockReturnValue('/import');
      render(<AppNav />);

      expect(screen.getByRole('button', { name: 'Menu' })).toHaveTextContent('');
    });

    it('starts closed and controls the panel holding the links', () => {
      mockedUsePathname.mockReturnValue('/history');
      render(<AppNav />);

      expect(menu()).toHaveAttribute('aria-expanded', 'false');
      const panel = document.getElementById(menu().getAttribute('aria-controls') ?? '');
      expect(panel).toContainElement(screen.getByRole('link', { name: 'History' }));
      expect(panel).toContainElement(screen.getByRole('link', { name: '+ Workout' }));
    });

    it('opens and closes on click', async () => {
      const user = userEvent.setup();
      mockedUsePathname.mockReturnValue('/history');
      render(<AppNav />);

      await user.click(menu());
      expect(menu()).toHaveAttribute('aria-expanded', 'true');
      await user.click(menu());
      expect(menu()).toHaveAttribute('aria-expanded', 'false');
    });

    it('closes on Escape and returns focus to Menu', async () => {
      const user = userEvent.setup();
      mockedUsePathname.mockReturnValue('/history');
      render(<AppNav />);

      await user.click(menu());
      await user.tab();
      expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(menu()).toHaveAttribute('aria-expanded', 'false');
      expect(menu()).toHaveFocus();
    });

    it('closes when a link is chosen, even the current page', async () => {
      const user = userEvent.setup();
      mockedUsePathname.mockReturnValue('/history');
      render(<AppNav />);
      // jsdom can't follow a link; stop the browser default so it doesn't try.
      const stopNavigation = (event: MouseEvent) => event.preventDefault();
      document.addEventListener('click', stopNavigation, true);

      await user.click(menu());
      await user.click(screen.getByRole('link', { name: 'History' }));
      expect(menu()).toHaveAttribute('aria-expanded', 'false');
      document.removeEventListener('click', stopNavigation, true);
    });

    it('closes on a tap outside the panel but not inside it', async () => {
      const user = userEvent.setup();
      mockedUsePathname.mockReturnValue('/history');
      render(
        <>
          <AppNav />
          <p>Page content</p>
        </>,
      );

      await user.click(menu());
      const panel = document.getElementById(menu().getAttribute('aria-controls') ?? '') as HTMLElement;
      await user.pointer({ keys: '[MouseLeft]', target: panel });
      expect(menu()).toHaveAttribute('aria-expanded', 'true');
      await user.click(screen.getByText('Page content'));
      expect(menu()).toHaveAttribute('aria-expanded', 'false');
    });

    it('closes when a page tool in the header is tapped, so its dialog never opens over the menu', async () => {
      const user = userEvent.setup();
      mockedUsePathname.mockReturnValue('/macrocycle/1/workout/1');
      render(<AppNav />);
      // A page puts a control into the tools slot through a portal, as RepMaxCalculator does.
      const tool = document.createElement('button');
      tool.textContent = 'Rep max';
      document.getElementById(APP_NAV_TOOLS_ID)?.appendChild(tool);

      await user.click(menu());
      await user.click(tool);
      expect(menu()).toHaveAttribute('aria-expanded', 'false');
    });

    it('closes when the page changes', async () => {
      const user = userEvent.setup();
      mockedUsePathname.mockReturnValue('/history');
      const { rerender } = render(<AppNav />);

      await user.click(menu());
      mockedUsePathname.mockReturnValue('/programs');
      rerender(<AppNav />);
      expect(menu()).toHaveAttribute('aria-expanded', 'false');
    });
  });

  it('renders nothing during the onboarding flow', () => {
    mockedUsePathname.mockReturnValue('/onboarding');
    const { container } = render(<AppNav />);
    expect(container).toBeEmptyDOMElement();
  });

  // The header is sticky, so the page keeps room for it at the top while it shows (#2692).
  it('keeps scroll room at the top for the header, and gives it back when the header goes', () => {
    mockedUsePathname.mockReturnValue('/macrocycle/1');
    const root = document.documentElement;
    // jsdom lays nothing out, so the header's height comes from a stub.
    const spy = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(69);
    const { unmount } = render(<AppNav />);
    expect(root.style.getPropertyValue('scroll-padding-top')).toBe('77px');
    // The header's own controls take the room back, so focusing one never scrolls the page.
    expect(screen.getByRole('banner').style.getPropertyValue('--app-header-scroll-room')).toBe('77px');
    unmount();
    expect(root.style.getPropertyValue('scroll-padding-top')).toBe('');
    spy.mockRestore();
  });

  it('keeps no room for a header during onboarding, where there is none', () => {
    mockedUsePathname.mockReturnValue('/onboarding');
    render(<AppNav />);
    expect(document.documentElement.style.getPropertyValue('scroll-padding-top')).toBe('');
  });
});
