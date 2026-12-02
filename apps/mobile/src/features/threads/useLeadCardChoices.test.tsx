import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ thread: null as unknown }));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { quietThreadAtom: () => state.thread },
}));

import { useLeadCardChoices } from "./useLeadCardChoices";

it("finds the choice on a card however its fence is written", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  state.thread = Atom.make({
    projection: {
      messages: [{ id: "card-choice:0:1:n:reply", role: "user", runId: null, text: "I tapped No" }],
      runs: [],
      visibleTurnItems: [],
    },
  });
  const body = '{"type":"needs_you","question":"Go?","options":["Yes","No"]}';
  const source = { threadId: ThreadId.make("t"), messageId: "reply" };
  let seen: ReturnType<typeof useLeadCardChoices> | undefined;
  function Reply({ markdown }: { readonly markdown: string }) {
    seen = useLeadCardChoices(markdown, EnvironmentId.make("env"), source);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  for (const [markdown, found] of [
    [`~~~vzn-card\n${body}\n~~~`, true],
    [`\`\`\`vzn-card\n${body}\n\`\`\``, true],
    ["No card here", false],
  ] as const) {
    act(() =>
      root.render(
        <RegistryContext.Provider value={AtomRegistry.make()}>
          <Reply markdown={markdown} />
        </RegistryContext.Provider>,
      ),
    );
    expect(seen?.choices.get(0), markdown).toBe(found ? 1 : undefined);
    expect(seen?.sent.map(({ text }) => text)).toEqual(found ? ["I tapped No"] : []);
  }
});
