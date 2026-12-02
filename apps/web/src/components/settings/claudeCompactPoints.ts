import {
  CLAUDE_COMPACT_POINT_DEFAULT,
  CLAUDE_COMPACT_POINT_MAX,
  CLAUDE_COMPACT_POINT_MIN,
  type ClaudeCompactThreadKind,
  type ServerClaudeCompaction,
} from "@t3tools/contracts";

const STEP = 50_000;

/** The slider's stops. The last one is Claude's largest, which is not a whole step. */
export const CLAUDE_COMPACT_POINTS: ReadonlyArray<number> = [
  ...Array.from(
    { length: Math.ceil((CLAUDE_COMPACT_POINT_MAX - CLAUDE_COMPACT_POINT_MIN) / STEP) },
    (_, index) => CLAUDE_COMPACT_POINT_MIN + index * STEP,
  ),
  CLAUDE_COMPACT_POINT_MAX,
];

/** The stop nearest a saved value, which an older setting or the API can put between stops. */
export const claudeCompactPointIndex = (point: number): number =>
  CLAUDE_COMPACT_POINTS.reduce(
    (best, candidate, index) =>
      Math.abs(candidate - point) < Math.abs(CLAUDE_COMPACT_POINTS[best]! - point) ? index : best,
    0,
  );

/** Where a slider stands: a number, or why there is not one. */
export type ClaudeCompactPointView =
  | { readonly kind: "tokens"; readonly at: number; readonly fromClaude: boolean }
  | { readonly kind: "claude" | "perModel" | "differs" | "off" };

/** What an untouched or set slider really does, given what each Claude provider reports. */
export function claudeCompactPointView(
  thread: ClaudeCompactThreadKind,
  point: number | null,
  providers: ReadonlyArray<ServerClaudeCompaction>,
): ClaudeCompactPointView {
  if (providers.length > 0 && providers.every((provider) => provider.kind === "off")) {
    return { kind: "off" };
  }
  if (point !== null) return { kind: "tokens", at: point, fromClaude: false };
  const views = providers
    .filter((provider) => provider.kind !== "off")
    .map((provider): ClaudeCompactPointView => {
      if (provider.kind === "tokens") {
        // A Space or crew chat never goes past the default on its own.
        const at =
          thread === "normal" ? provider.at : Math.min(provider.at, CLAUDE_COMPACT_POINT_DEFAULT);
        return { kind: "tokens", at, fromClaude: at === provider.at };
      }
      if (provider.kind === "perModel") return { kind: "perModel" };
      return thread === "normal" && provider.kind === "claude"
        ? { kind: "claude" }
        : { kind: "tokens", at: CLAUDE_COMPACT_POINT_DEFAULT, fromClaude: false };
    });
  const [first, ...rest] = views;
  if (first === undefined) {
    return { kind: "tokens", at: CLAUDE_COMPACT_POINT_DEFAULT, fromClaude: false };
  }
  const same = rest.every(
    (view) =>
      view.kind === first.kind &&
      (view.kind !== "tokens" || first.kind !== "tokens" || view.at === first.at),
  );
  return same ? first : { kind: "differs" };
}
