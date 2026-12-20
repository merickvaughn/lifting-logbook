import { SETTINGS_SECTIONS, sectionTitle } from './sections';

// The pages import server-only data helpers; their metadata is all this test reads.
jest.mock('@/lib/api', () => ({}));
jest.mock('@/lib/active-program', () => ({}));
jest.mock('@/lib/preferences', () => ({}));
jest.mock('@/lib/read-user-programs', () => ({}));
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));

describe('settings section titles (#1889)', () => {
  it('names the section in the tab title', () => {
    expect(sectionTitle('/settings/units')).toBe('Units — Settings — Lifting Logbook');
  });

  it('refuses a path that is not a section', () => {
    expect(() => sectionTitle('/settings/nope')).toThrow('/settings/nope');
  });

  it.each(SETTINGS_SECTIONS.map((s) => [s.href, s.label]))('%s has a tab title naming %s', async (href, label) => {
    const page = await import(`.${href.slice('/settings'.length)}/page`);
    expect(page.metadata.title).toBe(`${label} — Settings — Lifting Logbook`);
  });
});
