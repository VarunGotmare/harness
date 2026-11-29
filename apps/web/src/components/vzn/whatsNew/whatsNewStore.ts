import { useSyncExternalStore } from "react";

import { APP_VERSION } from "../../../branding";
import { WHATS_NEW_RELEASES, type WhatsNewRelease } from "./releases";

const SEEN_KEY = "vzn:whats-new:seen";
// Keys only an app someone has used would hold, so a fresh install is not greeted with news.
const USED_BEFORE_KEYS = ["vzn:prefs", "t3code:last-used-project:v1", "t3code:composer-drafts:v1"];

function parse(version: string): number[] {
  return version
    .split("-")[0]!
    .split(".")
    .map((part) => Number.parseInt(part, 10) || 0);
}

export function compareVersions(a: string, b: string): number {
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Releases newer than `seen` up to `current`, newest first. */
export function releasesBetween(
  seen: string,
  current: string,
  releases: ReadonlyArray<WhatsNewRelease> = WHATS_NEW_RELEASES,
): WhatsNewRelease[] {
  return releases
    .filter(
      (release) =>
        compareVersions(release.version, seen) > 0 &&
        compareVersions(release.version, current) <= 0,
    )
    .toSorted((a, b) => compareVersions(b.version, a.version));
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function markWhatsNewSeen() {
  try {
    storage()?.setItem(SEEN_KEY, APP_VERSION);
  } catch {
    // Storage can be refused; the notes then show again next launch, which is harmless.
  }
}

/** What to show on this launch, read once before the app writes its own first-run keys. */
function pendingOnLaunch(): WhatsNewRelease[] {
  const store = storage();
  if (!store || APP_VERSION === "0.0.0") return [];
  const seen = store.getItem(SEEN_KEY);
  if (seen === null && !USED_BEFORE_KEYS.some((key) => store.getItem(key) !== null)) {
    markWhatsNewSeen();
    return [];
  }
  return releasesBetween(seen ?? "0.0.0", APP_VERSION);
}

export type WhatsNewView =
  | { readonly kind: "closed" }
  | { readonly kind: "modal"; readonly releases: ReadonlyArray<WhatsNewRelease> }
  | {
      readonly kind: "tour";
      readonly releases: ReadonlyArray<WhatsNewRelease>;
      readonly step: number;
    };

const launch = pendingOnLaunch();
let view: WhatsNewView =
  launch.length > 0 ? { kind: "modal", releases: launch } : { kind: "closed" };
const listeners = new Set<() => void>();

export function setWhatsNewView(next: WhatsNewView) {
  if (next.kind !== "modal") markWhatsNewSeen();
  view = next;
  for (const listener of listeners) listener();
}

/** Opens the notes for the running version again, from Settings > About. */
export function openWhatsNew() {
  const releases = WHATS_NEW_RELEASES.filter(
    (release) => compareVersions(release.version, APP_VERSION) <= 0,
  ).slice(0, 1);
  setWhatsNewView({
    kind: "modal",
    releases: releases.length > 0 ? releases : WHATS_NEW_RELEASES.slice(0, 1),
  });
}

export function useWhatsNewView(): WhatsNewView {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => view,
  );
}
