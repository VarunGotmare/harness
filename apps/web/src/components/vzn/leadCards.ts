/** "owner/repo#57" for a pull request link, so the card always says which repository it means. */
export function pullRequestLabel(url: string): string | null {
  const match = /^https:\/\/[^/]+\/(.+)\/pull\/(\d+)\/?$/.exec(url);
  return match === null ? null : `${match[1]}#${match[2]}`;
}

/**
 * Merge and Review act on a pull request only when the card's thread has it linked and open; a
 * URL the lead merely wrote, from any host or repository, gets no buttons.
 */
export function pullRequestActionable(linkedState: string | null): boolean {
  return linkedState === "open";
}

/** A before and after pair, in that order, or null when the images are not exactly that. */
export function beforeAfterPair<T extends { readonly label: string }>(
  items: ReadonlyArray<T>,
): readonly [T, T] | null {
  if (items.length !== 2) return null;
  const labelled = (label: string) => items.find((item) => item.label.toLowerCase() === label);
  const before = labelled("before");
  const after = labelled("after");
  return before === undefined || after === undefined ? null : [before, after];
}

/** The message a Done card's Merge or Review button sends to the lead. */
export function pullRequestAction(action: "merge" | "review", url: string): string {
  return `${action === "merge" ? "Merge" : "Review"} ${url}`;
}

/** Where a report opens: the artifact viewer for a page, the files viewer for Markdown. */
export function reportViewer(path: string): "page" | "files" {
  return /\.html?$/i.test(path) ? "page" : "files";
}
