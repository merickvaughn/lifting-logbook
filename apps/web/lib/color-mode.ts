/**
 * Which theme the page wears (#1801, ADR-057).
 *
 * A theme is an accent (`navy`, `iron`) in a color mode. The dark variant of an accent is a
 * theme of its own, `<accent>-dark`, set on `<html data-theme="…">`. The lifter's choices live
 * in `localStorage` only: the accent under `theme`, the color mode under `color-mode`. With no
 * choice, or `auto`, the page follows the device.
 */
/** A `[data-theme]` block in `globals.css`. */
type Theme = 'navy' | 'iron' | 'navy-dark' | 'iron-dark';

const ACCENT_STORAGE_KEY = 'theme';
const COLOR_MODE_STORAGE_KEY = 'color-mode';
const DARK_QUERY = '(prefers-color-scheme: dark)';
/** `window` property holding a choice that couldn't be stored, so the script still honors it. */
const UNSAVED_MODE = '__unsavedColorMode';
/** `window` property holding the script's observer; its presence shows the script has run. */
const THEME_OBSERVER = '__themeObserver';

const COLOR_MODES = ['auto', 'light', 'dark'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

/** The stored color mode, or `auto` for anything missing or unknown. */
function parseColorMode(stored: string | null | undefined): ColorMode {
  return COLOR_MODES.find((mode) => mode === stored) ?? 'auto';
}

/** The theme for the stored accent and color mode on a device that is, or isn't, set to dark. */
export function resolveTheme(
  accent: string | null | undefined,
  mode: string | null | undefined,
  systemDark: boolean,
): Theme {
  const base = accent === 'iron' ? 'iron' : 'navy';
  const colorMode = parseColorMode(mode);
  const dark = colorMode === 'dark' || (colorMode === 'auto' && systemDark);
  return dark ? `${base}-dark` : base;
}

/**
 * The inline `<head>` script. It applies the theme before first paint, so a dark page never
 * flashes light, and again whenever the device's setting changes or another tab changes the
 * choice. It runs before any bundle, so it repeats {@link resolveTheme}'s rule; `color-mode.test.ts` runs both over every
 * combination.
 *
 * It also puts the theme back when something removes it. React owns `<html>`, and whenever it
 * renders the document root on the client (recovering from a hydration mismatch, say) it strips
 * every attribute `<html>` has and doesn't run this script again, which left a dark page light
 * until the setting was toggled (#2120). Only a removal is undone, never a change, so the script
 * can't end up fighting another writer.
 */
export const themeInitScript =
  '(function(){var q=null,h=document.documentElement;' +
  'function apply(){var a=null,m=null;' +
  `try{a=localStorage.getItem('${ACCENT_STORAGE_KEY}');m=localStorage.getItem('${COLOR_MODE_STORAGE_KEY}');}catch(e){}` +
  "var b=a==='iron'?'iron':'navy';" +
  `m=window.${UNSAVED_MODE}||m;` +
  "var d=m==='dark'||(m!=='light'&&!!q&&q.matches);" +
  "h.setAttribute('data-theme',d?b+'-dark':b);}" +
  `try{q=window.matchMedia('${DARK_QUERY}');q.addEventListener('change',apply);}catch(e){}` +
  "window.addEventListener('storage',apply);" +
  `try{window.${THEME_OBSERVER}=new MutationObserver(function(){if(!h.hasAttribute('data-theme'))apply();});` +
  `window.${THEME_OBSERVER}.observe(h,{attributes:true,attributeFilter:['data-theme']});}catch(e){}` +
  'apply();})();';

/**
 * Runs {@link themeInitScript} when the `<head>` copy never ran. When server rendering fails,
 * Next sends an error shell and the browser renders the whole page, `<head>` included, and a
 * `<script>` React renders on the client never runs (#2120).
 */
export function ensureThemeScript(): void {
  if (THEME_OBSERVER in window) return;
  const script = document.createElement('script');
  script.textContent = themeInitScript;
  document.head.appendChild(script);
}

/** The stored color mode. `auto` when storage can't be read. */
export function readColorMode(): ColorMode {
  try {
    return parseColorMode(window.localStorage.getItem(COLOR_MODE_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

/**
 * Applies a color mode to this page and stores it. Returns `false` when it couldn't be stored,
 * in which case the page changes but the choice is lost on reload.
 */
export function chooseColorMode(mode: ColorMode): boolean {
  let accent: string | null = null;
  let saved = true;
  try {
    accent = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    window.localStorage.setItem(COLOR_MODE_STORAGE_KEY, mode);
  } catch {
    saved = false;
  }
  Object.assign(window, { [UNSAVED_MODE]: saved ? undefined : mode });
  const systemDark = window.matchMedia?.(DARK_QUERY).matches ?? false;
  document.documentElement.setAttribute('data-theme', resolveTheme(accent, mode, systemDark));
  return saved;
}
