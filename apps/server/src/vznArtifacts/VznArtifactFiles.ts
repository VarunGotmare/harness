import {
  DEFAULT_CLAUDE_TEXT_GENERATION_MODEL,
  ProviderInstanceId,
  VznArtifactsError,
  type ArtifactMcpInput,
  type ArtifactMcpResult,
  type VznArtifact,
  type VznArtifactType,
  type VznArtifactVersion,
  type VznArtifactsCompleteInput,
  type VznArtifactsListInput,
  type VznArtifactsReadInput,
  type VznArtifactsRemoveInput,
  type VznArtifactsSaveInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as TextGeneration from "../textGeneration/TextGeneration.ts";

const PROJECT = /^[A-Za-z0-9_-]{1,128}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TYPES: ReadonlyArray<VznArtifactType> = [
  "html",
  "markdown",
  "code",
  "svg",
  "mermaid",
  "react",
];
const EXTENSIONS: Record<VznArtifactType, string> = {
  html: "html",
  markdown: "md",
  code: "txt",
  svg: "svg",
  mermaid: "mmd",
  react: "jsx",
};
// Sent whole to the viewer; an artifact is one page, so anything larger is a mistake.
const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024;

const fail = (message: string) => new VznArtifactsError({ message });

// The manifest is plain data VZN built, so it always serializes; kept indented for people reading it.
function formatManifest(manifest: object): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function parseJson(contents: string): unknown {
  try {
    return JSON.parse(contents);
  } catch {
    return undefined;
  }
}

/** Outside the project's folder, so artifacts never show up in a repository's changes. */
const artifactsDirectory = Effect.fnUntraced(function* (projectId: string) {
  const path = yield* Path.Path;
  if (!PROJECT.test(projectId)) return yield* fail("Unknown project.");
  return path.join(yield* HostProcess.HomeDirectory, ".vzn", "artifacts", projectId);
});

export function artifactSlug(title: string, taken: ReadonlySet<string>): string {
  const base =
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "artifact";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Replaces the one place `oldStr` appears; fails when it is missing or appears more than once. */
export function applyArtifactUpdate(content: string, oldStr: string, newStr: string) {
  if (oldStr.length === 0) return { error: "old_str is empty." } as const;
  const first = content.indexOf(oldStr);
  if (first === -1) return { error: "old_str does not appear in the latest version." } as const;
  if (content.indexOf(oldStr, first + oldStr.length) !== -1) {
    return {
      error: "old_str appears more than once. Include more surrounding text so it is unique.",
    } as const;
  }
  return {
    content: content.slice(0, first) + newStr + content.slice(first + oldStr.length),
  } as const;
}

interface StoredVersion extends VznArtifactVersion {
  readonly file: string;
}

interface Stored extends Omit<VznArtifact, "versions"> {
  readonly versions: ReadonlyArray<StoredVersion>;
}

function parseVersion(value: unknown): StoredVersion | null {
  if (!isRecord(value)) return null;
  const { version, createdAt, file, change } = value;
  if (typeof version !== "number" || typeof createdAt !== "string" || typeof file !== "string")
    return null;
  if (!/^v\d+\.[a-z]+$/.test(file)) return null;
  return {
    version,
    createdAt,
    file,
    by: value.by === "user" ? "user" : "agent",
    change: typeof change === "string" ? change : "update",
    ...(typeof value.threadId === "string" ? { threadId: value.threadId } : {}),
  };
}

function parseArtifactManifest(id: string, projectId: string, contents: string): Stored | null {
  const parsed = parseJson(contents);
  if (!isRecord(parsed) || !ID.test(id)) return null;
  const type = TYPES.find((candidate) => candidate === parsed.type);
  const versions = Array.isArray(parsed.versions)
    ? parsed.versions.flatMap((entry) => {
        const version = parseVersion(entry);
        return version === null ? [] : [version];
      })
    : [];
  if (type === undefined || versions.length === 0) return null;
  const createdAt =
    typeof parsed.createdAt === "string" ? parsed.createdAt : versions[0]!.createdAt;
  return {
    id,
    projectId,
    title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : id,
    type,
    ...(typeof parsed.language === "string" ? { language: parsed.language } : {}),
    ...(typeof parsed.threadId === "string" ? { threadId: parsed.threadId } : {}),
    createdAt,
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : createdAt,
    versions,
  };
}

const toPublic = (stored: Stored): VznArtifact => ({
  ...stored,
  versions: stored.versions.map(({ file: _file, ...version }) => version),
});

const readStored = Effect.fnUntraced(function* (projectId: string, id: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!ID.test(id)) return null;
  const folder = path.join(yield* artifactsDirectory(projectId), id);
  const contents = yield* fileSystem
    .readFileString(path.join(folder, "artifact.json"))
    .pipe(Effect.orElseSucceed(() => null));
  if (contents === null) return null;
  const stored = parseArtifactManifest(id, projectId, contents);
  return stored === null ? null : { stored, folder };
});

const readVersionContent = Effect.fnUntraced(function* (folder: string, version: StoredVersion) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(folder, version.file);
  const size = yield* fileSystem.stat(file).pipe(
    Effect.map((stat) => Number(stat.size)),
    Effect.orElseSucceed(() => null),
  );
  if (size === null || size > MAX_ARTIFACT_BYTES) return null;
  return yield* fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => null));
});

