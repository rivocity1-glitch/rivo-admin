self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawActionUrl = event.notification.data?.action_url || "/";
  const parsedActionUrl = new URL(rawActionUrl, self.location.origin);
  const actionUrl = parsedActionUrl.origin === self.location.origin
    ? parsedActionUrl.href
    : self.location.origin;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(actionUrl);
        return;
      }
    }
    await self.clients.openWindow(actionUrl);
  })());
});

importScripts("/firebase-config.js");
importScripts("https://www.gstatic.com/firebasejs/12.14.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/12.14.0/firebase-messaging-compat.js");

try {
  const config = self.RIVOCITY_FIREBASE_CONFIG;
  if (config?.apiKey && !String(config.apiKey).startsWith("REPLACE_")
      && config?.messagingSenderId && !String(config.messagingSenderId).startsWith("REPLACE_")
      && config?.appId && !String(config.appId).startsWith("REPLACE_")) {
    if (!firebase.apps.length) firebase.initializeApp(config);
    firebase.messaging().onBackgroundMessage((payload) => {
      const data = payload?.data || {};
      const notificationTag = typeof data.notification_id === "string" && data.notification_id
        ? data.notification_id
        : undefined;
      const isHighPriority = data.priority === "high";
      self.registration.showNotification(data.title || "RivoCity", {
        body: data.body || "You have a new notification.",
        icon: "/pwa-icon.svg",
        badge: "/pwa-icon.svg",
        tag: notificationTag,
        requireInteraction: isHighPriority,
        silent: false,
        data: { action_url: data.action_url || "/" }
      });
    });
  }
} catch (error) {
  console.warn("RivoCity FCM service worker initialization failed:", error);
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
