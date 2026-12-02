import { stripHiddenCharacters } from "./leadPaths.ts";

/** One plain line: no markup, no newlines, Markdown punctuation escaped. */
export function plain(value: unknown, max = 240): string | null {
  if (typeof value !== "string") return null;
  // Stripped again after the cut, which may split an emoji that hides its parts.
  const line = stripHiddenCharacters(
    stripHiddenCharacters(value.replace(/[\t\r\n\u2028\u2029]+/g, " "))
      .replace(/[<>]/g, "")
      .trim()
      .slice(0, max),
  );
  return line === "" ? null : line.replace(/([\\`*_[\]#|~])/g, "\\$1");
}

/**
 * What to show for an `update` block that can't be drawn as a card, so its JSON never does: its own
 * text, else a short note. Null when the block is not an update, whose rules stay their own.
 */
export function unreadableUpdateMarkdown(body: string): string | null {
  if (!/"type"\s*:\s*"update"/.test(body)) return null;
  const field = /"text"\s*:\s*("(?:[^"\\\r\n]|\\.)*")/.exec(body)?.[1];
  let value: unknown = null;
  try {
    value = field === undefined ? null : JSON.parse(field);
  } catch {
    // The note below stands in.
  }
  return plain(value, 120) ?? "An update could not be shown.";
}