const writeVersion = Effect.fnUntraced(function* (input: {
  readonly folder: string;
  readonly previous: Stored | null;
  readonly base: Omit<Stored, "versions" | "updatedAt" | "createdAt">;
  readonly content: string;
  readonly by: "agent" | "user";
  readonly change: string;
  readonly threadId?: string | undefined;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (Buffer.byteLength(input.content, "utf8") > MAX_ARTIFACT_BYTES) {
    return yield* fail("An artifact can be at most 2 MB. Make it smaller, or keep it as a file.");
  }
  const now = DateTime.formatIso(yield* DateTime.now);
  const versions = input.previous?.versions ?? [];
  const number = (versions.at(-1)?.version ?? 0) + 1;
  const version: StoredVersion = {
    version: number,
    createdAt: now,
    file: `v${number}.${EXTENSIONS[input.base.type]}`,
    by: input.by,
    change: input.change,
    ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
  };
  const next: Stored = {
    ...input.base,
    createdAt: input.previous?.createdAt ?? now,
    updatedAt: now,
    versions: [...versions, version],
  };
  const fsError = (cause: unknown) =>
    fail(`Couldn't save the artifact: ${cause instanceof Error ? cause.message : String(cause)}`);
  yield* fileSystem.makeDirectory(input.folder, { recursive: true }).pipe(Effect.mapError(fsError));
  yield* fileSystem
    .writeFileString(path.join(input.folder, version.file), input.content)
    .pipe(Effect.mapError(fsError));
  const { projectId: _projectId, id: _id, ...manifest } = next;
  yield* fileSystem
    .writeFileString(path.join(input.folder, "artifact.json"), formatManifest(manifest))
    .pipe(Effect.mapError(fsError));
  return next;
});

export const listVznArtifacts = Effect.fn("VznArtifactFiles.list")(function* (
  input: VznArtifactsListInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const directory = yield* artifactsDirectory(input.projectId);
  const entries = yield* fileSystem
    .readDirectory(directory)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const artifacts: VznArtifact[] = [];
  for (const entry of entries) {
    const found = yield* readStored(input.projectId, entry);
    if (found !== null) artifacts.push(toPublic(found.stored));
  }
  artifacts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { artifacts };
});

export const readVznArtifact = Effect.fn("VznArtifactFiles.read")(function* (
  input: VznArtifactsReadInput,
) {
  const found = yield* readStored(input.projectId, input.id);
  if (found === null) return { artifact: null, version: 0, content: null };
  const { stored, folder } = found;
  const version =
    (input.version === undefined
      ? undefined
      : stored.versions.find((entry) => entry.version === input.version)) ??
    stored.versions.at(-1)!;
  const content = yield* readVersionContent(folder, version);
  return { artifact: toPublic(stored), version: version.version, content };
});

export const saveVznArtifact = Effect.fn("VznArtifactFiles.save")(function* (
  input: VznArtifactsSaveInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* readStored(input.projectId, input.id);
  if (found === null) return yield* fail(`No artifact named ${input.id}.`);
  const { stored, folder } = found;
  const title = input.title?.trim() || stored.title;
  if (input.content === undefined) {
    // A rename alone is not a new version.
    const { projectId: _p, id: _i, ...manifest } = { ...stored, title };
    yield* fileSystem
      .writeFileString(path.join(folder, "artifact.json"), formatManifest(manifest))
      .pipe(Effect.mapError(() => fail("Couldn't rename the artifact.")));
    return { version: stored.versions.at(-1)!.version };
  }
  const { versions: _versions, createdAt: _c, updatedAt: _u, ...base } = stored;
  const next = yield* writeVersion({
    folder,
    previous: stored,
    base: { ...base, title },
    content: input.content,
    by: "user",
    change: input.change ?? "edit",
  });
  return { version: next.versions.at(-1)!.version };
});

export const removeVznArtifact = Effect.fn("VznArtifactFiles.remove")(function* (
  input: VznArtifactsRemoveInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const found = yield* readStored(input.projectId, input.id);
  if (found === null) return { removed: false };
  yield* fileSystem
    .remove(found.folder, { recursive: true })
    .pipe(Effect.mapError(() => fail("Couldn't delete the artifact.")));
  return { removed: true };
});

/** The `artifact` MCP tool: an agent creates an artifact or adds a version to one. */
export const publishVznArtifact = Effect.fn("VznArtifactFiles.publish")(function* (
  projectId: string,
  threadId: string,
  input: ArtifactMcpInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* artifactsDirectory(projectId);

  const fromInput = Effect.fnUntraced(function* () {
    if (input.file !== undefined) {
      if (!path.isAbsolute(input.file)) return yield* fail("file must be an absolute path.");
      return yield* fileSystem
        .readFileString(input.file)
        .pipe(Effect.mapError(() => fail(`Couldn't read ${input.file}.`)));
    }
    if (input.content === undefined) return yield* fail("Pass content or file.");
    return input.content;
  });

  if (input.command === "create") {
    const title = input.title?.trim();
    if (!title) return yield* fail("create needs a title.");
    if (input.type === undefined) return yield* fail("create needs a type.");
    const content = yield* fromInput();
    const entries = yield* fileSystem
      .readDirectory(directory)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const id = artifactSlug(title, new Set(entries));
    const next = yield* writeVersion({
      folder: path.join(directory, id),
      previous: null,
      base: {
        id,
        projectId,
        title,
        type: input.type,
        ...(input.language ? { language: input.language } : {}),
        threadId,
      },
      content,
      by: "agent",
      change: "create",
      threadId,
    });
    return result(next, "Created. The user sees a card that opens it beside the chat.");
  }

  if (input.id === undefined) return yield* fail(`${input.command} needs the artifact's id.`);
  const found = yield* readStored(projectId, input.id);
  if (found === null) {
    return yield* fail(`No artifact named ${input.id} in this project. Use create.`);
  }
  const { stored, folder } = found;
  let content: string;
  if (input.command === "update") {
    if (input.old_str === undefined || input.new_str === undefined) {
      return yield* fail("update needs old_str and new_str.");
    }
    const latest = yield* readVersionContent(folder, stored.versions.at(-1)!);
    if (latest === null) return yield* fail("The latest version can't be read. Use rewrite.");
    const applied = applyArtifactUpdate(latest, input.old_str, input.new_str);
    if ("error" in applied) return yield* fail(applied.error ?? "Update failed.");
    content = applied.content;
  } else {
    content = yield* fromInput();
  }
  const { versions: _versions, createdAt: _c, updatedAt: _u, ...base } = stored;
  const next = yield* writeVersion({
    folder,
    previous: stored,
    base: {
      ...base,
      ...(input.title?.trim() ? { title: input.title.trim() } : {}),
      ...(input.type === undefined ? {} : { type: input.type }),
      ...(input.language ? { language: input.language } : {}),
    },
    content,
    by: "agent",
    change: input.command,
    threadId,
  });
  return result(next, "Saved as a new version. The card in the chat opens it.");
});

const result = (stored: Stored, note: string): ArtifactMcpResult => ({
  id: stored.id,
  version: stored.versions.at(-1)!.version,
  title: stored.title,
  type: stored.type,
  note,
});

/** `window.claude.complete` from an artifact page: one prompt in, the reply's text out. */
export const completeVznArtifactPrompt = Effect.fn("VznArtifactFiles.complete")(
  function* (
    textGeneration: TextGeneration.TextGeneration["Service"],
    input: VznArtifactsCompleteInput,
  ) {
    const fileSystem = yield* FileSystem.FileSystem;
    // Providers run in a working directory; a page's prompt must not read a checkout.
    const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "vzn-artifact-" });
    const generated = yield* textGeneration.generateTranscriptionPostProcessing({
      cwd,
      prompt: input.prompt,
      modelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: DEFAULT_CLAUDE_TEXT_GENERATION_MODEL,
      },
    });
    return { text: generated.transcription };
  },
  Effect.scoped,
  Effect.mapError((cause) =>
    fail(`Claude couldn't answer: ${"message" in cause ? cause.message : String(cause)}`),
  ),
);

export function vznArtifactsInstructions(): string {
  return "When you make something the user will look at, reuse or edit outside the chat (a page, a report, a document over about 15 lines, a diagram, an SVG, a small interactive tool or a React component), publish it with the `artifact` tool instead of pasting it in chat. The chat shows a card that opens it beside the conversation. To change one, call `artifact` with update (old_str/new_str) for small edits or rewrite for big ones, using its id; each change adds a version. Keep short answers, snippets and code that belongs in the repository out of artifacts. HTML and React artifacts run sandboxed: one self-contained page, scripts only from cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com or cdn.tailwindcss.com, no other network. React artifacts get React, ReactDOM and Tailwind; export one default component. A page can call `await window.claude.complete(prompt)` to get Claude's reply as text, on the user's own sign-in.";
}
