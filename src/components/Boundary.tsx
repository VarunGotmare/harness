// Keeps one broken page from blanking the whole app: shows the error in place.
import React from "react";

export class Boundary extends React.Component<{ children: React.ReactNode; name?: string }, { err: string }> {
  state = { err: "" };
  static getDerivedStateFromError(e: any) { return { err: String(e?.stack ?? e) }; }
  componentDidCatch(e: any, info: any) { console.error(e, info?.componentStack); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div style={{ padding: 24 }}>
        <div style={{ fontWeight: 500, marginBottom: 8 }}>{this.props.name ?? "This page"} hit an error. Send Claude a screenshot of this:</div>
        <pre className="sel" style={{ font: "12px/1.5 var(--mono)", whiteSpace: "pre-wrap", color: "#ffb4a8", background: "#2a0f0f", padding: 12, borderRadius: 10, maxHeight: "60vh", overflow: "auto" }}>{this.state.err}</pre>
        <button className="btn" onClick={() => this.setState({ err: "" })}>Try again</button>
      </div>
    );
  }
}
