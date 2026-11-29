import type { EnvironmentHeroLinesRequest } from "@t3tools/contracts";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { generateEnvironmentHeroLines } from "@t3tools/client-runtime/voice-input";

import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";

/**
 * Lines a small model wrote for the new chat headline, kept in a queue so each new chat shows a
 * fresh line at once and the next batch is fetched in the background. A batch is tied to the names it
 * uses; a different name, lead or project starts a new queue.
 */
interface Store {
  readonly key: string;
  readonly queue: ReadonlyArray<string>;
  /** Recent lines already shown, sent back so the model doesn't repeat itself. */
  readonly shown: ReadonlyArray<string>;
}

const STORAGE_KEY = "vzn:hero-lines";
const REFILL_BELOW = 2;
const SHOWN_LIMIT = 30;
const FAILURE_COOLDOWN_MS = 5 * 60_000;

let store: Store | null = null;
let inFlight: string | null = null;
let failedAt = 0;

function read(): Store {
  if (store) return store;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Store>) : null;
    store = {
      key: typeof parsed?.key === "string" ? parsed.key : "",
      queue: Array.isArray(parsed?.queue) ? parsed.queue.filter((x) => typeof x === "string") : [],
      shown: Array.isArray(parsed?.shown) ? parsed.shown.filter((x) => typeof x === "string") : [],
    };
  } catch {
    store = { key: "", queue: [], shown: [] };
  }
  return store;
}

function write(next: Store) {
  store = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be refused; the queue still works for this session.
  }
}

export function heroLinesKey(you: string | null, lead: string | null, project: string | null) {
  return JSON.stringify([you ?? "", lead ?? "", project ?? ""]);
}

/** Takes up to `count` unseen lines for `key` off the queue and remembers them as shown. */
export function takeHeroLines(key: string, count: number): ReadonlyArray<string> {
  const current = read();
  if (current.key !== key || current.queue.length === 0) return [];
  const taken = current.queue.slice(0, count);
  write({
    key,
    queue: current.queue.slice(count),
    shown: [...current.shown, ...taken].slice(-SHOWN_LIMIT),
  });
  return taken;
}

/** Fetches a new batch in the background when the queue for `key` is running low. */
export function refillHeroLines(
  key: string,
  prepared: PreparedConnection,
  request: EnvironmentHeroLinesRequest,
) {
  const current = read();
  const sameKey = current.key === key;
  const low = !sameKey || current.queue.length < REFILL_BELOW;
  if (!low || inFlight === key || Date.now() - failedAt < FAILURE_COOLDOWN_MS) return;
  inFlight = key;
  runEnvironmentSpeech(
    generateEnvironmentHeroLines(prepared, {
      ...request,
      avoid: (sameKey ? [...current.shown, ...current.queue] : []).slice(-SHOWN_LIMIT),
    }),
  )
    .then(({ lines }) => {
      const latest = read();
      const keep = latest.key === key;
      write({
        key,
        queue: [...(keep ? latest.queue : []), ...lines],
        shown: keep ? latest.shown : [],
      });
    })
    .catch(() => {
      failedAt = Date.now();
    })
    .finally(() => {
      if (inFlight === key) inFlight = null;
    });
}

/** "Sunday evening", in the person's own clock. */
export function heroWhen(date: Date) {
  const hour = date.getHours();
  const part =
    hour >= 5 && hour < 12
      ? "morning"
      : hour >= 12 && hour < 17
        ? "afternoon"
        : hour >= 17 && hour < 22
          ? "evening"
          : "late night";
  return `${date.toLocaleDateString("en-US", { weekday: "long" })} ${part}`;
}
