// @effect-diagnostics globalTimers:off -- A plain Node child; the poll runs outside any Effect fiber.
import { loadWindowsForegroundApi } from "../electron/WindowsForeground.ts";
import { WINDOWS_MODIFIER_PAIR_VIRTUAL_KEYS } from "../snapShot/snapShot.ts";
import { openKeyboardActivity } from "../snapShot/windowsKeyboardActivity.ts";

const POLL_INTERVAL_MS = 30;
const VK_RMENU = 0xa5;
const MODIFIER_VIRTUAL_KEYS = new Set([
  0x10,
  0x11,
  0x12,
  0xff,
  ...Object.values(WINDOWS_MODIFIER_PAIR_VIRTUAL_KEYS).flat(),
]);

// Reports Right Alt going down and up, and any other key typed while it is down.
async function poll() {
  const api = await loadWindowsForegroundApi();
  const drainTyping = await openKeyboardActivity(MODIFIER_VIRTUAL_KEYS);
  let down = false;
  process.send?.("ready");
  const timer = setInterval(() => {
    const typed = drainTyping();
    const now = api.isKeyDown(VK_RMENU);
    try {
      if (now && !down) process.send?.("down");
      if (typed && (now || down)) process.send?.("typed");
      if (!now && down) process.send?.("up");
    } catch {}
    down = now;
  }, POLL_INTERVAL_MS);
  const shutdown = () => {
    clearInterval(timer);
    process.exit(0);
  };
  process.once("disconnect", shutdown);
  process.once("SIGTERM", shutdown);
}

void poll().catch(() => process.exit(1));
