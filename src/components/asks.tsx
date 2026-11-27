// Questions and approvals a run is waiting on, shown above the composer:
// ask_user / AskUserQuestion (pick an option or type), ExitPlanMode (approve the
// plan), and tool approvals (allow once, always for this run, or deny with a note).
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api, on, type Ask } from "../api";
import { Icon } from "./Icon";
import { Md } from "./chat";
import { spring } from "./ui";

export function useAsks(sessionId: string) {
  const [asks, setAsks] = useState<Ask[]>([]);
  useEffect(() => {
    const load = () => api.listAsks().then((a) => setAsks(a.filter((x) => x.session_id === sessionId))).catch(() => {});
    load();
    const sub = on.ask((a) => {
      if (a.session_id !== sessionId) return;
      if (a.gone) setAsks((p) => (a.id ? p.filter((x) => x.id !== a.id) : []));
      else setAsks((p) => (p.some((x) => x.id === a.id) ? p : [...p, a]));
    });
    return () => { sub.then((u) => u()); };
  }, [sessionId]);
  const drop = (id: string) => setAsks((p) => p.filter((x) => x.id !== id));
  return { asks, drop };
}

export function AskCards({ asks, drop }: { asks: Ask[]; drop: (id: string) => void }) {
  return (
    <AnimatePresence initial={false}>
      {asks.map((a) => (
        <motion.div key={a.id} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0, marginBottom: 0 }} transition={spring}>
          <AskCard ask={a} done={() => drop(a.id)} />
        </motion.div>
      ))}
    </AnimatePresence>
  );
}

function AskCard({ ask, done }: { ask: Ask; done: () => void }) {
  const [err, setErr] = useState("");
  const reply = async (r: any) => {
    setErr("");
    try { await api.answerAsk(ask.id, r); done(); } catch (e) { setErr(String(e)); }
  };
  const allow = (input: any, always = false) => reply({ behavior: "allow", updatedInput: input, ...(always ? { always: true } : {}) });
  const deny = (message: string) => reply({ behavior: "deny", message: message || "The user said no." });
  const t = ask.tool_name;
  const body =
    t === "ask_user" ? <Question q={ask.input} onAnswer={(ans) => allow({ ...ask.input, answer: ans })} onSkip={() => deny("The user skipped the question.")} />
    : t === "AskUserQuestion" ? <Questions input={ask.input} onAnswer={(answers) => allow({ ...ask.input, answers })} onSkip={() => deny("The user skipped the questions.")} />
    : t === "ExitPlanMode" ? <Plan input={ask.input} onApprove={() => allow(ask.input)} onKeep={(note) => deny(note || "Keep planning.")} />
    : <Approve tool={t} input={ask.input} onAllow={(always) => allow(ask.input, always)} onDeny={deny} />;
  return (
    <div className={`ask-card ${t === "ask_user" || t === "AskUserQuestion" ? "q" : t === "ExitPlanMode" ? "plan" : "perm"}`}>
      {body}
      {err && <div className="err" style={{ marginTop: 6 }}>{err}</div>}
    </div>
  );
}

type Opt = { label: string; description?: string };

function Question({ q, onAnswer, onSkip }: { q: { question: string; options?: Opt[]; multi_select?: boolean }; onAnswer: (a: string) => void; onSkip: () => void }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const multi = !!q.multi_select;
  return (
    <>
      <div className="ask-h"><Icon name="question" size={14} /> {q.question}</div>
      <Options opts={q.options ?? []} multi={multi} picked={picked} onPick={(l) => (multi ? setPicked((p) => (p.includes(l) ? p.filter((x) => x !== l) : [...p, l])) : onAnswer(l))} />
      <form className="ask-free" onSubmit={(e) => { e.preventDefault(); const a = [...picked, text.trim()].filter(Boolean).join(", "); if (a) onAnswer(a); }}>
        <input placeholder={q.options?.length ? "Or type your own answer…" : "Type your answer…"} value={text} onChange={(e) => setText(e.target.value)} autoFocus={!q.options?.length} />
        <button className="btn sm primary" disabled={!text.trim() && !picked.length}>Send</button>
        <button type="button" className="btn sm ghost" onClick={onSkip}>Skip</button>
      </form>
    </>
  );
}

