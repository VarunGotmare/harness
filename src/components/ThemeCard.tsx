// Theme picker: surface presets, an accent colour, motion level and per-token overrides.
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { ACCENTS, DEFAULT, PRESETS, loadTheme, saveTheme, type ThemePrefs } from "../theme";
import { Icon } from "./Icon";
import { Switch } from "./ui";

const EDITABLE = ["bg", "page", "card", "card-2", "line", "text", "sub", "primary-bg"];

export function ThemeCard() {
  const [t, setT] = useState<ThemePrefs>(DEFAULT);
  const [custom, setCustom] = useState(false);
  useEffect(() => {
    loadTheme().then((x) => { setT(x); setCustom(Object.keys(x.overrides).length > 0); });
  }, []);
  const set = (patch: Partial<ThemePrefs>) => {
    const next = { ...t, ...patch };
    setT(next);
    saveTheme(next).catch(() => {});
  };
  const preset = PRESETS.find((p) => p.id === t.preset) ?? PRESETS[0];
  const val = (k: string) => t.overrides[k] ?? preset.t[k];

  return (
    <div className="card">
      <div className="card-h">
        <Icon name="palette" /><h3>Theme</h3>
        <div className="right">
          <span className="sub" style={{ fontSize: 12.5 }}>Full motion</span>
          <Switch on={t.motion === "full"} onChange={(v) => set({ motion: v ? "full" : "reduced" })} />
        </div>
      </div>
      <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <div className="themes">
          {PRESETS.map((p) => (
            <motion.button key={p.id} className={`theme-card ${t.preset === p.id ? "on" : ""}`} onClick={() => set({ preset: p.id, overrides: {} })} whileHover={{ y: -3 }} whileTap={{ scale: 0.97 }}>
              <div className="theme-prev" style={{ background: p.t.bg }}>
                <i style={{ background: p.t.page }} />
                <div style={{ display: "grid", gap: 5, gridTemplateRows: "1fr 1fr" }}>
                  <i style={{ background: p.t.card, border: `1px solid ${p.t.line}` }} />
                  <div style={{ display: "flex", gap: 5 }}>
                    <i style={{ background: t.accent, flex: 1 }} />
                    <i style={{ background: p.t["primary-bg"], flex: 1 }} />
                  </div>
                </div>
              </div>
              <span style={{ fontWeight: 500 }}>{p.name}</span>
            </motion.button>
          ))}
        </div>
        <div className="form" style={{ gridTemplateColumns: "140px 1fr" }}>
          <div className="h">Accent</div>
          <div className="swatches">
            {ACCENTS.map((a) => <span key={a} className={`swatch ${t.accent === a ? "on" : ""}`} style={{ background: a }} onClick={() => set({ accent: a })} />)}
            <label className="swatch" style={{ background: "conic-gradient(red, yellow, lime, aqua, blue, magenta, red)", position: "relative", overflow: "hidden" }} title="Any colour">
              <input type="color" value={t.accent} onChange={(e) => set({ accent: e.target.value })} style={{ opacity: 0, position: "absolute", inset: 0, cursor: "pointer" }} />
            </label>
          </div>
          <div className="h">Fine-tune</div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Switch on={custom} onChange={setCustom} />
            {Object.keys(t.overrides).length > 0 && <button className="btn sm ghost" onClick={() => set({ overrides: {} })}>Reset to {preset.name}</button>}
          </div>
        </div>
        {custom && (
          <motion.div className="tok-grid" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}>
            {EDITABLE.map((k) => (
              <label key={k} className="tok">
                <input type="color" value={val(k)} onChange={(e) => set({ overrides: { ...t.overrides, [k]: e.target.value } })} />
                {k.replace("-", " ").replace("primary bg", "button")}
              </label>
            ))}
          </motion.div>
        )}
      </div>
    </div>
  );
}
