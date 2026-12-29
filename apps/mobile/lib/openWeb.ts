import { resolveConfig } from '../config';
import { openInBrowser } from '../open-in-browser';

const { webUrl } = resolveConfig();

/** Opens a page of the web app (`path` starts with `/`) in the phone's browser. */
export function openWeb(path: string) {
  openInBrowser(`${webUrl}${path}`);
}
