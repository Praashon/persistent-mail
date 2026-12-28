import type { MessageSummary } from "@/lib/services/inboxes";

const SOUND_KEY = "pm-notify-sound";
const BROWSER_KEY = "pm-notify-browser";
const LATE_CHIME_MS = 1_000;

export interface AlertPreferences {
  sound: boolean;
  browser: boolean;
}

/** Both alerts are off until the user turns them on. */
export function readAlertPreferences(): AlertPreferences {
  try {
    return {
      sound: localStorage.getItem(SOUND_KEY) === "on",
      browser: localStorage.getItem(BROWSER_KEY) === "on",
    };
  } catch {
    return { sound: false, browser: false };
  }
}

export function saveAlertPreferences({ sound, browser }: AlertPreferences): void {
  try {
    localStorage.setItem(SOUND_KEY, sound ? "on" : "off");
    localStorage.setItem(BROWSER_KEY, browser ? "on" : "off");
  } catch {
    // Storage unavailable: the choice lasts until the page closes at most.
  }
}

/** What has been seen of one inbox's newest page. */
export interface SeenMessages {
  inboxId: string;
  ids: Set<string>;
  newestReceivedAt: string;
}

/** Remembers a page and returns the messages in it that arrived since the previous one. */
export function trackNewMessages(
  previous: SeenMessages | null,
  inboxId: string,
  messages: MessageSummary[],
): { seen: SeenMessages; arrived: MessageSummary[] } {
  const known = previous?.inboxId === inboxId ? previous : null;
  // The time check matters after a delete, when an older message moves up into the page.
  const arrived = known
    ? messages.filter((m) => !known.ids.has(m.id) && m.receivedAt >= known.newestReceivedAt)
    : [];
  const newestReceivedAt = messages.reduce(
    (newest, m) => (m.receivedAt > newest ? m.receivedAt : newest),
    known?.newestReceivedAt ?? "",
  );
  return { seen: { inboxId, ids: new Set(messages.map((m) => m.id)), newestReceivedAt }, arrived };
}

let audio: AudioContext | null = null;

/** Two soft rising notes. Silent when audio is unsupported or still blocked by the browser. */
export function playChime(): void {
  try {
    const context = (audio ??= new AudioContext());
    const requestedAt = Date.now();
    const ring = () => {
      if (Date.now() - requestedAt > LATE_CHIME_MS) {
        return; // Audio was unlocked much later; a chime now would be confusing.
      }
      [659.25, 880].forEach((frequency, index) => {
        const start = context.currentTime + index * 0.16;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.14, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(start);
        oscillator.stop(start + 0.6);
      });
    };
    if (context.state === "running") {
      ring();
    } else {
      context.resume().then(ring, () => undefined);
    }
  } catch {
    // Audio is unsupported.
  }
}

export async function showBrowserNotification(
  title: string,
  options: { body: string; tag: string },
): Promise<void> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return;
  }
  const details = { ...options, icon: "/icon-192.png" };
  try {
    const notification = new Notification(title, details);
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // Chrome on Android only allows notifications from a service worker.
    try {
      await navigator.serviceWorker.register("/notify-sw.js", { scope: "/inboxes" });
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification(title, details);
    } catch {
      // Notifications are unavailable here; the in-app message still appears.
    }
  }
}
