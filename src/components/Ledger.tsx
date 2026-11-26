// Mistake ledger: every failed tool call, permission denial and failed turn,
// grouped into repeat patterns. Patterns can be saved to the Second Brain or
// handed to an agent that turns them into checks (lint rules, tests, hooks).
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api, fmt, type Mistake, type Project, type Session } from "../api";
import { Icon } from "./Icon";
import { Num, itemV, pageV } from "./ui";

interface Group { key: string; tool: string; sig: string; kind: Mistake["kind"]; items: Mistake[]; last: number; runs: number; projects: Set<string> }

function signature(m: Mistake) {
  const lines = (m.error || "").split("\n").filter((l) => l.trim() && !/^Exit code \d+$/.test(l.trim()));
  const first = lines[0] ?? (m.error || "").trim();
  return first
    .replace(/<\/?[a-z_]+>/gi, "")
    .replace(/(\/[\w.\-@]+)+/g, "<path>")
    .replace(/\b\d+\b/g, "N")
    .replace(/'[^']{1,80}'|"[^"]{1,80}"|`[^`]{1,80}`/g, "…")
    .trim()
    .slice(0, 140);
}

export function Ledger({ sessions, projects, onOpen, onStarted }: { sessions: Session[]; projects: Project[]; onOpen: (id: string) => void; onStarted: (id: string) => void }) {
  const [items, setItems] = useState<Mistake[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [range, setRange] = useState<7 | 30 | 365>(30);
  const [project, setProject] = useState<string>("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api.ledger().then(setItems).catch((e) => setMsg(String(e)));
    api.uiGet("ledger_dismissed").then((r) => r && setDismissed(JSON.parse(r))).catch(() => {});
  }, [sessions.length]);

  const groups = useMemo(() => {
    const since = Date.now() - range * 864e5;
    const m = new Map<string, Group>();
    for (const it of items) {
      if (it.ts < since) continue;
      if (project && it.project_id !== project) continue;
      const sig = signature(it);
      const key = `${it.kind}|${it.tool ?? ""}|${sig}`;
      if (dismissed.includes(key)) continue;
      const g = m.get(key) ?? { key, tool: it.tool ?? (it.kind === "turn_failed" ? "Turn" : "?"), sig, kind: it.kind, items: [], last: 0, runs: 0, projects: new Set() };
      g.items.push(it);
      g.last = Math.max(g.last, it.ts);
      if (it.project_id) g.projects.add(it.project_id);
      m.set(key, g);
    }
    for (const g of m.values()) g.runs = new Set(g.items.map((i) => i.session_id)).size;
    return [...m.values()].sort((a, b) => b.items.length - a.items.length || b.last - a.last);
  }, [items, dismissed, range, project]);

  const total = groups.reduce((a, g) => a + g.items.length, 0);
  const repeats = groups.filter((g) => g.runs > 1);
  const byTool = useMemo(() => {
    const c = new Map<string, number>();
    for (const g of groups) c.set(g.tool, (c.get(g.tool) ?? 0) + g.items.length);
    return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [groups]);
  const toolMax = Math.max(1, ...byTool.map(([, v]) => v));

  const dismiss = (key: string) => {
    const next = [...dismissed, key];
    setDismissed(next);
    api.uiSet("ledger_dismissed", JSON.stringify(next)).catch(() => {});
  };

  const describe = (g: Group) =>
    `- ${g.tool}: "${g.sig}" (${g.items.length}× across ${g.runs} runs, last ${new Date(g.last).toLocaleDateString()})${g.items[0]?.input ? `\n  example input: ${JSON.stringify(g.items[0].input).slice(0, 240)}` : ""}`;

  const toBrain = async (gs: Group[]) => {
    setMsg("");
    try {
      const text = `Coding agent mistake pattern${gs.length > 1 ? "s" : ""} from VZN's mistake ledger (save as one note, kind: advice, topic: ai):\n${gs.map(describe).join("\n")}`;
      const id = await api.brainAction("capture", text);
      onStarted(id);
    } catch (e) {
      setMsg(String(e));
    }
  };

  const toChecks = async () => {
    setMsg("");
    const p = projects.find((x) => x.id === project);
    const cwd = p?.cwd ?? sessions.find((s) => repeats[0]?.items.some((i) => i.session_id === s.id))?.cwd ?? sessions[0]?.cwd;
    if (!cwd) return setMsg("Pick a project first.");
    const prompt = `My coding agents keep making these mistakes in this repo (from my VZN mistake ledger):\n\n${(repeats.length ? repeats : groups).slice(0, 12).map(describe).join("\n")}\n\nTurn the ones that matter into mechanical checks instead of more instructions: lint rules, tests, type constraints, pre-commit or Claude Code hooks. Only add a CLAUDE.md line when no check can catch it. Skip patterns that are just normal exploration (a missing file, a grep with no hits). Explain each check you add in one line.`;
    try {
      const id = await api.startSession({ engine: "claude", prompt, cwd, permissionMode: "acceptEdits", useTasks: true, projectId: p?.id });
      onStarted(id);
    } catch (e) {
      setMsg(String(e));
    }
  };

  return (
    <motion.div className="pad" variants={pageV} initial="hidden" animate="show">
      <motion.div className="tiles" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }} variants={itemV}>
        <div className="tile on"><div className="l">Mistakes</div><div className="v"><Num value={total} /></div><div className="c">last {range === 365 ? "year" : `${range} days`}</div></div>
        <div className="tile"><div className="l">Patterns</div><div className="v"><Num value={groups.length} /></div><div className="c">{repeats.length} repeat across runs</div></div>
        <div className="tile"><div className="l">Worst tool</div><div className="v">{byTool[0]?.[0] ?? "—"}</div><div className="c">{byTool[0] ? `${byTool[0][1]} failures` : "nothing yet"}</div></div>
        <div className="tile"><div className="l">Clean runs</div><div className="v"><Num value={sessions.length ? Math.round((1 - new Set(items.map((i) => i.session_id)).size / sessions.length) * 100) : 100} />%</div><div className="c">runs with no failures</div></div>
      </motion.div>

      <motion.div className="cols" style={{ gridTemplateColumns: "minmax(0,1fr) 340px" }} variants={itemV}>
        <div className="card">
          <div className="card-h">
            <h3>Repeat patterns</h3>
            <div className="right">
              <select className="input" value={project} onChange={(e) => setProject(e.target.value)} style={{ padding: "5px 30px 5px 10px" }}>
                <option value="">All projects</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="seg">
                {([7, 30, 365] as const).map((r) => <button key={r} className={range === r ? "on" : ""} onClick={() => setRange(r)}>{r === 365 ? "1y" : `${r}d`}</button>)}
              </div>
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <AnimatePresence initial={false}>
              {groups.map((g) => (
                <motion.div key={g.key} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }}>
                  <div className="ledger-row" onClick={() => setOpenKey(openKey === g.key ? null : g.key)}>
                    <span className={`ic ${g.kind === "denied" ? "amber" : ""}`}><Icon name={g.kind === "denied" ? "bolt" : g.kind === "turn_failed" ? "x" : "alert"} size={14} /></span>
                    <div style={{ minWidth: 0 }}>
                      <div className="t">{g.tool} <span className="sub" style={{ fontWeight: 400 }}>· {g.sig || "(no message)"}</span></div>
                      <div className="s">{g.runs} run{g.runs > 1 ? "s" : ""} · last {fmt.ago(g.last)} ago{g.kind === "denied" ? " · blocked by permission mode" : ""}</div>
                    </div>
                    <span className="count-badge">{g.items.length}</span>
                  </div>
                  <AnimatePresence>
                    {openKey === g.key && (
                      <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} style={{ overflow: "hidden" }}>
                        <div style={{ padding: "0 20px 14px 62px", display: "flex", flexDirection: "column", gap: 8 }}>
                          <div className="code" style={{ maxHeight: 160 }}>{g.items[0].error || "(no message)"}</div>
                          {g.items.slice(0, 6).map((i, k) => (
                            <div key={k} className="msg-tool" style={{ cursor: "pointer" }} onClick={() => onOpen(i.session_id)}>
                              <Icon name="chev" size={12} /><b>{i.title}</b><span>{fmt.ago(i.ts)} ago</span>
                            </div>
                          ))}
                          <div style={{ display: "flex", gap: 8 }}>
                            <button className="btn sm" onClick={() => toBrain([g])}><Icon name="brain" size={13} /> Save to brain</button>
                            <button className="btn sm ghost" onClick={() => dismiss(g.key)}>Not a mistake</button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              ))}
            </AnimatePresence>
            {!groups.length && <div className="empty"><h3>Nothing went wrong</h3>Failed tool calls, permission denials and failed turns land here.</div>}
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-h"><h3>Fix the repeats</h3></div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="sub" style={{ fontSize: 12.5 }}>
                Hand the repeat patterns to Claude in the project folder. It turns them into lint rules, tests or hooks, the way your mistakes-to-checks skill does, instead of piling up CLAUDE.md lines.
              </div>
              <button className="btn primary" disabled={!groups.length} onClick={toChecks}><Icon name="bolt" size={14} /> Turn into checks</button>
              <button className="btn" disabled={!repeats.length} onClick={() => toBrain(repeats.slice(0, 10))}><Icon name="brain" size={14} /> Save repeats to my brain</button>
              {msg && <div className="err">{msg}</div>}
            </div>
          </div>
          <div className="card">
            <div className="card-h"><h3>By tool</h3></div>
            <div className="card-b clist" style={{ marginTop: 0 }}>
              {byTool.map(([t, v], i) => (
                <div key={t} style={{ display: "grid", gridTemplateColumns: "90px 1fr 34px", gap: 10 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{t.replace(/^mcp__/, "")}</span>
                  <span className="meter" style={{ margin: 0, alignSelf: "center" }}>
                    <motion.i initial={{ width: 0 }} animate={{ width: `${(v / toolMax) * 100}%` }} transition={{ delay: i * 0.05, duration: 0.6 }} style={{ background: "var(--red)" }} />
                  </span>
                  <b style={{ textAlign: "right" }}>{v}</b>
                </div>
              ))}
              {!byTool.length && <div className="mute">No failures yet.</div>}
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
