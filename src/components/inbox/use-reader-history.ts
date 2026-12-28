import { useCallback, useEffect, useRef } from "react";

const STATE_KEY = "pmMessageId";

function messageIdInHistory(): string | null {
  const state = window.history.state as Record<string, unknown> | null;
  const id = state?.[STATE_KEY];
  return typeof id === "string" ? id : null;
}

/**
 * Lets the browser's Back button close the full-screen email view.
 *
 * Keeps one rule: there is an extra history entry exactly while `messageId` is set. The entry has
 * the same URL as the list, so the message ID never appears in the address bar.
 */
export function useReaderHistory({
  messageId,
  onBack,
  onForward,
}: {
  /** The email filling the screen, or null when the list or the desktop layout is showing. */
  messageId: string | null;
  onBack: () => void;
  /** Reopens an email after Forward. Returns false when it is no longer available. */
  onForward: (messageId: string) => boolean;
}): void {
  const wantedRef = useRef<string | null>(null);
  const hasEntryRef = useRef(false);
  const leavingEntryRef = useRef(false);
  const callbacksRef = useRef({ onBack, onForward });
  useEffect(() => {
    callbacksRef.current = { onBack, onForward };
  }, [onBack, onForward]);

  const sync = useCallback(() => {
    if (leavingEntryRef.current) {
      return; // history.back() finishes later; popstate calls sync again.
    }
    if (wantedRef.current && !hasEntryRef.current) {
      window.history.pushState({ [STATE_KEY]: wantedRef.current }, "");
      hasEntryRef.current = true;
    } else if (!wantedRef.current && hasEntryRef.current) {
      leavingEntryRef.current = true;
      window.history.back();
    }
  }, []);

  useEffect(() => {
    // Also true after a reload with an email open; the sync below then removes the entry.
    hasEntryRef.current = messageIdInHistory() !== null;
    const onPopState = () => {
      const id = messageIdInHistory();
      hasEntryRef.current = id !== null;
      if (leavingEntryRef.current) {
        leavingEntryRef.current = false;
      } else if (id === null && wantedRef.current) {
        wantedRef.current = null;
        callbacksRef.current.onBack();
      } else if (id !== null && !wantedRef.current) {
        wantedRef.current = callbacksRef.current.onForward(id) ? id : null;
      }
      sync();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [sync]);

  useEffect(() => {
    wantedRef.current = messageId;
    sync();
  }, [messageId, sync]);
}
