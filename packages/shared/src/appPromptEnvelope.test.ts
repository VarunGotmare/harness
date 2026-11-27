import { describe, expect, it } from "vite-plus/test";

import { unwrapAppPrompt } from "./appPromptEnvelope.ts";

describe("unwrapAppPrompt", () => {
  it("leaves ordinary text alone", () => {
    expect(unwrapAppPrompt("fix the <b> tag in header.tsx")).toBeNull();
  });

  it("gives the triggering message inside a project wake", () => {
    expect(
      unwrapAppPrompt(
        `<wake reason="mention" current-time="x"> <project id="chan_1" type="project"> <message from="human">older</message><message trigger="true" from="human">Can u run a sync rn &amp; report</message> </project> </wake>`,
      ),
    ).toBe("Can u run a sync rn & report");
  });

  it("skips attachments and context blocks ahead of the envelope", () => {
    expect(
      unwrapAppPrompt(
        `@"/Users/a/.claude/uploads/1/clip.mp4" <session-context nonce="n">Project rules</session-context>\n<wake><project id="p"><message trigger="true">build all of it</message></project></wake>`,
      ),
    ).toBe("build all of it");
  });

  it("prefers the person's quoted words in a relay, then the note", () => {
    expect(
      unwrapAppPrompt(
        `<coordinator-relay><relay from="coordinator"><cited author="user">sort the sidebar</cited><note>Queue it.</note></relay></coordinator-relay>`,
      ),
    ).toBe("sort the sidebar");
    expect(
      unwrapAppPrompt(
        `<coordinator-relay><relay from="coordinator"><note>Treat it as the target design.</note></relay></coordinator-relay>`,
      ),
    ).toBe("Treat it as the target design.");
  });

  it("drops leading attachment paths from a plain prompt", () => {
    expect(unwrapAppPrompt(`@"/Users/a/HANDOFF.md" continue from this handoff`)).toBe(
      "continue from this handoff",
    );
  });
});
