import { useEffect, useRef, type TouchEvent } from "react";

type Side = "left" | "right";

const EDGE_PX = 24;
const LOCK_PX = 10;
const OPEN_PX = 48;
const DISMISS_FRACTION = 0.3;
const FLICK_PX_PER_MS = 0.45;

/** Text selection and sideways scrollers (code, tables, tab strips) keep their own horizontal drags. */
function scrollsSideways(target: EventTarget | null, boundary: Element): boolean {
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth + 1) {
      const overflowX = getComputedStyle(node).overflowX;
      if (overflowX === "auto" || overflowX === "scroll") return true;
    }
    if (node === boundary) break;
  }
  return false;
}

interface Drag {
  readonly element: HTMLElement;
  readonly startX: number;
  readonly startY: number;
  readonly startTime: number;
  offset: number;
  locked: boolean | null;
}

/**
 * Lets a side sheet follow the finger and close on a swipe toward its edge. Moves the popup with
 * the `translate` property directly, so a drag never re-renders React.
 */
export function useSwipeToDismiss(side: Side, onDismiss: () => void) {
  const drag = useRef<Drag | null>(null);

  const reset = (element: HTMLElement) => {
    element.style.transition = "";
    element.style.translate = "";
  };

  return {
    onTouchStart: (event: TouchEvent<HTMLElement>) => {
      const touch = event.touches[0];
      drag.current =
        event.touches.length === 1 && touch
          ? {
              element: event.currentTarget,
              startX: touch.clientX,
              startY: touch.clientY,
              startTime: event.timeStamp,
              offset: 0,
              locked: null,
            }
          : null;
    },
    onTouchMove: (event: TouchEvent<HTMLElement>) => {
      const current = drag.current;
      const touch = event.touches[0];
      if (!current || !touch) return;
      const dx = touch.clientX - current.startX;
      const dy = touch.clientY - current.startY;
      if (current.locked === null) {
        if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return;
        const towardEdge = side === "left" ? dx < 0 : dx > 0;
        current.locked =
          towardEdge &&
          Math.abs(dx) > Math.abs(dy) * 1.3 &&
          !scrollsSideways(event.target, current.element);
        if (!current.locked) {
          drag.current = null;
          return;
        }
        current.element.style.transition = "none";
      }
      current.offset = side === "left" ? Math.min(0, dx) : Math.max(0, dx);
      current.element.style.translate = `${current.offset}px 0`;
    },
    onTouchEnd: (event: TouchEvent<HTMLElement>) => {
      const current = drag.current;
      drag.current = null;
      if (!current?.locked) return;
      const { element, offset } = current;
      const width = element.offsetWidth;
      const speed = Math.abs(offset) / Math.max(1, event.timeStamp - current.startTime);
      element.style.transition = "";
      if (Math.abs(offset) < width * DISMISS_FRACTION && speed < FLICK_PX_PER_MS) {
        element.style.translate = "";
        return;
      }
      // Finish the slide from where the finger let go, then hand the popup back to its classes.
      element.style.translate = `${side === "left" ? -width : width}px 0`;
      onDismiss();
      window.setTimeout(() => reset(element), 400);
    },
    onTouchCancel: () => {
      const current = drag.current;
      drag.current = null;
      if (current?.locked) reset(current.element);
    },
  };
}

/** Opens a side sheet when a swipe starts at that edge of the screen. */
export function useEdgeSwipeToOpen(side: Side, enabled: boolean, onOpen: () => void) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- edge swipes are document touch events, outside React
  useEffect(() => {
    if (!enabled) return;
    let start: { x: number; y: number } | null = null;
    const onTouchStart = (event: globalThis.TouchEvent) => {
      const touch = event.touches[0];
      const atEdge =
        touch !== undefined &&
        event.touches.length === 1 &&
        (side === "left" ? touch.clientX <= EDGE_PX : touch.clientX >= innerWidth - EDGE_PX);
      start = atEdge ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const onTouchMove = (event: globalThis.TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const dx = (touch.clientX - start.x) * (side === "left" ? 1 : -1);
      const dy = Math.abs(touch.clientY - start.y);
      if (dy > OPEN_PX || dx < -LOCK_PX) {
        start = null;
      } else if (dx >= OPEN_PX && dx > dy * 1.3) {
        start = null;
        onOpen();
      }
    };
    const clear = () => {
      start = null;
    };
    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchmove", onTouchMove, { passive: true });
    document.addEventListener("touchend", clear, { passive: true });
    document.addEventListener("touchcancel", clear, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", clear);
      document.removeEventListener("touchcancel", clear);
    };
  }, [enabled, side, onOpen]);
}
