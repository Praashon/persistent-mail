// Shows new-mail notifications. It has no fetch handler, so it never sees or caches page requests.

// Replace an older version at once; otherwise it would keep running and ignore push messages.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // Browsers require a notification for every push, so an unreadable one still shows below.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "New email", {
      body: message.body || "",
      tag: message.tag,
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      data: { url: message.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data?.url;
  const url = /^\/inboxes\/[0-9a-f-]{36}$/.test(target) ? target : "/inboxes";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => /^\/inboxes(\/|$)/.test(new URL(client.url).pathname));
      if (!open) {
        return self.clients.openWindow(url);
      }
      open.postMessage({ type: "pm-open-inbox", url });
      return open.focus();
    }),
  );
});
