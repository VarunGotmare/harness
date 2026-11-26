import { useState } from "react";
import { motion } from "motion/react";
import { api, type Session } from "../api";
import { Brain } from "./Brain";
import { BrainMap } from "./BrainMap";
import { spring } from "./ui";

export function BrainHome({ onStarted, sessions }: { onStarted: (id: string) => void; sessions: Session[] }) {
  const [tab, setTab] = useState<"map" | "search">("map");
  const [n, setN] = useState(0);
  return (
    <div className="ws">
      <div className="ws-bar">
        <div className="seg">
          {(["map", "search"] as const).map((t) => (
            <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
              {tab === t && <motion.span layoutId="brain-tab" className="seg-pill" transition={spring} />}
              <span>{t === "map" ? "Living map" : "Search, capture, brief"}</span>
            </button>
          ))}
        </div>
        <span className="mute" style={{ marginLeft: "auto", fontSize: 12 }}>Scroll to zoom · drag to pan · click a star to read it</span>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: tab === "search" ? "auto" : "hidden" }}>
        {tab === "map" ? (
          <BrainMap key={n} onReindexNeeded={() => api.brainReindex().then(() => setN((x) => x + 1)).catch((e) => alert(String(e)))} />
        ) : (
          <Brain onStarted={onStarted} sessions={sessions} />
        )}
      </div>
    </div>
  );
}