function Questions({ input, onAnswer, onSkip }: { input: { questions?: { question: string; header?: string; options?: Opt[]; multiSelect?: boolean }[] }; onAnswer: (a: Record<string, string>) => void; onSkip: () => void }) {
  const qs = input.questions ?? [];
  const [ans, setAns] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const final = () => Object.fromEntries(qs.map((q) => [q.question, [...(ans[q.question] ?? []), other[q.question]?.trim()].filter(Boolean).join(", ")]));
  const ready = qs.every((q) => (ans[q.question]?.length ?? 0) > 0 || other[q.question]?.trim());
  return (
    <>
      {qs.map((q) => (
        <div key={q.question} className="ask-qblock">
          <div className="ask-h">{q.header && <span className="ask-tag">{q.header}</span>}{q.question}</div>
          <Options
            opts={q.options ?? []}
            multi={!!q.multiSelect}
            picked={ans[q.question] ?? []}
            onPick={(l) => setAns((p) => {
              const cur = p[q.question] ?? [];
              return { ...p, [q.question]: q.multiSelect ? (cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l]) : [l] };
            })}
          />
          <input className="ask-other" placeholder="Other…" value={other[q.question] ?? ""} onChange={(e) => setOther((p) => ({ ...p, [q.question]: e.target.value }))} />
        </div>
      ))}
      <div className="ask-btns">
        <button className="btn sm primary" disabled={!ready} onClick={() => onAnswer(final())}>Send answers</button>
        <button className="btn sm ghost" onClick={onSkip}>Skip</button>
      </div>
    </>
  );
}

function Options({ opts, multi, picked, onPick }: { opts: Opt[]; multi: boolean; picked: string[]; onPick: (l: string) => void }) {
  if (!opts.length) return null;
  return (
    <div className="ask-opts">
      {opts.map((o, i) => (
        <button key={o.label} className={`ask-opt ${picked.includes(o.label) ? "on" : ""}`} onClick={() => onPick(o.label)}>
          <span className="ask-n">{multi ? (picked.includes(o.label) ? "✓" : "") : i + 1}</span>
          <span><b>{o.label}</b>{o.description && <small>{o.description}</small>}</span>
        </button>
      ))}
    </div>
  );
}

function Plan({ input, onApprove, onKeep }: { input: { plan?: string }; onApprove: () => void; onKeep: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <>
      <div className="ask-h"><Icon name="layers" size={14} /> Ready to start? Here's the plan</div>
      <div className="ask-plan sel"><Md>{input.plan ?? ""}</Md></div>
      <div className="ask-btns">
        <button className="btn sm primary" onClick={onApprove}><Icon name="check" size={12} /> Approve and start</button>
        <input className="ask-other" placeholder="Or say what to change…" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onKeep(note)} />
        <button className="btn sm ghost" onClick={() => onKeep(note)}>Keep planning</button>
      </div>
    </>
  );
}

function Approve({ tool, input, onAllow, onDeny }: { tool: string; input: any; onAllow: (always: boolean) => void; onDeny: (note: string) => void }) {
  const [note, setNote] = useState("");
  const [more, setMore] = useState(false);
  const short = tool.startsWith("mcp__") ? tool.split("__").slice(1).join(" · ") : tool;
  const what =
    input?.command ? <pre className="ask-cmd">{input.command}</pre>
    : input?.file_path ? <div className="mono ask-path">{input.file_path}</div>
    : input?.url ? <div className="mono ask-path">{input.url}</div>
    : null;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (e.key === "1") onAllow(false);
      if (e.key === "2") onAllow(true);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return (
    <>
      <div className="ask-h"><Icon name="shield" size={14} /> Allow <b>{short}</b>{input?.description ? <span className="mute"> · {input.description}</span> : null}?</div>
      {what}
      {!what && (
        <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setMore((m) => !m)}>{more ? "Hide" : "Show"} details</button>
      )}
      {more && <pre className="ask-cmd">{JSON.stringify(input, null, 2)}</pre>}
      <div className="ask-btns">
        <button className="btn sm primary" onClick={() => onAllow(false)} title="1">Allow once</button>
        <button className="btn sm" onClick={() => onAllow(true)} title="2">Always allow {short.length > 18 ? "this tool" : short} in this run</button>
        <input className="ask-other" placeholder="No, and tell Claude why…" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onDeny(note)} />
        <button className="btn sm danger" onClick={() => onDeny(note)}>Deny</button>
      </div>
    </>
  );
}
