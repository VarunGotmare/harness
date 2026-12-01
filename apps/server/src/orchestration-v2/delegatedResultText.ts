/** Every block of a delegated-completion message starts with this; clients split on it. */
const HEADER_PREFIX = /^Delegated task /gm;

/**
 * A child's result as it goes inside the parent's completion message. A line of the result that
 * starts like a block header is indented, so neither the parent agent nor the client can mistake
 * text the child wrote or quoted for the start of another task's result.
 */
export function quoteDelegatedResult(result: string): string {
  return result.replace(HEADER_PREFIX, "  Delegated task ");
}
