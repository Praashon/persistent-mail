// Only displays new-mail notifications, for browsers such as Chrome on Android that do not allow
// pages to create them. It has no fetch handler, so it never sees or caches page requests.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => (windows[0] ? windows[0].focus() : self.clients.openWindow("/inboxes"))),
  );
});
