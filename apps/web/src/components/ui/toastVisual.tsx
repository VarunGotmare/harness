/** The little pixel scene on the left of a toast. Each names what happened, not its severity. */
export type ToastVisualKind =
  | "done"
  | "failed"
  | "info"
  | "warning"
  | "working"
  | "tests"
  | "merged"
  | "pushed"
  | "deploy-live"
  | "deploy-failed"
  | "faster"
  | "context"
  | "session"
  | "handoff"
  | "approval"
  | "database"
  | "memory";

// 7x7 dot maps. g green, r red, a amber, b blue, v violet, w white, . dim, space off.
const SCENES: Record<ToastVisualKind, ReadonlyArray<string>> = {
  done: [".......", "......g", ".....g.", "g...g..", ".g.g...", "..g....", "......."],
  failed: ["r.....r", ".r...r.", "..r.r..", "...r...", "..r.r..", ".r...r.", "r.....r"],
  info: [".......", "...b...", ".......", "...b...", "...b...", "...b...", "......."],
  warning: ["...a...", "...a...", "...a...", "...a...", ".......", "...a...", "......."],
  working: ["b.b.b.b", ".b.b.b.", "b.b.b.b", ".b.b.b.", "b.b.b.b", ".b.b.b.", "b.b.b.b"],
  memory: [".vvvvv.", ".vvvvv.", ".vvvvv.", ".vvvvv.", ".vv.vv.", ".v...v.", "......."],
  tests: ["ggggggg", "ggggggg", "ggggggg", "ggggggg", "ggggggg", "gggg...", "......."],
  merged: ["v......", "v......", "v...v..", "v..v...", "v.v....", "vv.....", "v......"],
  pushed: ["...b...", "..bbb..", ".b.b.b.", "...b...", "...b...", "...b...", "...b..."],
  "deploy-live": [".......", ".......", "......g", ".....g.", "b.b.g..", "....g..", "......."],
  "deploy-failed": [".......", "....r.r", ".....r.", "b.b.r.r", ".......", ".......", "......."],
  faster: [".......", "......g", "......g", "....w.g", "..w.w.g", "w.w.w.g", "w.w.w.g"],
  context: ["aaaaaaa", "aaaaaaa", "aaaaaaa", "aaaaaaa", "aaaaaaa", "aaaa...", "......."],
  session: ["ggggrr.", "ggggrr.", "gggrr..", "gggrr..", "ggggr..", "gggr...", "......."],
  handoff: [".......", "b......", "bb..v..", "bbbbvv.", "bb..v..", "b......", "......."],
  database: [".ggggg.", "g.....g", ".ggggg.", "g.....g", ".ggggg.", "g.....g", ".ggggg."],
  approval: ["..aaa..", ".a...a.", ".....a.", "....a..", "...a...", ".......", "...a..."],
};

const FILL: Record<string, string> = {
  g: "var(--color-success, #22c55e)",
  r: "var(--color-destructive, #ef4444)",
  a: "var(--color-warning, #f59e0b)",
  b: "var(--color-info, #3b82f6)",
  v: "#a78bfa",
  w: "currentColor",
  ".": "currentColor",
};

/** A toast type maps to a scene when the caller names none. */
export function toastVisualForType(type: unknown): ToastVisualKind | null {
  switch (type) {
    case "success":
      return "done";
    case "error":
      return "failed";
    case "warning":
      return "warning";
    case "loading":
      return "working";
    case "info":
      return "info";
    default:
      return null;
  }
}

function cellsFor(kind: ToastVisualKind) {
  return SCENES[kind].flatMap((row, y) =>
    [...row].flatMap((cell, x) => (cell === " " ? [] : [{ id: `${x}:${y}`, x, y, cell }])),
  );
}

export function ToastVisual({ kind }: { readonly kind: ToastVisualKind }) {
  return (
    <svg
      aria-hidden
      className="vzn-toast-visual size-9 shrink-0 rounded-lg bg-muted p-1 text-foreground"
      data-kind={kind}
      viewBox="0 0 28 28"
    >
      {cellsFor(kind).map(({ id, x, y, cell }) => (
        <circle
          key={id}
          cx={x * 4 + 2}
          cy={y * 4 + 2}
          r={cell === "." ? 0.8 : 1.6}
          fill={FILL[cell]}
          opacity={cell === "." ? 0.18 : 1}
          style={kind === "working" ? { animationDelay: `${(x + y) * 90}ms` } : undefined}
        />
      ))}
    </svg>
  );
}
