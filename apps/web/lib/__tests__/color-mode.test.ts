/**
 * @jest-environment jsdom
 */
import { chooseColorMode, ensureThemeScript, resolveTheme, themeInitScript } from '../color-mode';

const accents = ['navy', 'iron'] as const;
const modes = ['auto', 'light', 'dark'] as const;

// Every combination, written out rather than computed by the rule under test.
const expected = {
  navy: { auto: ['navy', 'navy-dark'], light: ['navy', 'navy'], dark: ['navy-dark', 'navy-dark'] },
  iron: { auto: ['iron', 'iron-dark'], light: ['iron', 'iron'], dark: ['iron-dark', 'iron-dark'] },
} as const;

const cases = accents.flatMap((accent) =>
  modes.flatMap((mode) =>
    [false, true].map((systemDark) => ({
      accent: accent as string | null,
      mode: mode as string | null,
      systemDark,
      theme: expected[accent][mode][systemDark ? 1 : 0] as string,
    })),
  ),
);

// Missing or unknown stored values read as navy, and as auto.
for (const unknown of [null, '', 'neon', 'navy-dark']) {
  cases.push(
    { accent: unknown, mode: unknown, systemDark: false, theme: 'navy' },
    { accent: unknown, mode: unknown, systemDark: true, theme: 'navy-dark' },
  );
}

describe('resolveTheme', () => {
  it.each(cases)(
    'accent=$accent mode=$mode systemDark=$systemDark gives $theme',
    ({ accent, mode, systemDark, theme }) => {
      expect(resolveTheme(accent, mode, systemDark)).toBe(theme);
    },
  );
});

describe('themeInitScript', () => {
  function runScript(systemDark: boolean) {
    let listener: () => void = () => {};
    const query = {
      matches: systemDark,
      addEventListener: (_: string, fn: () => void) => {
        listener = fn;
      },
    };
    window.matchMedia = jest.fn().mockReturnValue(query);
    new Function(themeInitScript)();
    return {
      theme: () => document.documentElement.getAttribute('data-theme'),
      setDeviceDark(dark: boolean) {
        query.matches = dark;
        listener();
      },
    };
  }

  const matchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });
  afterEach(() => {
    jest.restoreAllMocks();
    window.matchMedia = matchMedia;
    // Each run installs an observer on the shared <html>; leave none behind for the next test.
    (Reflect.get(window, '__themeObserver') as MutationObserver | undefined)?.disconnect();
  });

  it.each(cases)(
    'agrees with resolveTheme for accent=$accent mode=$mode systemDark=$systemDark',
    ({ accent, mode, systemDark, theme }) => {
      if (accent !== null) window.localStorage.setItem('theme', accent);
      if (mode !== null) window.localStorage.setItem('color-mode', mode);
      expect(runScript(systemDark).theme()).toBe(theme);
    },
  );

  it('follows a device change in auto, and holds against it once a mode is stored', () => {
    const page = runScript(false);
    page.setDeviceDark(true);
    expect(page.theme()).toBe('navy-dark');

    window.localStorage.setItem('color-mode', 'light');
    page.setDeviceDark(true);
    expect(page.theme()).toBe('navy');
  });

  it('follows a choice made in another tab', () => {
    const page = runScript(false);
    window.localStorage.setItem('color-mode', 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: 'color-mode' }));
    expect(page.theme()).toBe('navy-dark');
  });

  it('keeps a choice that could not be stored when the device changes', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const page = runScript(false);
    expect(chooseColorMode('light')).toBe(false);
    page.setDeviceDark(true);
    expect(page.theme()).toBe('navy');

    jest.restoreAllMocks();
    expect(chooseColorMode('auto')).toBe(true);
  });

  it('puts the stored theme back when React strips the attributes from <html>', async () => {
    window.localStorage.setItem('color-mode', 'dark');
    window.localStorage.setItem('theme', 'iron');
    const page = runScript(false);
    expect(page.theme()).toBe('iron-dark');

    // What React does when it renders the document root on the client (#2120).
    const { attributes } = document.documentElement;
    while (attributes.length) document.documentElement.removeAttributeNode(attributes[0]);
    await Promise.resolve();
    expect(page.theme()).toBe('iron-dark');

    // A change by another writer is left alone, so the two can't fight.
    document.documentElement.setAttribute('data-theme', 'navy');
    await Promise.resolve();
    expect(page.theme()).toBe('navy');
  });

  it('ensureThemeScript adds the script only when it has not run', () => {
    const added = () =>
      [...document.head.querySelectorAll('script')].filter((s) => s.textContent === themeInitScript);
    Reflect.deleteProperty(window, '__themeObserver');
    ensureThemeScript();
    expect(added()).toHaveLength(1);
    added()[0].remove();

    runScript(false);
    ensureThemeScript();
    expect(added()).toHaveLength(0);
  });

  it('still follows the device when storage throws', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(runScript(true).theme()).toBe('navy-dark');
  });
});
