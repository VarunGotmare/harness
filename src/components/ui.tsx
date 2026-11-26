// Small shared UI pieces: popover, switch, animated number, page wrapper.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, animate, useReducedMotion } from "motion/react";

export const spring = { type: "spring", stiffness: 520, damping: 38, mass: 0.7 } as const;
export const soft = { type: "spring", stiffness: 260, damping: 30 } as const;

/** A button that opens an animated floating panel. Closes on outside click or Escape. */
export function Popover({
  trigger,
  children,
  place = "up",
  align = "left",
  width = 300,
  open: ctlOpen,
  onOpenChange,
  className,
}: {
  trigger: (open: boolean, toggle: () => void) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  place?: "up" | "down";
  align?: "left" | "right";
  width?: number;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  className?: string;
}) {
  const [own, setOwn] = useState(false);
  const open = ctlOpen ?? own;
  const set = (o: boolean) => (onOpenChange ? onOpenChange(o) : setOwn(o));
  const ref = useRef<HTMLDivElement>(null);
  // Flip to whichever side has room and cap the height so menus never get cut off.
  const [fit, setFit] = useState<{ side: "up" | "down"; max: number }>({ side: place, max: 600 });
  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const box = ref.current.closest(".view")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    const up = r.top - box.top - 12, down = box.bottom - r.bottom - 12;
    const side = place === "up" ? (up >= 420 || up >= down ? "up" : "down") : down >= 420 || down >= up ? "down" : "up";
    setFit({ side, max: Math.max(160, side === "up" ? up : down) });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && set(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && set(false);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  const side = fit.side;
  const y = side === "up" ? 8 : -8;
  return (
    <div className="pop-wrap" ref={ref}>
      {trigger(open, () => set(!open))}
      <AnimatePresence>
        {open && (
          <motion.div
            className={`pop ${className ?? ""}`}
            style={{ width, maxHeight: fit.max, overflowY: "auto", [side === "up" ? "bottom" : "top"]: "calc(100% + 8px)", [align]: 0, transformOrigin: `${align} ${side === "up" ? "bottom" : "top"}` }}
            initial={{ opacity: 0, y, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: y / 2, scale: 0.98, transition: { duration: 0.12 } }}
            transition={spring}
          >
            {typeof children === "function" ? children(() => set(false)) : children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Switch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className={`switch ${on ? "on" : ""}`} onClick={() => onChange(!on)} aria-pressed={on}>
      <motion.i layout transition={spring} />
    </button>
  );
}

/** Counts up to a number when it changes. */
export function Num({ value, format = (n) => String(Math.round(n)) }: { value: number; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(0);
  const reduce = useReducedMotion();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduce) {
      el.textContent = format(value);
      return;
    }
    const c = animate(prev.current, value, {
      duration: 0.9,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => (el.textContent = format(v)),
    });
    prev.current = value;
    return () => c.stop();
  }, [value]);
  return <span ref={ref}>{format(0)}</span>;
}

/** Page entrance: content rises in, children stagger. */
export const pageV = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.32, ease: [0.16, 1, 0.3, 1], staggerChildren: 0.045 } },
  exit: { opacity: 0, y: -6, transition: { duration: 0.12 } },
} as const;
export const itemV = {
  hidden: { opacity: 0, y: 12, scale: 0.99 },
  show: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.38, ease: [0.16, 1, 0.3, 1] } },
} as const;

export function Shimmer({ children }: { children: ReactNode }) {
  return <span className="shimmer">{children}</span>;
}
