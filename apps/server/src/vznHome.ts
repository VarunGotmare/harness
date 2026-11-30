import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { resolveBaseDir } from "./os-jank.ts";

/**
 * The server's resolved home (ServerConfig.baseDir: --home-dir, T3CODE_HOME, else ~/.vzn).
 * cli/server.ts provides it, so a dev or test server never touches the installed app's ~/.vzn.
 */
export const VznHomeDirectory = Context.Reference<string | undefined>(
  "@t3tools/server/VznHomeDirectory",
  { defaultValue: () => undefined },
);

/** VZN's own folder for mods, artifacts, faces, connectors and cloned repositories. */
export const vznHomeDirectory = Effect.gen(function* () {
  const configured = yield* VznHomeDirectory;
  if (configured !== undefined) return configured;
  // Outside a server (tests, one-off CLI calls) still honour T3CODE_HOME before ~/.vzn.
  return yield* resolveBaseDir((yield* HostProcess.Environment).T3CODE_HOME);
});

/** True when the home is the installed app's default ~/.vzn, whose existing layout must not move. */
export const isDefaultVznHome = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = path.resolve(yield* vznHomeDirectory);
  return home === path.resolve(path.join(yield* HostProcess.HomeDirectory, ".vzn"));
});

/**
 * The web app clones "Add repository" picks into `~/.vzn/repos/<owner>/<name>`. Point that at this
 * server's home, so a dev copy clones into its own home; with the default home it is unchanged.
 */
export const resolveVznHomeShorthand = Effect.fnUntraced(function* (raw: string) {
  const match = /^~[/\\]\.vzn(?=$|[/\\])/u.exec(raw);
  if (match === null) return raw;
  const path = yield* Path.Path;
  const rest = raw.slice(match[0].length).replace(/^[/\\]+/u, "");
  const home = yield* vznHomeDirectory;
  return rest.length === 0 ? home : path.join(home, rest);
});
