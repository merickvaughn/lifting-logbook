import { builtInLiftFor, LIFT_CATALOG } from '@lifting-logbook/core';
import { liftDemoLink, liftDemoSearchUrl, videoLengthWords } from './liftDemo';

const squatDemo = builtInLiftFor('Back Squat')?.demo;
// A catalog lift with no curated video yet, found from the data so the test doesn't go stale
// as curation proceeds (#2295).
const uncurated = LIFT_CATALOG.find((lift) => !lift.demo);

describe('liftDemoLink', () => {
  it('has the fixtures it needs', () => {
    expect(squatDemo).toBeDefined();
  });

  it("puts the lifter's own link ahead of the catalog's video", () => {
    const link = liftDemoLink('Back Squat', 'https://www.instagram.com/p/abc123/');
    expect(link).toEqual({
      href: 'https://www.instagram.com/p/abc123/',
      kind: 'lifter',
      label: 'How to (instagram.com)',
      accessibleName: 'How to (instagram.com): Back Squat, your video link, opens in a new tab',
      accessibleNameInApp: 'How to (instagram.com): Back Squat, your video link',
    });
  });

  it('starts every accessible name with the visible label (WCAG 2.5.3)', () => {
    for (const link of [
      liftDemoLink('Back Squat', 'https://youtu.be/abc'),
      liftDemoLink('Back Squat'),
      liftDemoLink('My Odd Lift'),
    ]) {
      expect(link.accessibleName.startsWith(link.label)).toBe(true);
    }
  });

  it("links the catalog's video when the lifter has no link", () => {
    const link = liftDemoLink('Back Squat');
    expect(link.kind).toBe('curated');
    expect(link.href).toBe(squatDemo?.url);
    expect(link.label).toBe('How to');
  });

  it('names the lift, the video, its length, its source and the new tab', () => {
    const { accessibleName } = liftDemoLink('Back Squat', null);
    expect(accessibleName).toContain('Back Squat');
    expect(accessibleName).toContain('video');
    expect(accessibleName).toContain(squatDemo?.source);
    expect(accessibleName).toContain('opens in a new tab');
    expect(accessibleName).toContain(`, video, ${videoLengthWords(squatDemo?.durationSec ?? 0)}, `);
  });

  it('gives a length in seconds under a minute, else in whole minutes', () => {
    expect(videoLengthWords(15)).toBe('15 seconds');
    expect(videoLengthWords(59)).toBe('59 seconds');
    expect(videoLengthWords(60)).toBe('1 minute');
    expect(videoLengthWords(89)).toBe('1 minute');
    expect(videoLengthWords(90)).toBe('2 minutes');
    expect(videoLengthWords(120)).toBe('2 minutes');
  });

  it('finds the video under an alias too', () => {
    expect(liftDemoLink('Flat Bench Press').href).toBe(builtInLiftFor('Bench Press')?.demo?.url);
  });

  it('searches YouTube for a catalog lift with no video', () => {
    expect(uncurated).toBeDefined();
    const name = uncurated?.name ?? '';
    const link = liftDemoLink(name);
    expect(link.kind).toBe('search');
    expect(link.href).toBe(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(name)}+form`,
    );
  });

  it('searches YouTube for a custom lift, encoding its name', () => {
    const link = liftDemoLink('Landmine Press & Twist');
    expect(link).toEqual({
      href: 'https://www.youtube.com/results?search_query=Landmine%20Press%20%26%20Twist+form',
      kind: 'search',
      label: 'How to',
      accessibleName: 'How to: Landmine Press & Twist, search YouTube for form videos, opens in a new tab',
      accessibleNameInApp: 'How to: Landmine Press & Twist, search YouTube for form videos',
    });
    expect(link.href).toBe(liftDemoSearchUrl('Landmine Press & Twist'));
  });

  it("ignores a lifter link that isn't https or isn't a URL", () => {
    expect(liftDemoLink('Back Squat', 'http://example.com/squat').kind).toBe('curated');
    expect(liftDemoLink('Back Squat', 'javascript:alert(1)').kind).toBe('curated');
    expect(liftDemoLink('Back Squat', 'my squat video').href).toBe(squatDemo?.url);
    expect(liftDemoLink('Landmine Press', '').kind).toBe('search');
  });
});
