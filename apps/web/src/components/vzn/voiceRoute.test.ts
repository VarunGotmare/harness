import { describe, expect, it } from "vite-plus/test";

import { resolveVoiceRoute, type VoiceRouteCatalog } from "./voiceRoute";

const catalog: VoiceRouteCatalog = {
  spaces: [{ key: "s1", name: "habit-tracker" }],
  projects: [
    { key: "p1", name: "habit-tracker" },
    { key: "p2", name: "server" },
    { key: "p3", name: "pxl util" },
  ],
  chats: [
    { key: "c1", name: "Fix Safari export button" },
    { key: "c2", name: "Notes" },
  ],
  agents: [
    { name: "scout", label: "Scout" },
    { name: "forge", label: "Forge" },
  ],
};

const route = (text: string) => resolveVoiceRoute(text, catalog);

describe("resolveVoiceRoute", () => {
  it("starts a new chat with no project when nothing is named", () => {
    expect(route("what's the weather like in Mumbai")).toEqual({
      target: { kind: "new-chat" },
      agent: null,
      prompt: "what's the weather like in Mumbai",
    });
  });

  it("sends to a Space and an agent, and takes the routing words out", () => {
    const result = route("Ask Scout in the habit-tracker space to add a weekly streak chart");
    expect(result.target).toEqual({ kind: "space", key: "s1", name: "habit-tracker" });
    expect(result.agent?.name).toBe("scout");
    expect(result.prompt).toBe("Add a weekly streak chart");
  });

  it("prefers the Space over its same-named project unless the project is named", () => {
    expect(route("in habit tracker, add dark mode").target).toMatchObject({ kind: "space" });
    expect(route("in the habit tracker project add dark mode").target).toMatchObject({
      kind: "project",
      key: "p1",
    });
  });

  it("matches a project by its spoken name", () => {
    const result = route("In pxl util, bump the version to 0.4.0");
    expect(result.target).toEqual({ kind: "project", key: "p3", name: "pxl util" });
    expect(result.prompt).toBe("Bump the version to 0.4.0");
  });

  it("continues an existing chat by its title", () => {
    const result = route("in the fix safari export button chat, try the blob URL approach");
    expect(result.target).toMatchObject({ kind: "chat", key: "c1" });
    expect(result.prompt).toBe("Try the blob URL approach");
  });

  it("does not match one-word chat titles by accident", () => {
    expect(route("take notes on this meeting").target).toEqual({ kind: "new-chat" });
  });

  it("hands work to an agent with no place named", () => {
    const result = route("@forge write a script that renames my photos");
    expect(result.target).toEqual({ kind: "new-chat" });
    expect(result.agent?.name).toBe("forge");
    expect(result.prompt).toBe("Write a script that renames my photos");
  });

  it("ignores an agent name used as an everyday word", () => {
    expect(route("scout the web for a good icon set").agent).toBeNull();
    expect(route("forge a new logo idea").agent).toBeNull();
  });

  it("accepts '<agent> should' phrasing", () => {
    const result = route("Forge should run the tests in server");
    expect(result.agent?.name).toBe("forge");
    expect(result.target).toMatchObject({ kind: "project", key: "p2" });
    expect(result.prompt).toBe("Run the tests");
  });

  it("keeps the whole prompt if stripping would leave almost nothing", () => {
    expect(route("in habit-tracker").prompt).toBe("in habit-tracker");
  });

  it("treats a bare name as part of the request, not the destination", () => {
    const text = "Open my second brain and send a random link there";
    const result = resolveVoiceRoute(text, {
      ...catalog,
      projects: [{ key: "p4", name: "second_brain" }],
      spaces: [{ key: "s2", name: "second_brain" }],
    });
    expect(result.target).toEqual({ kind: "new-chat" });
    expect(result.prompt).toBe(text);
  });

  it("keeps a destination named mid-sentence in the words when cutting it would break them", () => {
    const result = route("summarize what changed in server and post it as a note");
    expect(result.target).toMatchObject({ kind: "project", key: "p2" });
    expect(result.prompt).toBe("summarize what changed in server and post it as a note");
  });

  it("routes by a leading label", () => {
    const result = route("server: run the migrations");
    expect(result.target).toMatchObject({ kind: "project", key: "p2" });
    expect(result.prompt).toBe("Run the migrations");
  });
});
