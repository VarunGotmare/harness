import * as Schema from "effect/Schema";

/**
 * An artifact is a standalone output an agent made for the user to look at: a page, a document,
 * code, an image or a diagram. VZN keeps every version under `~/.vzn/artifacts/<projectId>/<id>/`,
 * outside the project's folder, so artifacts never touch a repository.
 */
export const VznArtifactType = Schema.Literals([
  "html",
  "markdown",
  "code",
  "svg",
  "mermaid",
  "react",
]).annotate({
  description:
    "html: one self-contained page. markdown: a document. code: a source file (set `language`). svg: an image. mermaid: a diagram in Mermaid syntax. react: one component file with a default export, styled with Tailwind classes.",
});
export type VznArtifactType = typeof VznArtifactType.Type;

export const VznArtifactProjectId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/));

export const VznArtifactId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/),
).annotate({ description: "Lowercase letters, digits and hyphens, from the title when created." });
export type VznArtifactId = typeof VznArtifactId.Type;

export const VznArtifactVersion = Schema.Struct({
  version: Schema.Number,
  createdAt: Schema.String,
  /** The thread whose agent wrote it; unset when the user saved it by hand. */
  threadId: Schema.optional(Schema.String),
  by: Schema.Literals(["agent", "user"]),
  /** What changed: create, update, rewrite, edit or restore. */
  change: Schema.String,
});
export type VznArtifactVersion = typeof VznArtifactVersion.Type;

export const VznArtifact = Schema.Struct({
  id: VznArtifactId,
  projectId: Schema.String,
  title: Schema.String,
  type: VznArtifactType,
  language: Schema.optional(Schema.String),
  /** The thread that created it. */
  threadId: Schema.optional(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  versions: Schema.Array(VznArtifactVersion),
});
export type VznArtifact = typeof VznArtifact.Type;

export const VznArtifactsListInput = Schema.Struct({ projectId: VznArtifactProjectId });
export type VznArtifactsListInput = typeof VznArtifactsListInput.Type;

export const VznArtifactsListResult = Schema.Struct({ artifacts: Schema.Array(VznArtifact) });
export type VznArtifactsListResult = typeof VznArtifactsListResult.Type;

/** Report files in the project's folder: agents write them there instead of calling `artifact`. */
export const VznReportsListResult = Schema.Struct({
  reports: Schema.Array(
    Schema.Struct({
      /** From the project's folder, with `/`. */
      path: Schema.String,
      title: Schema.String,
      updatedAt: Schema.String,
    }),
  ),
  /** A limit hit, so some reports may be missing. */
  truncated: Schema.optional(Schema.Boolean),
});
export type VznReportsListResult = typeof VznReportsListResult.Type;

export const VznArtifactsReadInput = Schema.Struct({
  projectId: VznArtifactProjectId,
  id: VznArtifactId,
  /** Latest when unset. */
  version: Schema.optional(Schema.Number),
});
export type VznArtifactsReadInput = typeof VznArtifactsReadInput.Type;

export const VznArtifactsReadResult = Schema.Struct({
  artifact: Schema.NullOr(VznArtifact),
  version: Schema.Number,
  /** Null when the version is missing or too large to send. */
  content: Schema.NullOr(Schema.String),
});
export type VznArtifactsReadResult = typeof VznArtifactsReadResult.Type;

/** A version the user made: an edit by hand, a restored older version, or a new title. */
export const VznArtifactsSaveInput = Schema.Struct({
  projectId: VznArtifactProjectId,
  id: VznArtifactId,
  content: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120))),
  change: Schema.optional(Schema.Literals(["edit", "restore"])),
});
export type VznArtifactsSaveInput = typeof VznArtifactsSaveInput.Type;

export const VznArtifactsSaveResult = Schema.Struct({ version: Schema.Number });
export type VznArtifactsSaveResult = typeof VznArtifactsSaveResult.Type;

export const VznArtifactsRemoveInput = Schema.Struct({
  projectId: VznArtifactProjectId,
  id: VznArtifactId,
});
export type VznArtifactsRemoveInput = typeof VznArtifactsRemoveInput.Type;

export const VznArtifactsRemoveResult = Schema.Struct({ removed: Schema.Boolean });
export type VznArtifactsRemoveResult = typeof VznArtifactsRemoveResult.Type;

/** `window.claude.complete` from an artifact page, run on the host's own Claude sign-in. */
export const VznArtifactsCompleteInput = Schema.Struct({
  prompt: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100_000)),
});
export type VznArtifactsCompleteInput = typeof VznArtifactsCompleteInput.Type;

export const VznArtifactsCompleteResult = Schema.Struct({ text: Schema.String });
export type VznArtifactsCompleteResult = typeof VznArtifactsCompleteResult.Type;

export class VznArtifactsError extends Schema.TaggedError<VznArtifactsError>()(
  "VznArtifactsError",
  { message: Schema.String },
) {}

export const ArtifactMcpInput = Schema.Struct({
  command: Schema.Literals(["create", "update", "rewrite"]).annotate({
    description:
      "create: a new artifact. update: replace `old_str` (it must appear exactly once) with `new_str` in the latest version. rewrite: replace the whole content. update and rewrite add a version.",
  }),
  id: Schema.optional(
    Schema.String.annotate({
      description: "The artifact's id, as create returned it. Required for update and rewrite.",
    }),
  ),
  title: Schema.optional(
    Schema.String.check(Schema.isMaxLength(120)).annotate({
      description: "Short title shown on the card and in the viewer. Required for create.",
    }),
  ),
  type: Schema.optional(VznArtifactType),
  language: Schema.optional(
    Schema.String.check(Schema.isMaxLength(40)).annotate({
      description: "For type code: the language, e.g. python or tsx.",
    }),
  ),
  content: Schema.optional(
    Schema.String.annotate({ description: "The full content, for create and rewrite." }),
  ),
  file: Schema.optional(
    Schema.String.annotate({
      description:
        "Instead of `content`: an absolute path to a file you already wrote; its text becomes the content.",
    }),
  ),
  old_str: Schema.optional(Schema.String),
  new_str: Schema.optional(Schema.String),
});
export type ArtifactMcpInput = typeof ArtifactMcpInput.Type;

export const ArtifactMcpResult = Schema.Struct({
  id: Schema.String,
  version: Schema.Number,
  title: Schema.String,
  type: VznArtifactType,
  note: Schema.String,
});
export type ArtifactMcpResult = typeof ArtifactMcpResult.Type;
