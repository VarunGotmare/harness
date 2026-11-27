import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { api, on, fmt, type Session } from "../api";
import { Brain } from "./Brain";
import { BrainMap } from "./BrainMap";
import { Icon } from "./Icon";
import { useMenu } from "./ctx";
import { spring } from "./ui";

// Your Second Brain, kept in step with GitHub. Reads come from VZN's own copy of the
// repo (pulled on launch and every 15 minutes); new notes go through your Second Brain
// connector, which files them with the brain's rules and commits them to GitHub.
export function BrainHome({ onStarted, sessions }: { onStarted: (id: string) => void; sessions: Session[] }) {
  const [tab, setTab] = useState<"map" | "search">("map");
  const [n, setN] = useState(0);
  const [text, setText] = useState("");
  const [sync, setSync] = useState<{ count: number; at: number; warning?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(new Set<string>());
  const { toast } = useMenu();

  const doSync = async (quiet = false) => {
    setBusy(true);
    try {
      const r = await api.brainSync();
      setSync(r);
      if (r.updated || !quiet) setN((x) => x + 1);
      return r;
    } catch (e) {
      if (!quiet) toast(String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    doSync(true);
    const sub = on.session((s) => {
      if (!pending.current.has(s.id) || s.status === "running") return;
      pending.current.delete(s.id);
      if (s.status === "done") {
        // The connector committed it to GitHub; pull it in so it shows on the map.
        doSync(true).then(() => toast("Added to your brain", { label: "See run", run: () => onStarted(s.id) }));
      } else toast("Couldn't file that one", { label: "See why", run: () => onStarted(s.id) });
    });
    return () => { sub.then((u) => u()); };
  }, []);

  const add = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      const id = await api.brainAction("capture", t);
      pending.current.add(id);
      setText("");
      toast("Filing it in your brain…", { label: "Watch", run: () => onStarted(id) });
    } catch (e) {
      toast(String(e));
    }
  };

  return (
    <div className="ws">
      <div className="ws-bar">
        <div className="seg">
          {(["map", "search"] as const).map((t) => (
            <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
              {tab === t && <motion.span layoutId="brain-tab" className="seg-pill" transition={spring} />}
              <span>{t === "map" ? "Living map" : "Search and brief"}</span>
            </button>
          ))}
        </div>
        <form className="brain-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add to your brain: a link, idea, tool or thought" />
          <button className="btn sm primary" disabled={!text.trim()}><Icon name="plus" size={12} /> Add</button>
        </form>
        <span className="brain-sync" title={sync?.warning ?? "VZN keeps a copy of your second-brain repo from GitHub"} style={{ marginLeft: "auto" }}>
          {sync ? `${sync.count} notes · synced ${fmt.ago(sync.at)} ago` : "Syncing from GitHub…"}
          {sync?.warning ? " · offline" : ""}
        </span>
        <button className="icon-btn sm" title="Pull from GitHub now" disabled={busy} onClick={() => doSync()}>
          <Icon name="refresh" size={13} className={busy ? "spinning" : ""} />
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: tab === "search" ? "auto" : "hidden" }}>
        {tab === "map" ? (
          <BrainMap key={n} onReindexNeeded={() => doSync()} />
        ) : (
          <Brain key={n} onStarted={onStarted} sessions={sessions} />
        )}
      </div>
    </div>
  );
}
