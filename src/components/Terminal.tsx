// Terminal tabs: real login shells in PTYs, rendered with xterm.js.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, on, fmt } from "../api";
import { Icon } from "./Icon";
import { spring } from "./ui";

interface Tab { key: string; cwd: string; title: string; ptyId?: string; exited?: boolean }

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function TermPane({ tab, active, onPty, onTitle }: { tab: Tab; active: boolean; onPty: (id: string) => void; onTitle: (t: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const pty = useRef<string | null>(null);

  useEffect(() => {
    const t = new XTerm({
      fontFamily: '"JetBrains Mono", ui-monospace, Menlo, monospace',
      fontSize: 12.5,
      lineHeight: 1.25,
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 8000,
      theme: {
        background: cssVar("--bg") || "#0b0b0c",
        foreground: cssVar("--text") || "#ededed",
        cursor: cssVar("--accent") || "#6aa6ff",
        selectionBackground: "rgba(106,166,255,0.3)",
        black: "#1c1c1e", red: "#f2667f", green: "#3ecf8e", yellow: "#f0a33a", blue: "#6aa6ff", magenta: "#a78bfa", cyan: "#2fd3b4", white: "#ededed",
        brightBlack: "#6e6e73", brightRed: "#ff8aa0", brightGreen: "#6be3ad", brightYellow: "#ffc06b", brightBlue: "#94c0ff", brightMagenta: "#c4b1ff", brightCyan: "#6ee8d0", brightWhite: "#ffffff",
      },
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current!);
    term.current = t;
    fit.current = f;
    requestAnimationFrame(() => {
      try { f.fit(); } catch {}
      api.ptyOpen(tab.cwd, t.cols, t.rows).then((id) => {
        pty.current = id;
        onPty(id);
      }).catch((e) => t.write(`\r\n\x1b[31m${e}\x1b[0m\r\n`));
    });
    const d1 = t.onData((d) => pty.current && api.ptyWrite(pty.current, d));
    const d2 = t.onResize(({ cols, rows }) => pty.current && api.ptyResize(pty.current, cols, rows));
    const d3 = t.onTitleChange((s) => s && onTitle(s));
    const sub = on.pty((p) => {
      if (p.id !== pty.current) return;
      if (p.data) t.write(p.data);
      if (p.exit) t.write("\r\n\x1b[90m[process exited]\x1b[0m\r\n");
    });
    const ro = new ResizeObserver(() => { try { f.fit(); } catch {} });
    ro.observe(host.current!);
    return () => {
      d1.dispose(); d2.dispose(); d3.dispose();
      ro.disconnect();
      sub.then((u) => u());
      if (pty.current) api.ptyClose(pty.current);
      t.dispose();
    };
  }, []);

  useEffect(() => {
    if (active) requestAnimationFrame(() => { try { fit.current?.fit(); } catch {} term.current?.focus(); });
  }, [active]);

  return <div ref={host} className="term-host" style={{ display: active ? "block" : "none", height: "100%" }} />;
}

export function Terminal({ cwd, seed, visible }: { cwd: string; seed: { cwd: string; n: number } | null; visible: boolean }) {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string>("");

  const add = (dir: string) => {
    const key = `t${Date.now()}`;
    setTabs((t) => [...t, { key, cwd: dir, title: fmt.base(dir) || "~" }]);
    setActive(key);
  };
  useEffect(() => {
    if (!tabs.length && cwd) add(cwd);
  }, [cwd]);
  useEffect(() => {
    if (seed) add(seed.cwd);
  }, [seed?.n]);

  const close = (key: string) => {
    setTabs((t) => {
      const next = t.filter((x) => x.key !== key);
      if (active === key) setActive(next[next.length - 1]?.key ?? "");
      return next;
    });
  };

  return (
    <div className="ws">
      <div className="ws-bar">
        <div className="tabs">
          <AnimatePresence initial={false}>
            {tabs.map((t) => (
              <motion.div
                key={t.key}
                layout
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9, width: 0 }}
                transition={spring}
                className={`tab ${t.key === active ? "on" : ""}`}
                onClick={() => setActive(t.key)}
                title={t.cwd}
              >
                <Icon name="term" size={13} />
                <span>{t.title}</span>
                <span className="x" onClick={(e) => { e.stopPropagation(); close(t.key); }}><Icon name="x" size={12} /></span>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        <button className="icon-btn" title="New terminal here" onClick={() => add(cwd)}><Icon name="plus" size={15} /></button>
        <span className="mute" style={{ marginLeft: "auto", fontSize: 12 }}>{fmt.short(tabs.find((t) => t.key === active)?.cwd ?? cwd)} · ⌘J</span>
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        {tabs.map((t) => (
          <TermPane
            key={t.key}
            tab={t}
            active={visible && t.key === active}
            onPty={(id) => setTabs((all) => all.map((x) => (x.key === t.key ? { ...x, ptyId: id } : x)))}
            onTitle={(title) => setTabs((all) => all.map((x) => (x.key === t.key ? { ...x, title: title.slice(0, 32) } : x)))}
          />
        ))}
        {!tabs.length && (
          <div className="empty">
            <h3>No terminals open</h3>
            <button className="btn" onClick={() => add(cwd)}><Icon name="plus" /> Open one in {fmt.base(cwd)}</button>
          </div>
        )}
      </div>
    </div>
  );
}
