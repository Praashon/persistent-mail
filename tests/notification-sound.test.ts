import {
  playChime,
  readAlertPreferences,
  saveAlertPreferences,
  showBrowserNotification,
  trackNewMessages,
} from "@/components/inbox/notification-sound";
import type { MessageSummary } from "@/lib/services/inboxes";
import { afterEach, describe, expect, it, vi } from "vitest";

const message = (id: string, minute: number) =>
  ({
    id,
    receivedAt: `2026-12-28T10:${String(minute).padStart(2, "0")}:00.000Z`,
  }) as MessageSummary;
const ids = (messages: MessageSummary[]) => messages.map((m) => m.id);

afterEach(() => vi.unstubAllGlobals());

describe("trackNewMessages", () => {
  const first = trackNewMessages(null, "inbox-a", [message("b", 2), message("a", 1)]).seen;

  it("reports only messages that arrived since the previous check", () => {
    const next = trackNewMessages(first, "inbox-a", [message("c", 3), message("b", 2)]);
    expect(ids(next.arrived)).toEqual(["c"]);
    expect(trackNewMessages(next.seen, "inbox-a", [message("c", 3)]).arrived).toEqual([]);
  });

  it("stays quiet on the first load and after switching inboxes", () => {
    expect(trackNewMessages(null, "inbox-a", [message("a", 1)]).arrived).toEqual([]);
    expect(trackNewMessages(first, "inbox-b", [message("z", 9)]).arrived).toEqual([]);
  });

  it("does not mistake an older message for new mail after a delete", () => {
    const afterDelete = trackNewMessages(first, "inbox-a", [message("a", 1), message("old", 0)]);
    expect(afterDelete.arrived).toEqual([]);
    // Still quiet once everything newer is gone, and still alert to real mail.
    const emptied = trackNewMessages(afterDelete.seen, "inbox-a", []);
    expect(trackNewMessages(emptied.seen, "inbox-a", [message("old", 0)]).arrived).toEqual([]);
    expect(ids(trackNewMessages(emptied.seen, "inbox-a", [message("new", 5)]).arrived)).toEqual([
      "new",
    ]);
  });

  it("reports the first message in an inbox that was empty", () => {
    const empty = trackNewMessages(null, "inbox-a", []).seen;
    expect(ids(trackNewMessages(empty, "inbox-a", [message("a", 1)]).arrived)).toEqual(["a"]);
  });
});

describe("alert preferences", () => {
  it("are off by default, persist, and survive blocked storage", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
    expect(readAlertPreferences()).toEqual({ sound: false, browser: false });
    saveAlertPreferences({ sound: true, browser: false });
    expect(readAlertPreferences()).toEqual({ sound: true, browser: false });
    expect([...store.keys()]).toEqual(["pm-notify-sound", "pm-notify-browser"]);

    vi.stubGlobal("localStorage", undefined);
    expect(() => saveAlertPreferences({ sound: true, browser: true })).not.toThrow();
    expect(readAlertPreferences()).toEqual({ sound: false, browser: false });
  });
});

describe("showBrowserNotification", () => {
  const details = { body: "Subject", tag: "m1" };

  it("creates a page notification where the browser allows it", async () => {
    const create = vi.fn();
    vi.stubGlobal("Notification", Object.assign(create, { permission: "granted" }));
    await showBrowserNotification("Sender", details);
    expect(create).toHaveBeenCalledExactlyOnceWith("Sender", { ...details, icon: "/icon-192.png" });
  });

  it("falls back to the service worker when the constructor is refused (Chrome on Android)", async () => {
    const showNotification = vi.fn();
    const register = vi.fn();
    const refuse = vi.fn(() => {
      throw new TypeError("Illegal constructor");
    });
    vi.stubGlobal("Notification", Object.assign(refuse, { permission: "granted" }));
    vi.stubGlobal("navigator", {
      serviceWorker: { register, ready: Promise.resolve({ showNotification }) },
    });
    await showBrowserNotification("Sender", details);
    expect(register).toHaveBeenCalledWith("/notify-sw.js", { scope: "/inboxes" });
    expect(showNotification).toHaveBeenCalledWith("Sender", { ...details, icon: "/icon-192.png" });
  });

  it("does nothing without permission or support", async () => {
    const create = vi.fn();
    vi.stubGlobal("Notification", Object.assign(create, { permission: "denied" }));
    await showBrowserNotification("Sender", details);
    vi.stubGlobal("Notification", undefined);
    await showBrowserNotification("Sender", details);
    expect(create).not.toHaveBeenCalled();
  });
});

describe("playChime", () => {
  it("never throws when audio is unsupported", () => {
    vi.stubGlobal("AudioContext", undefined);
    expect(() => playChime()).not.toThrow();
  });
});
