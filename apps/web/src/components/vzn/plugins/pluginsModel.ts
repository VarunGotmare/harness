import type { ClaudeMcpServer, VznMcpStatusResult } from "@t3tools/contracts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" ? value : undefined);

export interface OptionField {
  readonly key: string;
  readonly title: string;
  readonly description: string | undefined;
  readonly kind: "string" | "number" | "boolean";
  readonly choices: ReadonlyArray<string>;
  readonly sensitive: boolean;
  readonly defaultValue: string | undefined;
}

/** Reads a plugin's `configure --json` schema or an extension's `user_config`. */
export function optionFields(schema: Record<string, unknown>): OptionField[] {
  return Object.entries(schema).flatMap(([key, value]) => {
    if (!isRecord(value)) return [];
    const choicesSource = Array.isArray(value.options)
      ? value.options
      : Array.isArray(value.enum)
        ? value.enum
        : [];
    const kind =
      value.type === "boolean" ? "boolean" : value.type === "number" ? "number" : "string";
    return [
      {
        key,
        title: str(value.title) ?? key,
        description: str(value.description),
        kind,
        choices: choicesSource.filter((choice): choice is string => typeof choice === "string"),
        sensitive: value.sensitive === true,
        defaultValue: value.default === undefined ? undefined : String(value.default),
      } satisfies OptionField,
    ];
  });
}

export interface ServerDraft {
  readonly name: string;
  readonly transport: "stdio" | "http" | "sse";
  readonly command: string;
  readonly args: string;
  readonly url: string;
  readonly headers: string;
  readonly env: string;
}

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

function pairs(text: string, separator: string): Record<string, string> {
  return Object.fromEntries(
    lines(text).flatMap((line) => {
      const at = line.indexOf(separator);
      return at <= 0 ? [] : [[line.slice(0, at).trim(), line.slice(at + 1).trim()]];
    }),
  );
}

const stringRecord = (value: unknown) =>
  isRecord(value)
    ? Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      )
    : [];

export function draftFromConfig(name: string, config: Record<string, unknown>): ServerDraft {
  const url = str(config.url) ?? "";
  const type = str(config.type);
  return {
    name,
    transport: type === "sse" ? "sse" : url || type === "http" ? "http" : "stdio",
    command: str(config.command) ?? "",
    args: (Array.isArray(config.args)
      ? config.args.filter((arg) => typeof arg === "string")
      : []
    ).join("\n"),
    url,
    headers: stringRecord(config.headers)
      .map(([key, value]) => `${key}: ${value}`)
      .join("\n"),
    env: stringRecord(config.env)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n"),
  };
}

/** The server's JSON from the form; keys the form doesn't show stay as they were. */
export function configFromDraft(
  draft: ServerDraft,
  previous: Record<string, unknown>,
): Record<string, unknown> {
  const {
    command: _command,
    args: _args,
    url: _url,
    headers: _headers,
    type: _type,
    env: _env,
    ...rest
  } = previous;
  const env = pairs(draft.env, "=");
  const withEnv = Object.keys(env).length > 0 ? { env } : {};
  if (draft.transport === "stdio") {
    return {
      ...rest,
      ...(previous.type === "stdio" ? { type: "stdio" } : {}),
      command: draft.command.trim(),
      args: lines(draft.args),
      ...withEnv,
    };
  }
  const headers = pairs(draft.headers, ":");
  return {
    ...rest,
    type: draft.transport,
    url: draft.url.trim(),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    ...withEnv,
  };
}

export type ServerState = VznMcpStatusResult["statuses"][number]["state"];

/** The name `claude mcp list` prints for a server. */
export function statusName(server: ClaudeMcpServer): string {
  if (server.scope === "plugin" && server.plugin) {
    return `plugin:${server.plugin.split("@")[0]}:${server.name}`;
  }
  return server.name;
}

/** claude.ai connectors only show up in `claude mcp list`, named "claude.ai <Name>". */
export function claudeAiConnectors(status: VznMcpStatusResult | null) {
  return (status?.statuses ?? []).filter((entry) => entry.name.startsWith("claude.ai "));
}

/** Shortens `/Users/me/code/app` to `app` for a local server's label. */
export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
