import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/no-hardcoded-app-home");

describe("t3code/no-hardcoded-app-home", () => {
  rule.valid(
    "allows the server's resolved home",
    `
      import * as Path from "node:path";
      declare const vznHome: string;

      export const mods = Path.join(vznHome, "mods");
    `,
  );

  rule.valid(
    "allows other dot folders in the user's home",
    `
      import * as NodeOS from "node:os";
      import * as Path from "node:path";

      export const claude = Path.join(NodeOS.homedir(), ".claude", "agents");
      export const devHome = Path.join(NodeOS.homedir(), ".vzn-dev");
    `,
  );

  rule.valid(
    "allows a checkout's own .t3 folder",
    `
      import * as Path from "node:path";
      declare const worktreePath: string;

      export const marker = Path.join(worktreePath, ".t3");
    `,
  );

  rule.invalid(
    "reports os.homedir() joined with .vzn",
    `
      import * as NodeOS from "node:os";
      import * as Path from "node:path";

      export const mods = Path.join(NodeOS.homedir(), ".vzn", "mods");
    `,
    (output) => {
      assert.match(output, /Do not build the app's home/);
    },
  );

  rule.invalid(
    "reports a bare homedir() resolved with .t3/userdata",
    `
      import { homedir } from "node:os";
      import { resolve } from "node:path";

      export const userdata = resolve(homedir(), ".t3/userdata");
    `,
  );

  rule.invalid(
    "reports HostProcess.HomeDirectory through a binding",
    `
      import * as HostProcess from "@t3tools/shared/HostProcess";
      import * as Effect from "effect/Effect";
      import * as Path from "effect/Path";

      export const repos = Effect.gen(function* () {
        const path = yield* Path.Path;
        const home = yield* HostProcess.HomeDirectory;
        return path.join(home, ".vzn", "repos");
      });
    `,
  );

  rule.invalid(
    "reports yield* HostProcess.HomeDirectory inline",
    `
      import * as HostProcess from "@t3tools/shared/HostProcess";
      import * as Effect from "effect/Effect";
      import * as Path from "effect/Path";

      export const faces = Effect.gen(function* () {
        const { join } = yield* Path.Path;
        return join(yield* HostProcess.HomeDirectory, ".vzn");
      });
    `,
  );
});
