/**
 * Which how-to video link a lift shows in a workout (#2284, #2291), for web and mobile alike.
 *
 * Precedence: the lifter's own link, then the catalog's curated video, then a YouTube search
 * for the lift's form. Every kind opens outside the app; nothing here loads anything.
 */

import { builtInLiftFor, parseHttpUrl, type HttpUrl } from '@lifting-logbook/core';

export type LiftDemoLinkKind = 'lifter' | 'curated' | 'search';

export interface LiftDemoLink {
  href: string;
  kind: LiftDemoLinkKind;
  /** The link's visible text. */
  label: string;
  /** The link's full accessible name: the lift, what it opens and that it opens in a new tab. */
  accessibleName: string;
}

const NEW_TAB = 'opens in a new tab';

/**
 * A link's accessible name without "opens in a new tab", for the phone, whose link button says
 * itself that it opens the browser (#3423).
 */
export function accessibleNameInApp(link: Pick<LiftDemoLink, 'accessibleName'>): string {
  return link.accessibleName.replace(new RegExp(`, ${NEW_TAB}$`), '');
}

/** The search the fallback link runs. */
export function liftDemoSearchUrl(liftName: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(liftName)}+form`;
}

/** A video length in plain words: "45 seconds" under a minute, else "1 minute", "2 minutes". */
export function videoLengthWords(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

/**
 * The lifter's link, parsed, when it is an https URL. Anything else shows the catalog video or
 * the search instead: the API refuses such a link on save (#2293), so this only guards stored
 * data the API never wrote. Core's parser, not the platform `URL`, so mobile reads it the same.
 */
function lifterLink(url: string | null | undefined): HttpUrl | undefined {
  const parsed = url ? parseHttpUrl(url) : undefined;
  return parsed?.protocol === 'https:' ? parsed : undefined;
}

/**
 * The how-to link for a lift, by the name the workout shows. `lifterUrl` is the lifter's own
 * link for that lift, if they set one; it wins over the catalog's video.
 */
export function liftDemoLink(liftName: string, lifterUrl?: string | null): LiftDemoLink {
  const own = lifterLink(lifterUrl);
  if (own && lifterUrl) {
    const host = own.hostname.replace(/^www\./, '');
    return {
      href: lifterUrl,
      kind: 'lifter',
      label: `How to (${host})`,
      // Starts with the visible label, so a voice user can say what they see (WCAG 2.5.3).
      accessibleName: `How to (${host}): ${liftName}, your video link, ${NEW_TAB}`,
    };
  }
  const demo = builtInLiftFor(liftName)?.demo;
  if (demo) {
    return {
      href: demo.url,
      kind: 'curated',
      label: 'How to',
      accessibleName: `How to: ${liftName}, video, ${videoLengthWords(demo.durationSec)}, ${demo.source} on YouTube, ${NEW_TAB}`,
    };
  }
  return {
    href: liftDemoSearchUrl(liftName),
    kind: 'search',
    label: 'How to',
    accessibleName: `How to: ${liftName}, search YouTube for form videos, ${NEW_TAB}`,
  };
}
