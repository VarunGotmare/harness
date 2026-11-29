import type { VznPushSubscription } from "@t3tools/contracts";

import { isElectron } from "../../../env";

const SERVICE_WORKER_URL = "/vzn-sw.js";

/** Web Push needs a secure origin, a service worker, and (on iPhone) VZN added to the home screen. */
export function webPushSupport():
  | "supported"
  | "needs-home-screen"
  | "needs-https"
  | "unsupported" {
  if (isElectron || typeof window === "undefined") return "unsupported";
  if (!window.isSecureContext) return "needs-https";
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
    return "supported";
  }
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return appleMobile && !isInstalledApp() ? "needs-home-screen" : "unsupported";
}

function isInstalledApp(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (webPushSupport() !== "supported") return null;
  const registration = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_URL);
  return (await registration?.pushManager.getSubscription()) ?? null;
}

const keyBytes = (base64Url: string) => {
  const binary = atob(base64Url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

/** Asks for permission and subscribes this browser to the host's VAPID key. */
export async function subscribeToPush(publicKey: string): Promise<VznPushSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notifications are blocked. Allow them for VZN in your phone's settings.");
  }
  const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL);
  await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }));
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    throw new Error("This browser did not return a push subscription.");
  }
  return { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } };
}

const PLATFORMS = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Mac/, "Mac"],
  [/Windows/, "Windows"],
  [/./, "Web"],
] as const;

/** A platform name the host lists beside each subscribed device. */
export function deviceLabel(): string {
  return PLATFORMS.find(([pattern]) => pattern.test(navigator.userAgent))?.[1] ?? "";
}
