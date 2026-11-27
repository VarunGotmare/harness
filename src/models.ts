// Model catalog per engine. Claude Code accepts aliases (latest of a family) or full ids.
export interface ModelOpt { id: string; label: string; note?: string }

export const MODELS: Record<string, ModelOpt[]> = {
  claude: [
    { id: "", label: "Default", note: "whatever Claude Code is set to" },
    { id: "fable", label: "Fable", note: "latest Fable · most capable" },
    { id: "opus[1m]", label: "Opus 1M", note: "latest Opus · 1M context" },
    { id: "opus", label: "Opus", note: "latest Opus · deep work" },
    { id: "sonnet[1m]", label: "Sonnet 1M", note: "latest Sonnet · 1M context" },
    { id: "sonnet", label: "Sonnet", note: "latest Sonnet · fast + strong" },
    { id: "haiku", label: "Haiku", note: "latest Haiku · quick and cheap" },
    { id: "claude-fable-5-2", label: "Fable 5.2", note: "pinned" },
    { id: "claude-opus-5-5", label: "Opus 5.5", note: "pinned" },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5", note: "pinned" },
    { id: "claude-haiku-5-5", label: "Haiku 5.5", note: "pinned" },
  ],
  codex: [
    { id: "", label: "Default", note: "from ~/.codex/config.toml" },
  ],
};

export const EFFORTS: Record<string, string[]> = {
  claude: ["", "low", "medium", "high", "xhigh", "max"],
  codex: ["", "minimal", "low", "medium", "high"],
};

export const CUSTOM = "__custom__";
