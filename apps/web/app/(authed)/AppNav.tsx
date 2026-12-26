'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { APP_NAV_TOOLS_ID } from '@/lib/app-nav-tools';
import styles from './AppNav.module.css';

/** Primary destinations surfaced on every authed screen. */
const LINKS: ReadonlyArray<{ href: string; label: string; match: string }> = [
  // The current macrocycle's page: /macrocycle redirects there, as the wordmark does (#2868).
  // Active on its workouts and plan too, as Settings is across /settings/*.
  { href: '/macrocycle', label: 'Dashboard', match: '/macrocycle' },
  { href: '/history', label: 'History', match: '/history' },
  // What the body measurements show, and a focus block for an area that lags (#2276).
  { href: '/physique', label: 'Physique', match: '/physique' },
  { href: '/programs', label: 'Programs', match: '/programs' },
  // The program and focus blocks on one timeline (#1059).
  { href: '/calendar', label: 'Calendar', match: '/calendar' },
  { href: '/supplements', label: 'Supplements', match: '/supplements' },
  { href: '/glossary', label: 'Glossary', match: '/glossary' },
  // Points at the /settings hub (#679), which lists every settings section plus
  // the Import tool; `match` keeps this active across the whole /settings/* subtree.
  { href: '/settings', label: 'Settings', match: '/settings' },
];

/**
 * Persistent top navigation for the authenticated app shell. Rendered once by
 * the (authed) layout so every protected screen has a consistent, styled way to
 * move between sections — replacing the unstyled, dashboard-only nav that left
 * /programs a dead-end (#678).
 *
 * At phone width the header is one row, so it covers little of the page as it scrolls (#2191):
 * the links move into a panel that the Menu button opens, and only the brand, Menu and any
 * page tool (Rep max) stay in the row. Above that width the button is hidden and the links
 * sit in the row as before.
 */
export default function AppNav() {
  const pathname = usePathname() ?? '';
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  // A new page closes the menu.
  useEffect(() => setOpen(false), [pathname]);

  // The header is sticky, so a control reached with Shift+Tab could scroll in under it (WCAG
  // 2.4.11, #2692). Keep room for it, as the timer dock does at the bottom. It is measured, not
  // set in CSS: the links wrap to 100-144px between phone and desktop widths.
  const shown = !pathname.startsWith('/onboarding');
  useEffect(() => {
    const header = headerRef.current;
    if (!shown || !header) return;
    const root = document.documentElement;
    // Plus room for the focus ring, drawn 4px outside a control (`.focus-ring`), and a little air.
    // The header's own controls take it back (`.appHeader` in the CSS): they sit in that room, so
    // without it focusing one, as a closing dialog does for Rep max, would scroll the page to the top.
    const pad = () => {
      const room = `${header.offsetHeight + 8}px`;
      root.style.setProperty('scroll-padding-top', room);
      header.style.setProperty('--app-header-scroll-room', room);
    };
    pad();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(pad);
    observer?.observe(header);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('scroll-padding-top');
    };
  }, [shown]);

  // While open, Escape closes it and returns focus to Menu, and a tap anywhere but the panel or
  // Menu closes it. That includes a page tool in the header such as Rep max, so its dialog
  // never opens over the menu and the two never both answer one Escape.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  // Onboarding is a focused, nav-free flow — surfacing History/Programs/Settings
  // before setup completes would let a user wander out mid-onboarding. Matches the
  // pre-shell behavior, where the nav lived only under the macrocycle layout.
  if (!shown) return null;
  const nonCycleActive = pathname.startsWith('/non-cycle/');
  // Boundary-safe: exact hub match or a real sub-path, so a sibling like
  // `/settings-export` can't mis-highlight `/settings` (mirrors SettingsNav).
  const isActive = (match: string) => pathname === match || pathname.startsWith(`${match}/`);
  // Named on the phone's Menu button, where the links are hidden until it opens (#2927).
  const section = nonCycleActive ? 'Workout' : LINKS.find(({ match }) => isActive(match))?.label;

  // A link to the page already shown doesn't change the path, so choosing any link closes the menu.
  const close = () => setOpen(false);

  return (
    <header ref={headerRef} className={styles.appHeader}>
      <Link href="/macrocycle" className={styles.brand}>
        Lifting Logbook
      </Link>
      <nav aria-label="Primary" className={styles.nav}>
        {/* Before the links, so that Tab goes from Menu into the open panel. Hidden on desktop. */}
        <button
          ref={buttonRef}
          type="button"
          className={styles.menuButton}
          aria-label={section ? `Menu, ${section}` : 'Menu'}
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpen((wasOpen) => !wasOpen)}
        >
          <span className={styles.menuIcon} aria-hidden="true" />
          {section && <span className={styles.menuSection}>{section}</span>}
        </button>
        {/* On desktop `display: contents`, so the links stay items of the nav's row. */}
        <div ref={panelRef} id={menuId} className={open ? `${styles.links} ${styles.open}` : styles.links}>
          {LINKS.map(({ href, label, match }) => {
            const active = isActive(match);
            return (
              <Link
                key={href}
                href={href}
                className={active ? `${styles.link} ${styles.active}` : styles.link}
                aria-current={active ? 'page' : undefined}
                onClick={close}
              >
                {label}
              </Link>
            );
          })}
          {/* An action rather than a section: a non-cycle workout can start from any screen,
              with or without a current macrocycle (#1577). On a non-cycle page it loads the
              page afresh: a new workout's first set moves the address to its number without
              leaving the page, so a client-side link back to /non-cycle/new would keep that
              page, and the workout just recorded, mounted. */}
          {nonCycleActive ? (
            <a href="/non-cycle/new" className={`${styles.action} ${styles.active}`} aria-current="page">
              + Workout
            </a>
          ) : (
            <Link href="/non-cycle/new" className={styles.action} onClick={close}>
              + Workout
            </Link>
          )}
        </div>
        {/* Inside the nav so that a short control wraps with the links, not onto its own row. */}
        <div id={APP_NAV_TOOLS_ID} className={styles.tools} />
      </nav>
    </header>
  );
}
