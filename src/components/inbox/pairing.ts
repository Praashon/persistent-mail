/** The QR code content. The Android app reads this format, so changes need a new `v`. */
export function pairingPayload(baseUrl: string, code: string): string {
  return JSON.stringify({ v: 1, baseUrl, code });
}

export function formatCountdown(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
