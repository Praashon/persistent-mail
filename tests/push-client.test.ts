import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import manifest from "@/app/manifest";
import { decodeBase64Url } from "@/components/inbox/push-client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SCRIPT = readFileSync("public/notify-sw.js", "utf8");
const INBOX = "/inboxes/11111111-1111-4111-8111-111111111111";

describe("notify-sw.js", () => {
  const handlers = new Map<string, (event: object) => void>();
  const showNotification = vi.fn();
  const openWindow = vi.fn();
  let windows: { url: string; focus: () => void; postMessage: (message: object) => void }[];

  beforeEach(() => {
    handlers.clear();
    showNotification.mockReset();
    openWindow.mockReset();
    windows = [];
    const self = {
      addEventListener: (type: string, handler: (event: object) => void) =>
        handlers.set(type, handler),
      registration: { showNotification },
      clients: { matchAll: async () => windows, openWindow },
    };
    runInNewContext(SCRIPT, { self, URL });
  });

  async function dispatch(type: string, event: object) {
    let work: unknown;
    handlers.get(type)?.({ ...event, waitUntil: (promise: unknown) => (work = promise) });
    await work;
  }
  const click = (url: unknown) =>
    dispatch("notificationclick", { notification: { close: vi.fn(), data: { url } } });

  it("never handles page requests", () => {
    expect([...handlers.keys()].sort()).toEqual([
      "activate",
      "install",
      "notificationclick",
      "push",
    ]);
  });

  it("shows the pushed message, and still shows something when it cannot be read", async () => {
    const message = { title: "Shop", body: "Shipped", tag: "m1", url: INBOX };
    await dispatch("push", { data: { json: () => message } });
    expect(showNotification).toHaveBeenLastCalledWith("Shop", {
      body: "Shipped",
      tag: "m1",
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      data: { url: INBOX },
    });
    const unreadable = () => {
      throw new SyntaxError("bad");
    };
    for (const data of [null, { json: unreadable }, { json: () => null }]) {
      await dispatch("push", { data });
      expect(showNotification.mock.lastCall?.[0]).toBe("New email");
    }
  });

  it("opens the inbox, reusing an open inbox window", async () => {
    await click(INBOX);
    expect(openWindow).toHaveBeenLastCalledWith(INBOX);

    const other = { url: "https://app.example/privacy", focus: vi.fn(), postMessage: vi.fn() };
    const inbox = { url: "https://app.example/inboxes", focus: vi.fn(), postMessage: vi.fn() };
    windows = [other, inbox];
    openWindow.mockReset();
    await click(INBOX);
    expect(inbox.postMessage).toHaveBeenCalledWith({ type: "pm-open-inbox", url: INBOX });
    expect(inbox.focus).toHaveBeenCalled();
    expect(other.focus).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("only ever opens this app's inbox pages", async () => {
    for (const url of [
      "https://evil.example",
      "//evil.example",
      "/api/x",
      `${INBOX}/../../x`,
      5,
      undefined,
    ]) {
      await click(url);
      expect(openWindow).toHaveBeenLastCalledWith("/inboxes");
    }
  });
});

describe("app manifest", () => {
  it("meets the install requirements with icons that exist at the stated sizes", () => {
    const { start_url, display, icons = [] } = manifest();
    expect({ start_url, display }).toEqual({ start_url: "/inboxes", display: "standalone" });
    expect(icons.map((icon) => icon.sizes)).toEqual(["192x192", "512x512", "512x512"]);
    for (const { src, sizes } of icons) {
      const png = readFileSync(`public${src}`);
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(sizes);
    }
  });
});

describe("decodeBase64Url", () => {
  it("decodes URL-safe characters without padding", () => {
    expect([...decodeBase64Url("-_8")]).toEqual([251, 255]);
  });
});
