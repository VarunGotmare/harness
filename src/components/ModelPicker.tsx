// One picker for engine, model and effort, like Claude's own model menu.
import { useState } from "react";
import { motion } from "motion/react";
import { MODELS, EFFORTS } from "../models";
import { Icon } from "./Icon";
import { Popover, spring } from "./ui";

const EFFORT_LABEL: Record<string, string> = { "": "Auto", minimal: "Min", low: "Low", medium: "Med", high: "High", xhigh: "XHigh", max: "Max" };

export function modelLabel(engine: string, id: string) {
  if (!id) return "Default";
  return (MODELS[engine] ?? MODELS.claude).find((m) => m.id === id)?.label ?? id;
}

export function ModelEffortPicker({
  engine,
  model,
  effort,
  onModel,
  onEffort,
  onEngine,
  place = "up",
}: {
  engine: string;
  model: string;
  effort: string;
  onModel: (v: string) => void;
  onEffort: (v: string) => void;
  onEngine?: (e: "claude" | "codex") => void;
  place?: "up" | "down";
}) {
  const opts = MODELS[engine] ?? MODELS.claude;
  const [custom, setCustom] = useState(model && !opts.some((o) => o.id === model) ? model : "");
  const efforts = EFFORTS[engine] ?? EFFORTS.claude;
  const families = opts.filter((o) => !o.id.startsWith("claude-"));
  const pinned = opts.filter((o) => o.id.startsWith("claude-"));
  return (
    <Popover
      place={place}
      align="right"
      width={340}
      trigger={(open, toggle) => (
        <button className={`chip ${open ? "on" : ""}`} onClick={toggle} title="Model and effort">
          <Icon name="spark" size={13} />
          <span>{modelLabel(engine, model)}</span>
          {effort && <span className="mute">· {EFFORT_LABEL[effort] ?? effort}</span>}
          <Icon name="chev" size={12} className="rot90" />
        </button>
      )}
    >
      {(close) => (
        <div className="menu">
          {onEngine && (
            <div className="menu-row">
              <div className="seg full">
                {(["claude", "codex"] as const).map((e) => (
                  <button key={e} className={engine === e ? "on" : ""} onClick={() => onEngine(e)}>
                    {engine === e && <motion.span layoutId="eng-pill" className="seg-pill" transition={spring} />}
                    <span>{e === "claude" ? "Claude Code" : "Codex"}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="menu-label">Model</div>
          {families.map((o) => (
            <button key={o.id || "d"} className={`menu-item ${model === o.id ? "on" : ""}`} onClick={() => { onModel(o.id); setCustom(""); close(); }}>
              <div style={{ display: "flex", gap: 8, alignItems: "baseline", minWidth: 0 }}>
                <span>{o.label}</span>
                {o.note && <span className="menu-note" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{o.note}</span>}
              </div>
              {model === o.id && <Icon name="check" size={14} />}
            </button>
          ))}
          {pinned.length > 0 && (
            <div className="menu-pinned">
              {pinned.map((o) => (
                <button key={o.id} className={`tag-btn ${model === o.id ? "on" : ""}`} onClick={() => { onModel(o.id); setCustom(""); }}>
                  {o.label}
                </button>
              ))}
            </div>
          )}
          <div className="menu-row">
            <input
              className="input"
              style={{ width: "100%" }}
              placeholder={engine === "codex" ? "Custom model id, e.g. gpt-5-codex" : "Custom model id"}
              value={custom}
              onChange={(e) => { setCustom(e.target.value); onModel(e.target.value); }}
            />
          </div>
          <div className="menu-label">Effort</div>
          <div className="menu-row">
            <div className="seg full">
              {efforts.map((e) => (
                <button key={e || "a"} className={effort === e ? "on" : ""} onClick={() => onEffort(e)}>
                  {effort === e && <motion.span layoutId={`eff-pill-${engine}`} className="seg-pill" transition={spring} />}
                  <span>{EFFORT_LABEL[e] ?? e}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </Popover>
  );
}
