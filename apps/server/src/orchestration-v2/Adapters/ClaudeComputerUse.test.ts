import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { assert, describe, it } from "@effect/vitest";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import { claudeRuntimeQueryPolicyForRuntimePolicy } from "./ClaudeAdapterV2.ts";
import {
  claudeComputerUse,
  computerUseAllowedInPermissionMode,
  computerUseServerConfig,
} from "./ClaudeComputerUse.ts";

const TOOL = "mcp__vzn-computer__computer";

function session() {
  const { hooks } = claudeComputerUse({ type: "stdio", command: "node", args: ["main.js"] });
  const pre = hooks.PreToolUse[0]!.hooks[0]! as HookCallback;
  const post = hooks.PostToolUse[0]!.hooks[0]! as HookCallback;
  const base = { session_id: "s", transcript_path: "/t.jsonl", cwd: "/w" };
  const options = { signal: new AbortController().signal };
  return {
    before: async (id: string, action: string) =>
      JSON.stringify(
        await pre(
          {
            ...base,
            hook_event_name: "PreToolUse",
            tool_name: TOOL,
            tool_input: { action },
            tool_use_id: id,
          },
          id,
          options,
        ),
      ),
    ran: (id: string, action: string) =>
      post(
        {
          ...base,
          hook_event_name: "PostToolUse",
          tool_name: TOOL,
          tool_input: { action },
          tool_response: {},
          tool_use_id: id,
        },
        id,
        options,
      ),
  };
}

const ASK = '"permissionDecision":"ask"';
const NO_DECISION = "{}";

describe("Claude computer use approval", () => {
  it("still asks before the first click after a screenshot ran", async () => {
    const hooks = session();
    assert.equal(await hooks.before("shot", "get_screenshot"), NO_DECISION);
    await hooks.ran("shot", "get_screenshot");
    assert.include(await hooks.before("click", "left_click"), ASK);
  });

  it("leaves later actions to the thread's permission mode once the user approved one", async () => {
    const hooks = session();
    assert.include(await hooks.before("click-1", "left_click"), ASK);
    await hooks.ran("click-1", "left_click");
    assert.equal(await hooks.before("click-2", "type"), NO_DECISION);
  });

  it("keeps asking while no asked action has run", async () => {
    const hooks = session();
    assert.include(await hooks.before("click-1", "left_click"), ASK);
    // Denied: Claude never runs it, so no PostToolUse arrives.
    assert.include(await hooks.before("click-2", "left_click"), ASK);
  });

  it("never answers allow, which would override the thread's permission mode", async () => {
    const hooks = session();
    const answers = [
      await hooks.before("shot", "get_screenshot"),
      await hooks.before("click", "left_click"),
    ];
    await hooks.ran("click", "left_click");
    answers.push(await hooks.before("key", "key"));
    for (const answer of answers) assert.notInclude(answer, '"allow"');
  });

  it("is left out of plan and read-only threads", () => {
    const policy = (
      input: Partial<Parameters<typeof ProviderAdapter.ProviderAdapterV2RuntimePolicy.make>[0]>,
    ) =>
      claudeRuntimeQueryPolicyForRuntimePolicy(
        ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: "/workspace",
          ...input,
        }),
      ).permissionMode;
    assert.isFalse(computerUseAllowedInPermissionMode(policy({ interactionMode: "plan" })));
    assert.isFalse(
      computerUseAllowedInPermissionMode(
        policy({
          approvalPolicy: "never",
          sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
        }),
      ),
    );
    for (const runtimeMode of [
      "approval-required",
      "auto-accept-edits",
      "auto",
      "full-access",
    ] as const) {
      assert.isTrue(computerUseAllowedInPermissionMode(policy({ runtimeMode })), runtimeMode);
    }
  });
});

describe("Claude computer use server", () => {
  it("runs the locked package with VZN's own Node, never npx", () => {
    const server = computerUseServerConfig(
      "/Applications/VZN.app/Contents/MacOS/VZN",
      (specifier) => {
        assert.equal(specifier, "computer-use-mcp/package.json");
        return "/app/node_modules/computer-use-mcp/package.json";
      },
    );
    assert.deepEqual(server, {
      type: "stdio",
      command: "/Applications/VZN.app/Contents/MacOS/VZN",
      args: ["/app/node_modules/computer-use-mcp/dist/main.js"],
      env: { ELECTRON_RUN_AS_NODE: "1" },
    });
  });

  it("finds the package this build installed", () => {
    const server = computerUseServerConfig(process.execPath);
    assert.isDefined(server);
    assert.include(JSON.stringify(server), "computer-use-mcp");
    assert.notInclude(JSON.stringify(server), "npx");
  });

  it("is absent when the build lacks the package", () => {
    assert.isUndefined(
      computerUseServerConfig(process.execPath, () => {
        throw new Error("Cannot find module 'computer-use-mcp/package.json'");
      }),
    );
  });
});
