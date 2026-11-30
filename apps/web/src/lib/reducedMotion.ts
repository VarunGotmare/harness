import { getVznPrefs, subscribeVznPrefs, useVznPrefs } from "../components/vzn/vznPrefs";
import { useMediaQuery } from "../hooks/useMediaQuery";

const OS_REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/** Either the OS setting or VZN's own Motion setting asks for less motion. */
export function prefersReducedMotion(): boolean {
  if (getVznPrefs().motion === "reduced") return true;
  return typeof window !== "undefined" && (window.matchMedia?.(OS_REDUCED_MOTION).matches ?? false);
}

export function useReducedMotion(): boolean {
  const os = useMediaQuery(OS_REDUCED_MOTION);
  return useVznPrefs().motion === "reduced" || os;
}

/** Calls `listener` when either setting may have changed. */
export function onReducedMotionChange(listener: () => void): () => void {
  const media = typeof window === "undefined" ? undefined : window.matchMedia?.(OS_REDUCED_MOTION);
  media?.addEventListener("change", listener);
  const unsubscribe = subscribeVznPrefs(listener);
  return () => {
    media?.removeEventListener("change", listener);
    unsubscribe();
  };
}
