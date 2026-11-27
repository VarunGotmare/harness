// The prompt box used on the home page and for follow-ups: auto-growing text,
// a few chips on the left, model/effort picker, dictation and a round send button.
// Type "/" for commands and skills (yours, plugins', built-ins) or "@" for your agents.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Icon } from "./Icon";
import { useDictation } from "../dictation";
import { spring } from "./ui";
import { api, type Agent, type SlashCmd } from "../api";

type Item = { key: string; label: string; note: string; tag: string; insert: string; color?: string };

// Lists are cached per folder so the menu opens instantly.
const cmdCache = new Map<string, Promise<SlashCmd[]>>();
const agentCache = new Map<string, Promise<Agent[]>>();
export function refreshAgents() { agentCache.clear(); }
function commands(cwd: string) {
  if (!cmdCache.has(cwd)) cmdCache.set(cwd, api.listCommands(cwd || null).catch(() => []));
  return cmdCache.get(cwd)!;
}
export function agentsFor(cwd: string) {
  if (!agentCache.has(cwd)) agentCache.set(cwd, api.listAgents(cwd || null).catch(() => []));
  return agentCache.get(cwd)!;
}

/** "@name rest" at the start → run as that agent. "@name" elsewhere → ask Claude to use it. */
export function splitAgent(text: string, agents: string[]): { agent: string | null; prompt: string } {
  const m = /^\s*@([a-z0-9-]+)\b\s*/.exec(text);
  if (m && agents.includes(m[1])) return { agent: m[1], prompt: text.slice(m[0].length) || `Hi, ${m[1]}.` };
  return { agent: null, prompt: mentionsToText(text, agents) };
}
export function mentionsToText(text: string, agents: string[]) {
  const used = [...text.matchAll(/(^|\s)@([a-z0-9-]+)\b/g)].map((m) => m[2]).filter((n) => agents.includes(n));
  if (!used.length) return text;
  const names = [...new Set(used)];
  return `${text}\n\n(Use the ${names.map((n) => `"${n}"`).join(", ")} subagent${names.length > 1 ? "s" : ""} for this.)`;
}

const KIND: Record<string, string> = { "built-in": "Built-in", builtin: "Built-in", skill: "Skill", yours: "Yours", project: "Project", plugin: "Plugin" };

