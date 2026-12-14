/*
  Small facts about the app in front, for showing it (the website decides what counts as chatting: docs/API.md).
*/

const BROWSER = /\b(chrome|chromium|edge|firefox|safari|brave|opera|vivaldi|arc|yandex|duckduckgo)\b/i;

/** A web browser (then the window title holds the site's name). */
export function isBrowser(app: string | null | undefined): boolean {
  return Boolean(app && BROWSER.test(app));
}

/** "Messages | Fanvue" from "Messages | Fanvue - Google Chrome": the window title without the browser's own name. */
export function cleanTitle(title: string | null | undefined): string {
  if (!title) return '';
  return title
    .replace(/\s+[-—–]\s+(google chrome|mozilla firefox|microsoft edge|brave|opera|vivaldi|chromium|safari)$/i, '')
    .replace(/\s+and \d+ more pages?$/i, '')
    .trim();
}
