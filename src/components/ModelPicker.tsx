import { useState } from "react";
import { MODELS, EFFORTS, CUSTOM } from "../models";

export function ModelPicker({ engine, value, onChange, compact }: { engine: string; value: string; onChange: (v: string) => void; compact?: boolean }) {
  const opts = MODELS[engine] ?? MODELS.claude;
  const known = opts.some((o) => o.id === value);
  const [custom, setCustom] = useState(!known);
  return (
    <span style={{ display: "inline-flex", gap: 6 }}>
      <select
        className="input"
        title="Model"
        value={custom ? CUSTOM : value}
        onChange={(e) => {
          if (e.target.value === CUSTOM) { setCustom(true); onChange(""); }
          else { setCustom(false); onChange(e.target.value); }
        }}
      >
        {opts.map((o) => (
          <option key={o.id || "default"} value={o.id}>
            {compact ? o.label : `${o.label}${o.note ? `  ·  ${o.note}` : ""}`}
          </option>
        ))}
        <option value={CUSTOM}>Custom model id…</option>
      </select>
      {custom && (
        <input className="input" style={{ width: 150 }} autoFocus placeholder={engine === "codex" ? "e.g. gpt-5-codex" : "full model id"} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </span>
  );
}

export function EffortPicker({ engine, value, onChange }: { engine: string; value: string; onChange: (v: string) => void }) {
  return (
    <select className="input" title="Reasoning effort" value={value} onChange={(e) => onChange(e.target.value)}>
      {(EFFORTS[engine] ?? EFFORTS.claude).map((e) => (
        <option key={e || "d"} value={e}>{e ? `Effort: ${e}` : "Effort: default"}</option>
      ))}
    </select>
  );
}
