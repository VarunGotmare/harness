import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { type CSSProperties, useEffect, useState } from "react";

import { AgentFace } from "./AgentFace";
import { heroLines, heroWords, nameRuns } from "./heroLines";
import { useVznAgents } from "./useAgentWorkspace";
import { useVznPrefs } from "./vznPrefs";

const ROTATE_MS = 7000;
const STACK = 5;

/**
 * The new chat headline: your crew on deck, and a line that names you and them, changing every
 * few seconds while the composer is empty. Clicking the line shows the next one.
 */
export function VznHeroHeadline({
  projectName,
  paused,
}: {
  readonly projectName: string | null;
  readonly paused: boolean;
}) {
  const gt = useGT();
  const prefs = useVznPrefs();
  const { agents } = useVznAgents();
  const [seed] = useState(() => Math.floor(Math.random() * 1000));
  const [hour] = useState(() => new Date().getHours());
  const [step, setStep] = useState(0);

  const lead = agents.find((agent) => agent.lead) ?? agents[0];
  const crew = agents.filter((agent) => agent !== lead);
  const you = prefs.yourName.trim() || null;
  const lines = heroLines(
    {
      you,
      lead: lead?.label ?? null,
      crew: crew.map((agent) => agent.label),
      project: projectName,
      hour,
    },
    gt,
    seed,
  );
  const line = lines[(seed + step) % Math.max(1, lines.length)] ?? gt("What should we work on?");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer is the external clock that turns the headline; it stops while the user types or the window is hidden
  useEffect(() => {
    if (paused || lines.length < 2) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setStep((value) => value + 1);
    }, ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [paused, lines.length]);

  const colorOf = new Map<string, string>(agents.map((agent) => [agent.label, agent.hex]));
  const runs = nameRuns(line, [
    ...(you ? [you] : []),
    ...colorOf.keys(),
    ...(projectName ? [projectName] : []),
  ]);
  const onDeck = agents.slice(0, STACK);

  return (
    <div className="flex w-full flex-col items-center gap-3.5">
      {lead ? (
        <Link
          to="/agents"
          className="pointer-events-auto group/crew inline-flex items-center gap-2 rounded-full border border-border/70 bg-card/50 py-1 pr-3 pl-1.5 text-muted-foreground text-xs transition-colors hover:border-foreground/20 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [@media(max-height:28rem)]:hidden"
        >
          <span className="flex items-center">
            {onDeck.map((agent, index) => (
              <span
                key={agent.name}
                className="vzn-hero-face -ml-1.5 first:ml-0 rounded-full bg-background p-0.5"
                style={{ zIndex: STACK - index, "--vzn-i": index } as CSSProperties}
              >
                <AgentFace agent={agent} animated={index === 0} size={18} />
              </span>
            ))}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="vzn-hero-live size-1.5 rounded-full" />
            {crew.length > 0
              ? gt("{lead} + {count} on deck", { lead: lead.label, count: String(crew.length) })
              : gt("{lead} on deck", { lead: lead.label })}
          </span>
        </Link>
      ) : null}
      <h1 className="w-full text-balance text-center font-normal text-2xl text-foreground tracking-tight sm:text-4xl sm:leading-tight">
        <button
          type="button"
          key={line}
          aria-live="polite"
          aria-label={line}
          onClick={() => setStep((value) => value + 1)}
          className="pointer-events-auto cursor-default rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {heroWords(runs).map((word) => (
            <span
              key={word.id}
              aria-hidden
              className={word.name ? "vzn-hero-word vzn-hero-name font-medium" : "vzn-hero-word"}
              data-kind={
                !word.name
                  ? undefined
                  : colorOf.has(word.text)
                    ? "agent"
                    : word.text === you
                      ? "you"
                      : "project"
              }
              style={
                {
                  "--vzn-name": colorOf.get(word.text),
                  animationDelay: `${word.index * 40}ms`,
                } as CSSProperties
              }
            >
              {word.text}
            </span>
          ))}
        </button>
      </h1>
    </div>
  );
}
