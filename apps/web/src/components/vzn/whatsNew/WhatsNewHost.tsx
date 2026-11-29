import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { MegaphoneIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { APP_VERSION } from "../../../branding";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import type { WhatsNewRelease, WhatsNewStep } from "./releases";
import { setWhatsNewView, useWhatsNewView } from "./whatsNewStore";

/** The "What's new" notes after an update, and the spotlight tour through them. */
export function WhatsNewHost() {
  const view = useWhatsNewView();
  if (view.kind === "closed") return null;
  if (view.kind === "modal") return <WhatsNewModal releases={view.releases} />;
  return <WhatsNewTour releases={view.releases} step={view.step} />;
}

function stepsOf(releases: ReadonlyArray<WhatsNewRelease>): WhatsNewStep[] {
  return releases.flatMap((release) => release.steps);
}

/** Moves the tour to a step, opening the Settings page it lives on or closing Settings for the sidebar. */
function useGoToStep(releases: ReadonlyArray<WhatsNewRelease>) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  return (next: number) => {
    const target = stepsOf(releases)[next];
    if (!target) {
      setWhatsNewView({ kind: "closed" });
      return;
    }
    if (target.settingsPage && pathname !== target.settingsPage) {
      void navigate({ to: target.settingsPage });
    } else if (!target.settingsPage && pathname.startsWith("/settings")) {
      void navigate({ to: "/" });
    }
    setWhatsNewView({ kind: "tour", releases, step: next });
  };
}

function WhatsNewModal({ releases }: { releases: ReadonlyArray<WhatsNewRelease> }) {
  const gt = useGT();
  const m = useMessages();
  const steps = stepsOf(releases);
  const go = useGoToStep(releases);
  const close = () => setWhatsNewView({ kind: "closed" });
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary/12 text-primary">
            <MegaphoneIcon className="size-4.5" />
          </div>
          <DialogTitle>{gt("What's new in VZN {version}", { version: APP_VERSION })}</DialogTitle>
          <DialogDescription>
            <T>You're up to date. Here's what this update brings.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-1">
            {steps.map((step) => (
              <div key={step.id} className="flex gap-3 rounded-lg px-1 py-2">
                <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border bg-muted/60 text-muted-foreground">
                  <step.icon className="size-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="font-medium text-sm">{m(step.title)}</div>
                  <p className="text-muted-foreground text-xs leading-relaxed">{m(step.body)}</p>
                </div>
              </div>
            ))}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            <T>Later</T>
          </Button>
          <Button onClick={() => go(0)}>
            <T>Take the tour</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

type Rect = { top: number; left: number; width: number; height: number };

const CARD_WIDTH = 320;
const GAP = 14;
const PAD = 6;

/**
 * Finds the step's element once the page it lives on has rendered, and keeps its box current.
 * `host` is the open Settings modal, since a modal dialog makes everything outside it inert.
 */
function useTarget(selector: string | undefined): { rect: Rect | null; host: Element | null } {
  const [found, setFound] = useState<{
    selector: string;
    rect: Rect | null;
    host: Element | null;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures a DOM element owned by other components, which may mount after a route change
  useEffect(() => {
    if (!selector) return;
    let element = null as Element | null;
    const measure = () => {
      element = document.querySelector(selector);
      const box = element?.getBoundingClientRect();
      setFound({
        selector,
        host: document.querySelector("[data-app-modal]"),
        rect:
          box && box.width > 0 && box.height > 0
            ? { top: box.top, left: box.left, width: box.width, height: box.height }
            : null,
      });
      return element !== null;
    };
    const reveal = () => {
      if (measure()) element?.scrollIntoView({ block: "nearest" });
    };
    const frame = requestAnimationFrame(reveal);
    const observer = new MutationObserver(() => {
      if (!element?.isConnected) reveal();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", measure);
    // Scrolling the settings page moves the target without any mutation.
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [selector]);
  return found && found.selector === selector ? found : { rect: null, host: null };
}

function cardPosition(rect: Rect | null): React.CSSProperties {
  if (!rect) return { top: "50%", left: "50%", transform: "translate(-50%, -50%)" };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampTop = (top: number) => Math.min(Math.max(top, 12), vh - 220);
  if (rect.left + rect.width + GAP + CARD_WIDTH + 12 <= vw) {
    return { top: clampTop(rect.top - PAD), left: rect.left + rect.width + PAD + GAP };
  }
  if (rect.left - GAP - CARD_WIDTH >= 12) {
    return { top: clampTop(rect.top - PAD), left: rect.left - PAD - GAP - CARD_WIDTH };
  }
  return {
    top: clampTop(rect.top + rect.height + PAD + GAP),
    left: Math.min(Math.max(rect.left, 12), vw - CARD_WIDTH - 12),
  };
}

function WhatsNewTour({
  releases,
  step: index,
}: {
  releases: ReadonlyArray<WhatsNewRelease>;
  step: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const steps = stepsOf(releases);
  const step = steps[index];
  const { rect, host } = useTarget(step?.target);

  const go = useGoToStep(releases);
  const end = () => setWhatsNewView({ kind: "closed" });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keyboard shortcuts for the tour overlay
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setWhatsNewView({ kind: "closed" });
      else if (event.key === "ArrowRight") go(index + 1);
      else if (event.key === "ArrowLeft" && index > 0) go(index - 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  if (!step) return null;
  const last = index === steps.length - 1;
  const overlay = (
    <div
      className="fixed inset-0 z-[70]"
      role="dialog"
      aria-modal="true"
      aria-label={m(step.title)}
    >
      {rect ? (
        <div
          aria-hidden
          className="pointer-events-none absolute rounded-xl ring-2 ring-primary transition-all duration-300 ease-out"
          style={{
            top: rect.top - PAD,
            left: rect.left - PAD,
            width: rect.width + PAD * 2,
            height: rect.height + PAD * 2,
            boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.6), 0 0 24px 2px var(--color-primary)",
          }}
        />
      ) : (
        <div aria-hidden className="absolute inset-0 bg-black/60" />
      )}
      <div
        className="absolute rounded-2xl border bg-popover p-4 text-popover-foreground shadow-2xl transition-all duration-300 ease-out"
        style={{ width: CARD_WIDTH, ...cardPosition(rect) }}
      >
        <div className="mb-2 flex items-center gap-2">
          <div className="flex size-7 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <step.icon className="size-3.5" />
          </div>
          <div className="flex-1 font-semibold text-sm">{m(step.title)}</div>
          <div className="text-muted-foreground text-xs tabular-nums">
            {index + 1}/{steps.length}
          </div>
        </div>
        <p className="text-muted-foreground text-xs leading-relaxed">{m(step.body)}</p>
        <div className="mt-3 flex items-center gap-1">
          <div className="flex flex-1 gap-1">
            {steps.map((dot, dotIndex) => (
              <span
                key={dot.id}
                className={
                  dotIndex === index
                    ? "h-1.5 w-4 rounded-full bg-primary"
                    : "size-1.5 rounded-full bg-muted-foreground/30"
                }
              />
            ))}
          </div>
          {last ? null : (
            <Button size="xs" variant="ghost" onClick={end}>
              {gt("Skip")}
            </Button>
          )}
          {index > 0 ? (
            <Button size="xs" variant="outline" onClick={() => go(index - 1)}>
              <T>Back</T>
            </Button>
          ) : null}
          <Button size="xs" onClick={() => go(index + 1)}>
            {last ? gt("Done") : gt("Next")}
          </Button>
        </div>
      </div>
    </div>
  );
  return host ? createPortal(overlay, host) : overlay;
}
