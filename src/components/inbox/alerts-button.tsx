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
import {
  type PushStatus,
  checkPush,
  isPushMarkedOn,
  isPushSupported,
  setPushHideDetails,
  turnOffPush,
  turnOffPushEverywhere,
  turnOnPush,
} from "@/components/inbox/push-client";
import { Button, buttonClass } from "@/components/ui/button";
import { errorMessage } from "@/components/ui/client-utils";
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

const PUSH_OFF: PushStatus = { on: false, hideDetails: false, deviceCount: 0 };

/** Opens the settings for the new-mail chime and notifications. */
export function AlertsButton({ pushPublicKey }: { pushPublicKey: string | null }) {
  const [open, setOpen] = useState(false);
  const [preferences, setPreferences] = useState<AlertPreferences>({
    sound: false,
    browser: false,
  });
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [push, setPush] = useState<PushStatus>(PUSH_OFF);
  const [pushSupported, setPushSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pushAvailable = pushPublicKey !== null && pushSupported;

  useEffect(() => {
    setPreferences(readAlertPreferences());
    setPermission(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
    setPushSupported(isPushSupported());
    setError(null);
  }, [open]);

  // The server knows about devices turned off elsewhere. Without push here, ask only when opened.
  useEffect(() => {
    if (!pushPublicKey || !isPushSupported() || (!open && !isPushMarkedOn())) {
      return;
    }
    let current = true;
    checkPush()
      .then((status) => current && setPush(status))
      .catch(() => current && open && setError("Could not check background notifications."));
    return () => {
      current = false;
    };
  }, [open, pushPublicKey]);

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

  const changePush = async (change: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await change();
    } catch (reason) {
      setError(errorMessage(reason, "This browser could not change background notifications."));
    }
    try {
      setPush(await checkPush());
    } catch {
      setError((previous) => previous ?? "Could not check background notifications.");
    }
    setPermission(Notification.permission);
    setBusy(false);
  };

  const blocked = permission === "denied";
  const blockedText = "Blocked. Allow notifications for this site in your browser settings.";
  const browserOn = preferences.browser && permission === "granted" && !push.on;
  const anyOn = preferences.sound || browserOn || push.on;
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
                if (browserOn || push.on) {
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
          {pushAvailable
            ? "Background notifications arrive even when the app is closed. The other alerts work while you check for mail here, with Refresh or Wait for mail."
            : "Alerts happen when Refresh or Wait for mail finds new email. Nothing is checked in the background."}
        </p>
        <div className="flex flex-col gap-2">
          {pushAvailable ? (
            <>
              <Switch
                label="Background notifications"
                description={
                  blocked && !push.on ? blockedText : "Notify this device as soon as mail arrives."
                }
                checked={push.on}
                disabled={busy || (blocked && !push.on)}
                onChange={(on) =>
                  void changePush(() =>
                    on ? turnOnPush(pushPublicKey, push.hideDetails) : turnOffPush(),
                  )
                }
              />
              {push.on ? (
                <Switch
                  label="Hide details"
                  description="Show only “New email”, without the sender or subject."
                  checked={push.hideDetails}
                  disabled={busy}
                  onChange={(hide) => void changePush(() => setPushHideDetails(hide))}
                />
              ) : null}
            </>
          ) : null}
          <Switch
            label="Sound"
            description="Play a short chime."
            checked={preferences.sound}
            onChange={changeSound}
          />
          <Switch
            label="Browser notifications"
            description={
              push.on
                ? "Not needed while background notifications are on."
                : permission === "unsupported"
                  ? "Not supported by this browser."
                  : blocked
                    ? blockedText
                    : "Show the sender and subject, even over other windows."
            }
            checked={browserOn}
            disabled={push.on || permission === "unsupported" || blocked}
            onChange={(next) => void changeBrowser(next)}
          />
        </div>
        {error ? (
          <p role="alert" className="mt-3 font-medium text-error">
            {error}
          </p>
        ) : null}
        {pushAvailable && push.deviceCount > 0 ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            <p className="text-[13px]">
              Background notifications are on for {push.deviceCount}{" "}
              {push.deviceCount === 1 ? "device" : "devices"}.
            </p>
            <Button
              variant="dangerSoft"
              size="sm"
              disabled={busy}
              onClick={() => void changePush(turnOffPushEverywhere)}
            >
              Turn off on all devices
            </Button>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
