/** The text and path rules of lead cards, shared by every client and the server. */

// Control and format characters (which include the ones that reorder text) and line separators.
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
// A joiner between two emoji, as in a family or a profession.
const EMOJI_JOINER =
  /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})/gu;

/** Whether text holds a character that cannot be seen or that changes the order it shows in. */
export function hasHiddenCharacters(text: string): boolean {
  return text.replace(EMOJI_JOINER, "").search(HIDDEN) !== -1;
}

export function stripHiddenCharacters(text: string): string {
  return text
    .split(EMOJI_JOINER)
    .map((part) => part.replace(HIDDEN, ""))
    .join("\u200D");
}

/**
 * A report card's file: a .md or .html path, relative to the project or Space folder or absolute
 * inside it. No `..` segment, no scheme (`file:`, `javascript:`), no `~`, backslash or backtick.
 * Whether an absolute path is inside the folder is checked where the folder is known.
 */
export function isSafeReportPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 400) return false;
  if (value !== value.trim() || /[\\`<>~]/.test(value)) return false;
  if (hasHiddenCharacters(value)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) || value.startsWith("//")) return false;
  if (value.split("/").some((segment) => segment === "..")) return false;
  return /\.(?:md|html?)$/i.test(value);
}

/**
 * A screenshots card's image: a png, jpg, webp or gif path relative to a thread's checkout. No
 * absolute path, `..` segment, scheme, `~`, backslash or backtick. The server checks containment.
 */
export function isSafeScreenshotPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 400) return false;
  if (value !== value.trim() || /[\\`<>~]|^\/|\/\//.test(value)) return false;
  if (hasHiddenCharacters(value)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  if (value.split("/").some((segment) => segment === "..")) return false;
  return isScreenshotFile(value);
}

/** The image types a screenshots card shows; never SVG, which can carry script. */
export function isScreenshotFile(path: string): boolean {
  return /\.(?:png|jpe?g|webp|gif)$/i.test(path);
}
