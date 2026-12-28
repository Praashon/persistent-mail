"use client";

import { Bell, BellOff } from "lucide-react";
import { useEffect, useId, useState } from "react";
import {
  type AlertPreferences,
  playChime,
  readAlertPreferences,
  saveAlertPreferences,
  showBrowserNotification,
} from "@/components/inbox/notification-sound";
import { Button, buttonClass } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

function Switch({
  label,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border bg-surface-low px-4 py-3">
      <div>
        <p id={`${id}-label`} className="font-medium text-ink">
          {label}
        </p>
        <p id={`${id}-description`} className="text-[13px] leading-[19px]">
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-description`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`pm-btn flex h-7 w-12 shrink-0 items-center rounded-full border p-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 ${
          checked
            ? "justify-end border-primary bg-primary"
            : "justify-start border-outline bg-surface-high"
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-5 w-5 rounded-full ${checked ? "bg-on-primary" : "bg-outline"}`}
        />
      </button>
    </div>
  );
}

/** Opens the settings for the new-mail chime and browser notifications. */
export function AlertsButton() {
  const [open, setOpen] = useState(false);
  const [preferences, setPreferences] = useState<AlertPreferences>({
    sound: false,
    browser: false,
  });
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");

  useEffect(() => {
    setPreferences(readAlertPreferences());
    setPermission(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, [open]);

  const update = (next: AlertPreferences) => {
    setPreferences(next);
    saveAlertPreferences(next);
  };

  const changeSound = (sound: boolean) => {
    update({ ...preferences, sound });
    if (sound) {
      playChime(); // Plays inside the click, which is what lets the browser allow later chimes.
    }
  };

  const changeBrowser = async (browser: boolean) => {
    if (!browser) {
      update({ ...preferences, browser });
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      update({ ...preferences, browser: result === "granted" });
    } catch {
      setPermission("unsupported");
    }
  };

  const browserOn = preferences.browser && permission === "granted";
  const anyOn = preferences.sound || browserOn;
  const Icon = anyOn ? Bell : BellOff;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`New mail alerts, ${anyOn ? "on" : "off"}`}
        title="New mail alerts"
        className={buttonClass(anyOn ? "soft" : "tonal", "icon")}
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="New mail alerts"
        footer={
          <>
            <Button
              disabled={!anyOn}
              variant="tonal"
              onClick={() => {
                if (preferences.sound) {
                  playChime();
                }
                if (browserOn) {
                  void showBrowserNotification("Persistent Mail", {
                    body: "Test alert. New mail will look like this.",
                    tag: "pm-test",
                  });
                }
              }}
            >
              Test
            </Button>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Done
            </Button>
          </>
        }
      >
        <p className="mb-4">
          Alerts happen when Refresh or Wait for mail finds new email. Nothing is checked in the
          background.
        </p>
        <div className="flex flex-col gap-2">
          <Switch
            label="Sound"
            description="Play a short chime."
            checked={preferences.sound}
            onChange={changeSound}
          />
          <Switch
            label="Browser notifications"
            description={
              permission === "unsupported"
                ? "Not supported by this browser."
                : permission === "denied"
                  ? "Blocked. Allow notifications for this site in your browser settings."
                  : "Show the sender and subject, even over other windows."
            }
            checked={browserOn}
            disabled={permission === "unsupported" || permission === "denied"}
            onChange={(next) => void changeBrowser(next)}
          />
        </div>
      </Modal>
    </>
  );
}
