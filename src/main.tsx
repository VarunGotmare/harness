import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles.css";
import App from "./App";

// If anything breaks, say what instead of leaving a blank window.
function showCrash(msg: string) {
  let el = document.getElementById("crash");
  if (!el) {
    el = document.createElement("pre");
    el.id = "crash";
    el.style.cssText = "position:fixed;left:16px;right:16px;bottom:16px;z-index:99999;max-height:45vh;overflow:auto;background:#2a0f0f;color:#ffb4a8;border:1px solid #7a2a2a;border-radius:10px;padding:12px;font:12px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;user-select:text;-webkit-user-select:text";
    document.body.appendChild(el);
  }
  el.textContent = `VZN hit an error. Send Claude a screenshot of this:\n\n${msg}\n\n${el.textContent ?? ""}`.slice(0, 6000);
}
window.addEventListener("error", (e) => showCrash(String(e.error?.stack ?? e.message)));
window.addEventListener("unhandledrejection", (e) => { const r: any = e.reason; if (r instanceof Error) showCrash(String(r.stack ?? r)); });

class Boundary extends React.Component<{ children: React.ReactNode }, { err: string }> {
  state = { err: "" };
  static getDerivedStateFromError(e: any) { return { err: String(e?.stack ?? e) }; }
  componentDidCatch(e: any, info: any) { showCrash(`${e?.stack ?? e}\n${info?.componentStack ?? ""}`); }
  render() {
    if (this.state.err) return <button style={{ margin: 40, padding: "8px 14px", borderRadius: 8 }} onClick={() => location.reload()}>Reload VZN</button>;
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Boundary><App /></Boundary>
  </React.StrictMode>,
);
