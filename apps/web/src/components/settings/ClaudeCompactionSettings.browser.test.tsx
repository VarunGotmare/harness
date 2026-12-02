import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import { EnvironmentId, ServerConfig, type ServerClaudeCompaction } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "../../index.css";
import type { EnvironmentPresentation } from "../../state/environments";

const environmentId = EnvironmentId.make("compaction-settings");
const state = vi.hoisted(() => ({
  compaction: undefined as unknown,
  settings: {} as Record<string, unknown>,
  update: vi.fn<(patch: Record<string, unknown>) => void>(),
}));
const decodeConfig = Schema.decodeSync(ServerConfig);
const config = () =>
  decodeConfig({
    environment: {
      environmentId,
      label: "Desk",
      platform: { os: "linux", arch: "x64" },
      serverVersion: "1.0.0",
      orchestrationProtocolVersion: 2,
      capabilities: {},
    },
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["browser-session-cookie"],
      sessionCookieName: "t3_session",
    },
    cwd: "/workspace",
    keybindingsConfigPath: "/workspace/keybindings.json",
    keybindings: [],
    issues: [],
    providers: [],
    availableEditors: [],
    observability: {
      logsDirectoryPath: "/workspace/logs",
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
    },
    settings: state.settings,
  });
const environment = (): EnvironmentPresentation => ({
  environmentId,
  label: "Desk",
  displayUrl: "http://localhost:12345",
  relayManaged: false,
  entry: {
    target: new PrimaryConnectionTarget({
      environmentId,
      label: "Desk",
      httpBaseUrl: "http://localhost:12345",
      wsBaseUrl: "ws://localhost:12345/ws",
    }),
    profile: Option.none(),
    enabled: true,
  },
  connection: { phase: "connected", error: null, traceId: null },
  refusedRouteIds: [],
  serverConfig: config(),
});

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: () => ({
    isReady: true,
    networkStatus: "online" as const,
    environments: [environment()],
    presentationById: new Map(),
  }),
  useEnvironmentProviders: (() =>
    new Map([
      [environmentId, [{ enabled: true, claudeCompaction: state.compaction }]],
    ])) as unknown as (typeof import("../../state/environments"))["useEnvironmentProviders"],
  usePrimaryEnvironmentId: () => environmentId,
  usePrimaryEnvironment: () => environment(),
  readEnvironment: () => environment(),
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  useEnvironmentsWithScope: () => new Set([environmentId]),
}));
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
  useServerConfigs: () => new Map([[environmentId, config()]]),
}));
vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useUpdateScopedSettings: () => state.update,
}));

import { ClaudeCompactionSettings } from "./ClaudeCompactionSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";

const show = (
  compaction: ServerClaudeCompaction | undefined,
  settings: Record<string, unknown> = {},
) => {
  state.compaction = compaction;
  state.settings = settings;
  state.update.mockClear();
  return render(
    <SettingsScopeProvider search={{}} onChange={() => {}}>
      <ClaudeCompactionSettings />
    </SettingsScopeProvider>,
    { router: "/settings/providers" },
  );
};

it("shows one slider per chat type, each at 600K by default", async () => {
  await using screen = await show({ kind: "default" });
  for (const name of ["Normal chats", "Space main chats", "Crew task threads"]) {
    await expect
      .element(screen.getByRole("slider", { name }))
      .toHaveAttribute("aria-valuetext", "600K");
  }
  expect(screen.container.querySelector("#when-to-compact")).not.toBeNull();
  expect(screen.container.querySelector("button[aria-label^='Reset']")).toBeNull();
});

it("saves a keyboard change to that chat type only", async () => {
  await using screen = await show({ kind: "default" });
  screen.getByRole("slider", { name: "Space main chats" }).element().focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(state.update.mock.calls).toEqual([[{ claudeCompactSpaceAt: 650_000 }]]);
});

it("resets a set slider to the default", async () => {
  await using screen = await show({ kind: "default" }, { claudeCompactDelegatedAt: 200_000 });
  await expect
    .element(screen.getByRole("slider", { name: "Crew task threads" }))
    .toHaveAttribute("aria-valuetext", "200K");
  await screen.getByRole("button", { name: "Reset Crew task threads to default" }).click();
  expect(state.update.mock.calls).toEqual([[{ claudeCompactDelegatedAt: null }]]);
});

it("says what the user's Claude settings decide instead of a false 600K", async () => {
  await using screen = await show({ kind: "perModel" });
  const slider = screen.getByRole("slider", { name: "Normal chats" });
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Varies");
  await expect.element(slider).toHaveAttribute("data-unset");
  await expect
    .element(
      screen
        .getByText("Your Claude settings set this per model until you move the slider.")
        .first(),
    )
    .toBeVisible();
});

it("turns the sliders off when auto-compaction is off", async () => {
  await using screen = await show({ kind: "off" }, { claudeCompactNormalAt: 200_000 });
  await expect.element(screen.getByRole("slider", { name: "Normal chats" })).toBeDisabled();
});

it("hides the section when no Claude provider reports it", async () => {
  await using screen = await show(undefined);
  expect(screen.container.querySelector("#when-to-compact")).toBeNull();
});
