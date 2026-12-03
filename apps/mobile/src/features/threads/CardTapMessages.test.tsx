import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { CardTapMessages } from "./CardTapMessages";

vi.mock("gt-react-native", () => ({ useGT: () => (text: string) => text }));
vi.mock("react-native", () => ({
  Pressable: (props: {
    readonly children: ReactNode;
    readonly onPress: () => void;
    readonly accessibilityState: { readonly expanded: boolean };
  }) => (
    <button type="button" aria-expanded={props.accessibilityState.expanded} onClick={props.onPress}>
      {props.children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children: ReactNode }) => <p>{children}</p>,
}));

it("shows each message a card's taps sent, two equal ones included", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const errors = vi.spyOn(console, "error");
  using _globals = {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      errors.mockRestore();
    },
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  act(() => root.render(<CardTapMessages sent={[]} />));
  expect(container.textContent).toBe("");

  const sent = [
    { messageId: "one", text: "I tapped Yes" },
    { messageId: "two", text: "I tapped Yes" },
  ];
  act(() => root.render(<CardTapMessages sent={sent} />));
  const button = () => container.querySelector("button")!;
  expect(button().textContent).toBe("Show message");
  expect(container.textContent).not.toContain("I tapped");
  act(() => button().click());
  expect(button().getAttribute("aria-expanded")).toBe("true");
  expect(container.textContent).toBe("Hide messageI tapped YesI tapped Yes");
  // Equal texts must not share a React key.
  expect(errors).not.toHaveBeenCalled();
  act(() => button().click());
  expect(container.textContent).toBe("Show message");
});
