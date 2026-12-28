"use client";

import { PAIRING_CODE_TTL_SECONDS } from "@persistent-mail/shared";
import { Smartphone } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState } from "react";
import { formatCountdown, pairingPayload } from "@/components/inbox/pairing";
import { Button, buttonClass } from "@/components/ui/button";
import { apiFetch, errorMessage, formatRelative } from "@/components/ui/client-utils";
import { CopyButton } from "@/components/ui/copy-button";
import { Modal } from "@/components/ui/modal";
import type { PairedDevice } from "@/lib/services/devices";

/** Opens the dialog that pairs Android phones and revokes them. */
export function MobileAppButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label="Mobile app"
        title="Mobile app"
        className={buttonClass("tonal", "icon")}
      >
        <Smartphone aria-hidden="true" className="h-4 w-4" />
      </button>
      {/* The modal unmounts its content on close, which also forgets the pairing code. */}
      <Modal open={open} onClose={() => setOpen(false)} title="Mobile app">
        <MobileAppPanel />
      </Modal>
    </>
  );
}

function MobileAppPanel() {
  const [devices, setDevices] = useState<PairedDevice[] | null>(null);
  const [pairing, setPairing] = useState<{ code: string; expiresAt: number } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDevices = useCallback(async () => {
    const result = await apiFetch<{ devices: PairedDevice[] }>("/api/devices");
    setDevices(result.devices);
  }, []);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(errorMessage(reason));
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    void run(loadDevices);
  }, [loadDevices, run]);

  useEffect(() => {
    if (!pairing) {
      return;
    }
    const tick = () =>
      setSecondsLeft(Math.max(0, Math.ceil((pairing.expiresAt - Date.now()) / 1_000)));
    tick();
    const timer = window.setInterval(tick, 1_000);
    return () => window.clearInterval(timer);
  }, [pairing]);

  const createCode = () =>
    run(async () => {
      const { code } = await apiFetch<{ code: string }>("/api/devices/pairing-codes", {
        method: "POST",
      });
      // Counted on this device's clock, which may differ from the server's.
      setPairing({ code, expiresAt: Date.now() + PAIRING_CODE_TTL_SECONDS * 1_000 });
      setSecondsLeft(PAIRING_CODE_TTL_SECONDS);
    });

  const revoke = (id: string) =>
    run(async () => {
      await apiFetch(`/api/devices/${id}`, { method: "DELETE" });
      await loadDevices();
    });

  const codeActive = pairing !== null && secondsLeft > 0;

  return (
    <div className="flex flex-col gap-4">
      <p>
        Pair the Android app by scanning a one-time code. A paired phone can read and delete your
        mail until you revoke it here. Signing out of this browser does not sign the phone out.
      </p>

      {codeActive ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-surface-low p-4">
          {/* Always white, with the four-module margin that scanners need. */}
          <div className="rounded-lg bg-white p-6">
            <QRCodeSVG
              value={pairingPayload(window.location.origin, pairing.code)}
              size={192}
              level="M"
              title="Pairing QR code"
            />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <code className="font-mono text-[15px] font-medium text-ink">{pairing.code}</code>
            <CopyButton value={pairing.code} copiedMessage="Pairing code copied" />
          </div>
          <p className="text-[13px]">
            Works once. Expires in{" "}
            <span role="timer" className="tabular-nums">
              {formatCountdown(secondsLeft)}
            </span>
            .
          </p>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2">
          {pairing ? <p role="status">That code expired.</p> : null}
          <Button disabled={busy} onClick={() => void createCode()}>
            {pairing ? "Create a new code" : "Pair Android device"}
          </Button>
        </div>
      )}

      {error ? (
        <p role="alert" className="font-medium text-error">
          {error}
        </p>
      ) : null}

      <section aria-labelledby="pm-devices-title" className="border-t pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 id="pm-devices-title" className="font-medium text-ink">
            Paired devices
          </h3>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(loadDevices)}>
            Refresh
          </Button>
        </div>
        {devices === null ? (
          <p className="text-[13px]">{error ? "Could not load devices." : "Loading…"}</p>
        ) : devices.length === 0 ? (
          <p className="text-[13px]">No devices paired.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {devices.map((device) => (
              <li
                key={device.id}
                className="flex items-center justify-between gap-3 rounded-xl border bg-surface-low px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium break-words text-ink">{device.deviceLabel}</p>
                  <p className="text-[13px] leading-[19px]">
                    {device.hasPush
                      ? `Notifications on${device.hideDetails ? ", details hidden" : ""}`
                      : "Notifications off"}
                    {" · "}
                    {device.lastUsedAt
                      ? `Used ${formatRelative(device.lastUsedAt)}`
                      : "Not used yet"}
                  </p>
                </div>
                <Button
                  variant="dangerSoft"
                  size="sm"
                  disabled={busy}
                  aria-label={`Revoke ${device.deviceLabel}`}
                  onClick={() => void revoke(device.id)}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
