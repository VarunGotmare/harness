/** The text and path rules of lead cards, shared by every client and the server. */

// Characters that would be hidden but are part of how visible text is written: a joiner between two
// emoji (a family, a profession), a single joiner between two Arabic-script letters (Persian), and
// the tags of the three flags that use them (England, Scotland, Wales). Never a bidi control.
const VISIBLE = [
  String.raw`(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}️])‍(?=\p{Extended_Pictographic})`,
  String.raw`(?<=(?=[\p{L}\p{M}])\p{Script_Extensions=Arabic})[‌‍](?=(?=\p{L})\p{Script_Extensions=Arabic})`,
  String.raw`(?<=\u{1F3F4})\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}`,
].join("|");
// Control and format characters (which include the ones that reorder text) and line separators.
const HIDDEN = new RegExp(String.raw`(${VISIBLE})|[\p{Cc}\p{Cf}  ]`, "gu");

/** Text without the characters that cannot be seen or that change the order it shows in. */
export function stripHiddenCharacters(text: string): string {
  return text.replace(HIDDEN, (_match, visible: string | undefined) => visible ?? "");
}

export function hasHiddenCharacters(text: string): boolean {
  return stripHiddenCharacters(text) !== text;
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
