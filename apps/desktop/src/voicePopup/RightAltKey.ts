// @effect-diagnostics nodeBuiltinImport:off -- This platform boundary spawns the native modifier-key poller with Node.
// @effect-diagnostics globalTimers:off -- The poller shutdown watchdog runs outside any Effect fiber.
import * as NodeChildProcess from "node:child_process";

import type { RightAltKeyEvent } from "./rightAltGesture.ts";

// CoreGraphics registers osascript as a foreground app; go background-only first to avoid a Dock tile.
// 0x40 is the right Option key's device flag. A key typed while it is down is reported, so
// Option shortcuts and special characters never count as a tap.
const MAC_POLLER_SCRIPT = `
ObjC.import("AppKit");
$.NSApplication.sharedApplication.setActivationPolicy($.NSApplicationActivationPolicyProhibited);
ObjC.import("CoreGraphics");
ObjC.import("unistd");
function run() {
  const RIGHT_OPTION = 0x40;
  const keyDowns = () => $.CGEventSourceCounterForEventType(0, $.kCGEventKeyDown);
  let down = false;
  let seen = keyDowns();
  console.log("ready");
  while ($.getppid() !== 1) {
    const now = ($.CGEventSourceFlagsState(0) & RIGHT_OPTION) !== 0;
    const count = keyDowns();
    if (now && !down) console.log("down");
    if (count !== seen && (now || down)) console.log("typed");
    if (!now && down) console.log("up");
    seen = count;
    down = now;
    delay(0.03);
  }
  return "orphaned";
}`;

const KEY_EVENTS = new Set<string>(["down", "up", "typed"]);

/** Watches Right Alt (Right Option on Mac) system-wide; resolves to a stop function once ready. */
export function startRightAltWatcher(input: {
  readonly platform: NodeJS.Platform;
  /** Path of the bundled RightAltWorker.cjs, used on Windows. */
  readonly workerPath: string;
  readonly onKey: (event: RightAltKeyEvent) => void;
  readonly onFailure: (error: Error) => void;
}): Promise<() => void> {
  if (input.platform !== "darwin" && input.platform !== "win32") {
    return Promise.reject(new Error("Right Alt shortcut is only available on macOS and Windows"));
  }
  const child =
    input.platform === "darwin"
      ? NodeChildProcess.spawn(
          "/usr/bin/osascript",
          ["-l", "JavaScript", "-e", MAC_POLLER_SCRIPT],
          {
            stdio: ["ignore", "ignore", "pipe"],
          },
        )
      : NodeChildProcess.fork(input.workerPath, [], {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
          execArgv: [],
          stdio: ["ignore", "ignore", "inherit", "ipc"],
        });

  return new Promise((resolve, reject) => {
    let settled = false;
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      child.kill();
      const forceKill = setTimeout(() => child.kill("SIGKILL"), 1_000);
      forceKill.unref?.();
      child.once("exit", () => clearTimeout(forceKill));
    };
    const fail = (error: Error) => {
      if (stopped) return;
      stop();
      if (settled) {
        input.onFailure(error);
        return;
      }
      settled = true;
      reject(error);
    };
    const onLine = (line: string) => {
      if (line === "ready" && !settled) {
        settled = true;
        resolve(stop);
        return;
      }
      if (!settled || stopped || !KEY_EVENTS.has(line)) return;
      try {
        input.onKey(line as RightAltKeyEvent);
      } catch {}
    };
    if (input.platform === "darwin") {
      let buffered = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        buffered += chunk.toString();
        const lines = buffered.split("\n");
        buffered = lines.pop() ?? "";
        for (const line of lines) onLine(line.trim());
      });
    } else {
      child.on("message", (message) => {
        if (typeof message === "string") onLine(message);
      });
    }
    child.once("error", fail);
    child.once("exit", (code) => fail(new Error(`Right Alt watcher exited with code ${code}`)));
  });
}
