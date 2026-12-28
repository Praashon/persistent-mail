import { apiFetch } from "@/components/ui/client-utils";

const API = "/api/push-subscriptions";
const MARKER_KEY = "pm-push";
const SIGN_OUT_LIMIT_MS = 2_000;

export interface PushStatus {
  on: boolean;
  hideDetails: boolean;
  /** Devices of this account with push on, including this one. */
  deviceCount: number;
}

export function isPushSupported(): boolean {
  return (
    typeof Notification !== "undefined" && "serviceWorker" in navigator && "PushManager" in window
  );
}

/** Whether this device had push on when last checked. Avoids a request for everyone else. */
export function isPushMarkedOn(): boolean {
  try {
    return localStorage.getItem(MARKER_KEY) === "on";
  } catch {
    return false;
  }
}

function markPush(on: boolean): void {
  try {
    if (on) {
      localStorage.setItem(MARKER_KEY, "on");
    } else {
      localStorage.removeItem(MARKER_KEY);
    }
  } catch {
    // Storage unavailable: a duplicate notification is the worst outcome.
  }
}

export function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** The server lists devices by this hash, so push addresses never travel back to a browser. */
export async function hashEndpoint(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) {
    return null;
  }
  const registration = await navigator.serviceWorker.getRegistration("/inboxes");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

async function register(subscription: PushSubscription, hideDetails: boolean): Promise<void> {
  const { endpoint, keys } = subscription.toJSON();
  await apiFetch(API, {
    method: "POST",
    body: JSON.stringify({
      endpoint,
      keys: { p256dh: keys?.p256dh, auth: keys?.auth },
      hideDetails,
    }),
  });
}

/** Compares this browser with the server, which is what decides whether push really is on. */
export async function checkPush(): Promise<PushStatus> {
  const [subscription, { devices }] = await Promise.all([
    currentSubscription(),
    apiFetch<{ devices: { id: string; hideDetails: boolean }[] }>(API),
  ]);
  const id = subscription ? await hashEndpoint(subscription.endpoint) : null;
  const device = devices.find((item) => item.id === id);
  if (subscription && !device) {
    // Turned off from another device, or removed after it expired.
    await subscription.unsubscribe().catch(() => false);
  }
  markPush(Boolean(device));
  return {
    on: Boolean(device),
    hideDetails: device?.hideDetails ?? false,
    deviceCount: devices.length,
  };
}

/** Turns push on for this device. Call from a click, because it may ask for permission. */
export async function turnOnPush(
  publicKey: string,
  hideDetails: boolean,
): Promise<NotificationPermission> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return permission;
  }
  await navigator.serviceWorker.register("/notify-sw.js", { scope: "/inboxes" });
  const { pushManager } = await navigator.serviceWorker.ready;
  // A leftover subscription may belong to an older server key, so always start fresh.
  await turnOffPush();
  const subscription = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeBase64Url(publicKey),
  });
  try {
    await register(subscription, hideDetails);
  } catch (error) {
    await subscription.unsubscribe().catch(() => false);
    throw error;
  }
  markPush(true);
  return permission;
}

export async function setPushHideDetails(hideDetails: boolean): Promise<void> {
  const subscription = await currentSubscription();
  if (subscription) {
    await register(subscription, hideDetails);
  }
}

/** Either step alone stops notifications here, so this fails only when both do. */
export async function turnOffPush(): Promise<void> {
  const subscription = await currentSubscription();
  if (subscription) {
    const { endpoint } = subscription;
    const unsubscribed = await subscription.unsubscribe().catch(() => false);
    try {
      await apiFetch(API, { method: "DELETE", body: JSON.stringify({ endpoint }) });
    } catch (error) {
      if (!unsubscribed) {
        throw error;
      }
    }
  }
  markPush(false);
}

export async function turnOffPushEverywhere(): Promise<void> {
  await apiFetch(API, { method: "DELETE", body: JSON.stringify({ all: true }) });
  await (await currentSubscription())?.unsubscribe().catch(() => false);
  markPush(false);
}

/** Best effort and time-limited: signing out must never wait on the network. */
export async function turnOffPushForSignOut(): Promise<void> {
  await Promise.race([
    turnOffPush().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, SIGN_OUT_LIMIT_MS)),
  ]);
}