export function Composer({
  value,
  onChange,
  onSubmit,
  placeholder,
  disabled,
  busy,
  left,
  right,
  autoFocus,
  big,
  cwd,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder: string;
  disabled?: boolean;
  busy?: boolean;
  left?: ReactNode;
  right?: ReactNode;
  autoFocus?: boolean;
  big?: boolean;
  /** Folder of the run: decides which project commands and agents show up. */
  cwd?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const dict = useDictation(ref, value, onChange);
  const [cmds, setCmds] = useState<SlashCmd[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [caret, setCaret] = useState(0);
  const [sel, setSel] = useState(0);
  const [closed, setClosed] = useState<string | null>(null);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  // Grow with the text.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, big ? 360 : 220)}px`;
  }, [value, big]);

  // The word being typed at the caret, if it starts with / or @.
  const token = useMemo(() => {
    const before = value.slice(0, caret);
    const m = /(^|\s)([/@])([\w:.-]*)$/.exec(before);
    if (!m) return null;
    if (m[2] === "/" && before.slice(0, m.index + m[1].length).trim() !== "") return null; // "/" only as the first word
    return { ch: m[2] as "/" | "@", q: m[3].toLowerCase(), start: m.index + m[1].length };
  }, [value, caret]);
  const tokenKey = token ? `${token.start}${token.ch}` : null;

  useEffect(() => {
    if (!token) return;
    const c = cwd ?? "";
    if (token.ch === "/") commands(c).then(setCmds);
    else agentsFor(c).then(setAgents);
  }, [token?.ch, cwd]);

  const items: Item[] = useMemo(() => {
    if (!token) return [];
    const q = token.q;
    const score = (name: string, desc: string) => {
      const n = name.toLowerCase();
      if (!q) return 1;
      if (n.startsWith(q)) return 3;
      if (n.split(/[:-]/).some((p) => p.startsWith(q))) return 2;
      if (n.includes(q) || desc.toLowerCase().includes(q)) return 1;
      return 0;
    };
    if (token.ch === "/")
      return cmds
        .map((c) => ({ c, s: score(c.name, c.description) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || a.c.name.localeCompare(b.c.name))
        .slice(0, 40)
        .map(({ c }) => ({ key: c.name, label: `/${c.name}`, note: c.description, tag: KIND[c.kind] ?? c.kind, insert: `/${c.name} ` }));
    return agents
      .map((a) => ({ a, s: score(a.name, a.description) }))
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s || x.a.name.localeCompare(y.a.name))
      .map(({ a }) => ({ key: a.name, label: `@${a.name}`, note: a.description, tag: a.scope === "project" ? "Project agent" : "Agent", insert: `@${a.name} `, color: a.color }));
  }, [token, cmds, agents]);

  const open = !!token && closed !== tokenKey && items.length > 0 && !disabled;
  useEffect(() => setSel(0), [token?.q, token?.ch]);
  useEffect(() => {
    document.querySelector(".slash-menu .slash-item.on")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const pick = (it: Item) => {
    if (!token) return;
    const next = value.slice(0, token.start) + it.insert + value.slice(caret);
    onChange(next);
    const pos = token.start + it.insert.length;
    requestAnimationFrame(() => {
      const el = ref.current;
      if (el) { el.focus(); el.setSelectionRange(pos, pos); setCaret(pos); }
    });
  };

  const can = !!value.trim() && !disabled && !busy;
  return (
    <motion.div className={`composer2 ${big ? "big" : ""} ${dict.listening ? "listening" : ""}`} layout transition={spring}>
      <AnimatePresence>
        {open && (
          <motion.div
            className="slash-menu"
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: 0.14 }}
          >
            <div className="slash-h">{token!.ch === "/" ? "Commands and skills" : "Your agents"}<span>↑↓ to move · ↵ or Tab to pick · Esc to close</span></div>
            <div className="slash-list">
              {items.map((it, i) => (
                <button
                  key={it.key}
                  className={`slash-item ${i === sel ? "on" : ""}`}
                  onMouseEnter={() => setSel(i)}
                  onMouseDown={(e) => { e.preventDefault(); pick(it); }}
                >
                  {it.color !== undefined && <span className="agent-dot" style={{ background: agentColor(it.color) }} />}
                  <span className="slash-name">{it.label}</span>
                  <span className="slash-note">{it.note}</span>
                  <span className="slash-tag">{it.tag}</span>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <textarea
        ref={ref}
        rows={big ? 3 : 1}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => { onChange(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); setClosed(null); }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onKeyDown={(e) => {
          if (open) {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => (s + 1) % items.length); return; }
            if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => (s - 1 + items.length) % items.length); return; }
            if (e.key === "Tab" || (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.shiftKey)) { e.preventDefault(); pick(items[sel]); return; }
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setClosed(tokenKey); return; }
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            if (can) onSubmit();
          }
        }}
      />
      <div className="composer2-bar">
        <div className="composer2-left">{left}</div>
        <div className="composer2-right">
          {right}
          <button
            className={`icon-btn mic ${dict.listening ? "on" : ""}`}
            onClick={dict.toggle}
            disabled={disabled}
            title={dict.state === "listening" ? "Stop dictation" : "Dictate (or press Fn twice on a Mac)"}
          >
            <AnimatePresence mode="wait" initial={false}>
              {dict.listening ? (
                <motion.span key="wave" className="wave" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}>
                  <i /><i /><i /><i />
                </motion.span>
              ) : (
                <motion.span key="mic" style={{ display: "flex" }} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}>
                  <Icon name="mic" size={16} />
                </motion.span>
              )}
            </AnimatePresence>
          </button>
          <motion.button
            className="send-btn"
            disabled={!can}
            onClick={onSubmit}
            whileTap={{ scale: 0.88 }}
            animate={{ scale: can ? 1 : 0.94, opacity: can ? 1 : 0.35 }}
            transition={spring}
            title="Send  ⌘↵"
          >
            {busy ? <span className="spin" /> : <Icon name="up" size={16} />}
          </motion.button>
        </div>
      </div>
      {dict.error && <div className="composer2-err">{dict.error}</div>}
    </motion.div>
  );
}

const COLORS: Record<string, string> = {
  red: "#ff5f57", orange: "#ff9f0a", yellow: "#ffd60a", green: "#30d158", blue: "#0a84ff", purple: "#bf5af2", pink: "#ff375f", cyan: "#64d2ff",
};
export const agentColor = (c?: string) => COLORS[c ?? ""] ?? "var(--mute)";
