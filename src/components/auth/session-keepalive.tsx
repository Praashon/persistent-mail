"use client";

import { useEffect } from "react";

const STORAGE_KEY = "pm_session_refreshed_at";
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

function refreshedRecently(): boolean {
  try {
    const age = Date.now() - Number(localStorage.getItem(STORAGE_KEY));
    return age >= 0 && age < REFRESH_INTERVAL_MS;
  } catch {
    return false;
  }
}

/** Server-rendered pages cannot renew the session cookie, so call the Auth.js endpoint daily. */
export function SessionKeepalive() {
  useEffect(() => {
    if (refreshedRecently()) {
      return;
    }
    const controller = new AbortController();
    fetch("/api/auth/session", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => {
        if (response.ok) {
          localStorage.setItem(STORAGE_KEY, String(Date.now()));
        }
      })
      .catch(() => {
        // Aborted, offline, or storage blocked: the next page load tries again.
      });
    return () => controller.abort();
  }, []);

  return null;
}
