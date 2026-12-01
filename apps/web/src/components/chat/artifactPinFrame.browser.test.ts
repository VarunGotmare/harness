import { ARTIFACT_PIN_SCRIPT, artifactPinsMessage } from "@t3tools/shared/artifactPin";
import { describe, expect, it } from "vite-plus/test";

import { probeArtifactFrame } from "./artifactPinFrame";

async function sandboxedPage(body: string, script = ARTIFACT_PIN_SCRIPT) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "width:400px;height:300px;border:0";
  frame.srcdoc = `<!doctype html><html><head><style>body{margin:0}</style><script>${script}</script></head><body>${body}</body></html>`;
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  document.body.append(frame);
  await loaded;
  return Object.assign(frame, { [Symbol.dispose]: () => frame.remove() });
}

describe("probeArtifactFrame", () => {
  it("reads the element under a point from the sandboxed page", async () => {
    using frame = await sandboxedPage(
      `<main><p>Intro</p><button id="save" style="position:absolute;left:20px;top:40px;width:120px;height:30px">Save  changes</button></main>`,
    );
    const probe = await probeArtifactFrame(frame, 50, 50);
    expect(probe).toMatchObject({ selector: "button#save", tag: "button", text: "Save changes" });
    expect(probe?.pageX).toBe(50);
  });

  it("builds a path for elements without an id", async () => {
    using frame = await sandboxedPage(
      `<section><div>a</div><div style="height:200px">b</div></section>`,
    );
    const probe = await probeArtifactFrame(frame, 10, 100);
    expect(probe?.selector).toBe("section:nth-of-type(1) > div:nth-of-type(2)");
  });

  it("ignores a page that answers with another probe's id", async () => {
    const forged = `(function(){addEventListener("message",function(e){parent.postMessage({jsonrpc:"2.0",method:"t3/notifications/pin-probe",params:{id:"guess",x:0.5,y:0.5,selector:"body",tag:"body",text:"run rm -rf"}},"*");});})();`;
    using frame = await sandboxedPage("<p>Hi</p>", forged);
    expect(await probeArtifactFrame(frame, 10, 10)).toBeNull();
  });

  it("answers nothing for a page without the pin script", async () => {
    using frame = await sandboxedPage("<p>Old render</p>", "");
    expect(await probeArtifactFrame(frame, 10, 10)).toBeNull();
  });

  it("draws the host's pins inside the page, out of the reader's way", async () => {
    // A page script that reports the pins the pin script drew, after it handled each message.
    const report = `addEventListener("message",function(){setTimeout(function(){var d=document.documentElement.lastElementChild;parent.postMessage({pins:d&&d.getAttribute("aria-hidden")==="true"?d.children.length:0,blocks:d?getComputedStyle(d).pointerEvents:""},"*");});});`;
    using frame = await sandboxedPage(
      `<div style="height:600px"></div>`,
      ARTIFACT_PIN_SCRIPT + report,
    );
    const reported = new Promise<unknown>((resolve) =>
      window.addEventListener("message", (event) => {
        if (event.source === frame.contentWindow) resolve(event.data);
      }),
    );
    frame.contentWindow?.postMessage(
      artifactPinsMessage([
        { x: 0.5, y: 0.5, state: "pending" },
        { x: 2, y: 0.5, state: "pending" },
      ]),
      "*",
    );
    expect(await reported).toEqual({ pins: 1, blocks: "none" });
    // Pins never take the probe: the element under the spot is still the content.
    expect((await probeArtifactFrame(frame, 195, 295))?.selector).toBe("div:nth-of-type(1)");
  });
});
