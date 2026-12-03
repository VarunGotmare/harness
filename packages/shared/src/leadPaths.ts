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

const CARD_PATH_MAX = 400;

/**
 * The file a card's path names, or null when it must not be looked for: a path relative to a chat's
 * folders, an absolute one, `~/…` or `file://…`. Never `..`, a network path, another scheme, or
 * characters that hide or mark up text. The server decides which folders it may be in.
 */
export function cardFilePath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > CARD_PATH_MAX * 3) return null;
  let path = value;
  const local = /^file:\/\/(?:localhost)?(\/.*)$/i.exec(value);
  if (local !== null) {
    try {
      path = decodeURIComponent(local[1] ?? "");
    } catch {
      return null;
    }
  }
  const drive = /^[A-Za-z]:[\\/]/.test(path);
  if (drive) path = path.replaceAll("\\", "/");
  if (path.length === 0 || path.length > CARD_PATH_MAX || path !== path.trim()) return null;
  if (/[\\`<>\r\n]/.test(path) || hasHiddenCharacters(path)) return null;
  if (!drive && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)) return null;
  if (path.startsWith("//") || /^~[^/]/.test(path) || path === "~") return null;
  if (path.split("/").some((segment) => segment === "..")) return null;
  return path;
}

/** A report card's file: .md or .html; see cardFilePath. */
export function isSafeReportPath(value: unknown): value is string {
  return /\.(?:md|html?)$/i.test(cardFilePath(value) ?? "");
}

/** A screenshots card's image: png, jpg, webp or gif; see cardFilePath. */
export function isSafeScreenshotPath(value: unknown): value is string {
  return isScreenshotFile(cardFilePath(value) ?? "");
}

/** The image types a screenshots card shows; never SVG, which can carry script. */
export function isScreenshotFile(path: string): boolean {
  return /\.(?:png|jpe?g|webp|gif)$/i.test(path);
}
