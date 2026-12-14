import { builtInLiftFor, LIFT_CATALOG } from '@lifting-logbook/core';
import { liftDemoLink, liftDemoSearchUrl } from './liftDemo';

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
      accessibleName: 'How to: Back Squat, your video link on instagram.com, opens in a new tab',
    });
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
    expect(accessibleName).toMatch(/\d+ (seconds|minutes?)/);
  });

  it('finds the video under an alias too', () => {
    const bench = builtInLiftFor('Bench Press');
    expect(bench?.demo).toBeDefined();
    const alias = bench?.aliases?.[0];
    if (alias) expect(liftDemoLink(alias).href).toBe(bench?.demo?.url);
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
