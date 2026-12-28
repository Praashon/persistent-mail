import type { MetadataRoute } from "next";

/** Makes the app installable, for example from "Install app" in Chrome on Android. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/inboxes",
    name: "Persistent Mail",
    short_name: "Persistent",
    description: "A private, personal, receive-only email alias inbox.",
    start_url: "/inboxes",
    scope: "/",
    display: "standalone",
    background_color: "#fdf9f3",
    theme_color: "#fdf9f3",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
