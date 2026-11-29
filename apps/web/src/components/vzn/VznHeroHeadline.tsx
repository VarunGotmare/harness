import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import * as Option from "effect/Option";
import { type CSSProperties, useEffect, useState } from "react";

import { useVisibleThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";
import { AgentFace } from "./AgentFace";
import { heroLinesKey, heroWhen, refillHeroLines, takeHeroLines } from "./freshHeroLines";
import { heroLines, heroWords, nameRuns } from "./heroLines";
import { useVznAgents } from "./useAgentWorkspace";
import { useVznPrefs } from "./vznPrefs";

const STACK = 5;
const RECENT_CHATS = 4;

/**
 * The new chat headline: your crew on deck, and a line that names you and them. The line is picked
 * once when the page opens and stays put; clicking it shows the next one.
 */
export function VznHeroHeadline({ projectName }: { readonly projectName: string | null }) {
  const gt = useGT();
  const prefs = useVznPrefs();
  const { agents } = useVznAgents();
  const [seed] = useState(() => Math.floor(Math.random() * 1000));
  const [hour] = useState(() => new Date().getHours());
  const [step, setStep] = useState(0);

  const lead = agents.find((agent) => agent.lead) ?? agents[0];
  const crew = agents.filter((agent) => agent !== lead);
  const you = prefs.yourName.trim() || null;
  const fixed = heroLines(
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

  // Fresh lines from a small model lead the rotation; the fixed lines show until any arrive.
  const fresh = prefs.freshHeadlines;
  const prepared = Option.getOrNull(usePreparedConnection(usePrimaryEnvironmentId()));
  const shells = useVisibleThreadShells(fresh);
  const recent = shells
    .filter((shell) => shell.latestUserMessageAt !== null && shell.title.trim().length > 0)
    .toSorted((a, b) => (b.latestUserMessageAt ?? "").localeCompare(a.latestUserMessageAt ?? ""))
    .slice(0, RECENT_CHATS)
    .map((shell) => shell.title.slice(0, 200));
  const leadLabel = lead?.label ?? null;
  const key = heroLinesKey(you, leadLabel, projectName);
  // One fresh line per opened page, from a queue filled in the background, so it never waits on
  // the model; until a batch exists the fixed lines show.
  const [taken] = useState(() => ({ key, lines: fresh ? takeHeroLines(key, 1) : [] }));
  const generated = fresh && taken.key === key ? taken.lines : [];
  // Joined so the effect below sees a stable value; it fetches only when the queue runs low.
  const crewList = crew
    .slice(0, 12)
    .map((agent) => agent.label.slice(0, 80))
    .join("\n");
  const recentList = recent.join("\n");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the model call and its cache live outside React; it only refills the queue for the next new chat
  useEffect(() => {
    if (!fresh || !prepared) return;
    refillHeroLines(key, prepared, {
      ...(you ? { you: you.slice(0, 80) } : {}),
      ...(leadLabel ? { lead: leadLabel.slice(0, 80) } : {}),
      ...(projectName ? { project: projectName.slice(0, 200) } : {}),
      crew: crewList ? crewList.split("\n") : [],
      recent: recentList ? recentList.split("\n") : [],
      when: heroWhen(new Date()),
      avoid: [],
    });
  }, [fresh, prepared, key, you, leadLabel, projectName, crewList, recentList]);

  const lines = [...generated, ...fixed];
  const line =
    (generated.length > 0
      ? lines[step % lines.length]
      : fixed[(seed + step) % Math.max(1, fixed.length)]) ?? gt("What should we work on?");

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
