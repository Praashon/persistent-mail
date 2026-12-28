"use client";

import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Dices,
  Eraser,
  Inbox,
  LogOut,
  Mail,
  Paperclip,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  type FormEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  InboxSummary,
  MessageDetail,
  MessageSummary,
  PaginatedMessages,
} from "@/lib/services/inboxes";
import { SignOutForm } from "@/components/auth/sign-out-form";
import { useReaderHistory } from "@/components/inbox/use-reader-history";
import { SessionKeepalive } from "@/components/auth/session-keepalive";
import { BrandLink } from "@/components/brand";
import { AlertsButton } from "@/components/inbox/alerts-button";
import { MessageDetailPane } from "@/components/inbox/message-detail";
import { cacheMessage, restoreMessage } from "@/components/inbox/message-state";
import { MobileAppButton } from "@/components/inbox/mobile-app-button";
import {
  playChime,
  readAlertPreferences,
  type SeenMessages,
  showBrowserNotification,
  trackNewMessages,
} from "@/components/inbox/notification-sound";
import { isPushMarkedOn } from "@/components/inbox/push-client";
import { hasSeparateEmail, parseSenderDisplay } from "@/components/inbox/sender-utils";
import { Button, buttonClass } from "@/components/ui/button";
import { ApiError, apiFetch, errorMessage, formatRelative } from "@/components/ui/client-utils";
import { copyText, CopyButton } from "@/components/ui/copy-button";
import { ConfirmDialog } from "@/components/ui/modal";
import { Badge, Notice } from "@/components/ui/notice";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useToast } from "@/components/ui/toast";

const VIEW_STORAGE_KEY = "pm-inbox-view";
const BURST_DURATION_SECONDS = 90;
const BURST_INTERVAL_MS = 5_000;
const MAX_BROWSER_NOTIFICATIONS = 3;

type ViewMode = "minimal" | "security";

const utilityLink =
  "rounded-lg underline-offset-4 hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const emptyIcon =
  "flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-container text-on-primary-container";

/** Server data already shown once. Seeing it again means Back or Forward restored an old page. */
const shownServerData = new WeakSet<InboxSummary[]>();

export function InboxWorkspace({
  mode,
  initialInboxes,
  initialInboxId,
  initialPage = null,
  mailDomain,
  pushPublicKey = null,
  isOwner = false,
  maxInboxesPerAccount,
  maxActiveInboxesGlobal,
  maxMessagesPerInbox,
  apiBase,
  routeBase,
}: {
  mode: "member" | "owner";
  initialInboxes: InboxSummary[];
  initialInboxId?: string;
  /** First page of the selected inbox, rendered by the server to avoid a request on load. */
  initialPage?: PaginatedMessages | null;
  /** Shown beside the name field; only member mode can create inboxes. */
  mailDomain?: string;
  /** Set when the deployment supports background notifications. */
  pushPublicKey?: string | null;
  /** Shows links to the owner panel; its routes enforce the role on the server. */
  isOwner?: boolean;
  maxInboxesPerAccount: number;
  maxActiveInboxesGlobal: number;
  maxMessagesPerInbox: number;
  apiBase: "/api/inboxes" | "/api/owner/inboxes";
  routeBase: "/inboxes" | "/owner/inboxes";
}) {
  const { notify } = useToast();

  const [inboxes, setInboxes] = useState<InboxSummary[]>(initialInboxes);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(
    initialInboxId ?? initialInboxes[0]?.id ?? null,
  );
  const [viewMode, setViewMode] = useState<ViewMode>("minimal");

  const [messages, setMessages] = useState<MessageSummary[]>(initialPage?.messages ?? []);
  const [nextCursor, setNextCursor] = useState<string | null>(initialPage?.nextCursor ?? null);
  const [evictionWarning, setEvictionWarning] = useState(initialPage?.evictionWarning ?? false);
  const [messageCount, setMessageCount] = useState(initialPage?.messageCount ?? 0);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<MessageDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const [customName, setCustomName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const customNameRef = useRef<HTMLInputElement>(null);
  const [deletingInbox, setDeletingInbox] = useState(false);
  const [confirmDeleteInbox, setConfirmDeleteInbox] = useState(false);
  const [clearingMessages, setClearingMessages] = useState(false);
  const [confirmClearMessages, setConfirmClearMessages] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [burstSecondsLeft, setBurstSecondsLeft] = useState(0);
  const burstPollRef = useRef<number | null>(null);
  const burstTickRef = useRef<number | null>(null);

  const listRequestRef = useRef<AbortController | null>(null);
  const detailRequestRef = useRef<AbortController | null>(null);
  const loadedInboxIdRef = useRef<string | null>(initialPage?.inbox.id ?? null);
  const messageCacheRef = useRef(new Map<string, MessageDetail>());
  const deletedIdsRef = useRef(new Set<string>());

  // Current selection, for requests and history events that arrive after a render.
  const selectionRef = useRef({ inboxId: selectedInboxId, messageId: selectedMessageId });
  const inboxesRef = useRef(inboxes);
  useEffect(() => {
    selectionRef.current = { inboxId: selectedInboxId, messageId: selectedMessageId };
    inboxesRef.current = inboxes;
  }, [inboxes, selectedInboxId, selectedMessageId]);

  // Relative times depend on the reader's clock and locale, so the server leaves them blank.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  const selectedInbox = inboxes.find((inbox) => inbox.id === selectedInboxId) ?? null;

  // Restore Minimal <-> Security view mode preference safely.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === "security" || saved === "minimal") {
        setViewMode(saved);
      }
    } catch {
      // Storage unavailable.
    }
  }, []);

  const setAndPersistViewMode = (next: ViewMode) => {
    setViewMode(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // Storage unavailable.
    }
  };

  const stopBurst = useCallback(() => {
    if (burstPollRef.current !== null) {
      window.clearInterval(burstPollRef.current);
      burstPollRef.current = null;
    }
    if (burstTickRef.current !== null) {
      window.clearInterval(burstTickRef.current);
      burstTickRef.current = null;
    }
    setBurstSecondsLeft(0);
  }, []);

  useEffect(() => stopBurst, [stopBurst]);

  const announceMessages = useCallback(
    (arrived: MessageSummary[]) => {
      const [first] = arrived;
      if (!first) {
        return;
      }
      const describe = (message: MessageSummary) => ({
        sender: parseSenderDisplay(message.sender, message.envelopeFrom).name,
        subject: message.subject?.trim() || "(No subject)",
      });
      notify(
        arrived.length === 1
          ? `New email from ${describe(first).sender}`
          : `${arrived.length} new emails`,
        "info",
      );
      const preferences = readAlertPreferences();
      if (preferences.sound) {
        playChime();
      }
      if (preferences.browser && !isPushMarkedOn()) {
        // With background notifications on, the service worker already shows one.
        for (const message of arrived.slice(0, MAX_BROWSER_NOTIFICATIONS)) {
          const { sender, subject } = describe(message);
          void showBrowserNotification(sender, { body: subject, tag: message.id });
        }
      }
    },
    [notify],
  );

  // Newest page seen for the open inbox. Null or another inbox means the next load is not news.
  const seenMessagesRef = useRef<SeenMessages | null>(
    initialPage ? trackNewMessages(null, initialPage.inbox.id, initialPage.messages).seen : null,
  );

  const fetchMessages = useCallback(
    async (inboxId: string, opts?: { cursor?: string; silent?: boolean }) => {
      if (opts?.silent && listRequestRef.current) {
        // A poll must not cancel a slower request that is still on its way.
        return;
      }
      listRequestRef.current?.abort();
      const request = new AbortController();
      listRequestRef.current = request;
      if (opts?.cursor) {
        setLoadingMore(true);
      } else if (!opts?.silent) {
        setLoadingList(true);
      }
      if (!opts?.silent) {
        setWorkspaceError(null);
      }
      try {
        const query = opts?.cursor
          ? `?limit=25&cursor=${encodeURIComponent(opts.cursor)}`
          : "?limit=25";
        const page = await apiFetch<PaginatedMessages>(`${apiBase}/${inboxId}/messages${query}`, {
          signal: request.signal,
        });
        if (request.signal.aborted) {
          return;
        }
        // A response sent before a delete finished can still list the deleted message.
        const received = page.messages.filter((m) => !deletedIdsRef.current.has(m.id));
        setInboxes((prev) => prev.map((item) => (item.id === page.inbox.id ? page.inbox : item)));
        setMessageCount(page.messageCount);
        setEvictionWarning(page.evictionWarning);
        if (opts?.cursor) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            return [...prev, ...received.filter((m) => !seen.has(m.id))];
          });
        } else {
          setMessages(received);
          const { seen, arrived } = trackNewMessages(seenMessagesRef.current, inboxId, received);
          seenMessagesRef.current = seen;
          if (mode === "member") {
            announceMessages(arrived);
          }
        }
        setNextCursor(page.nextCursor);
      } catch (err) {
        if (!request.signal.aborted && !opts?.silent) {
          setWorkspaceError(errorMessage(err, "Failed to load messages."));
        }
      } finally {
        if (listRequestRef.current === request) {
          listRequestRef.current = null;
          setLoadingList(false);
          setLoadingMore(false);
        }
      }
    },
    [announceMessages, apiBase, mode],
  );

  // Inbox changes update the URL through the History API. A route change would load the page again,
  // fetch the messages twice, and drop the opened-message cache.
  const selectInboxFromUrl = useCallback(
    (available: InboxSummary[]) => {
      const path = window.location.pathname;
      if (path !== routeBase && !path.startsWith(`${routeBase}/`)) {
        return;
      }
      const urlId = path.slice(routeBase.length + 1);
      const fallbackId = available[0]?.id ?? null;
      if (urlId && !available.some((item) => item.id === urlId)) {
        // The address in history was deleted since.
        window.history.replaceState(
          null,
          "",
          fallbackId ? `${routeBase}/${fallbackId}` : routeBase,
        );
        setSelectedInboxId(fallbackId);
      } else {
        setSelectedInboxId(urlId || fallbackId);
      }
    },
    [routeBase],
  );

  useEffect(() => {
    const onPopState = () => selectInboxFromUrl(inboxesRef.current);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [selectInboxFromUrl]);

  const checkedServerDataRef = useRef(false);
  useEffect(() => {
    if (checkedServerDataRef.current) {
      return;
    }
    checkedServerDataRef.current = true;
    if (!shownServerData.has(initialInboxes)) {
      shownServerData.add(initialInboxes);
      return;
    }
    // Restored from history: the list, messages, and selected inbox may all be out of date.
    loadedInboxIdRef.current = null;
    seenMessagesRef.current = null;
    setMessages([]);
    apiFetch<{ inboxes: InboxSummary[] }>(
      mode === "owner" ? `${apiBase}?includeDeleted=true` : apiBase,
    )
      .then((res) => {
        setInboxes(res.inboxes);
        selectInboxFromUrl(res.inboxes);
      })
      .catch((err: unknown) =>
        setWorkspaceError(errorMessage(err, "Could not refresh your inboxes.")),
      );
  }, [apiBase, initialInboxes, mode, selectInboxFromUrl]);

  const handleInboxClick = (event: MouseEvent<HTMLAnchorElement>, inboxId: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return; // Let the browser open a new tab or window.
    }
    event.preventDefault();
    if (inboxId !== selectedInboxId) {
      window.history.pushState(null, "", `${routeBase}/${inboxId}`);
      setSelectedInboxId(inboxId);
    }
  };

  // Load messages when the selected inbox changes, unless the server already sent them.
  useEffect(() => {
    if (loadedInboxIdRef.current !== selectedInboxId) {
      loadedInboxIdRef.current = selectedInboxId;
      stopBurst();
      setSelectedMessageId(null);
      setSelectedMessage(null);
      setLoadingDetail(false);
      setMessages([]);
      setNextCursor(null);
      setMessageCount(0);
      setEvictionWarning(false);
      setLoadingList(false);
      setLoadingMore(false);
      if (selectedInboxId) {
        void fetchMessages(selectedInboxId);
      }
    }
    return () => {
      detailRequestRef.current?.abort();
      if (listRequestRef.current) {
        listRequestRef.current.abort();
        listRequestRef.current = null;
        loadedInboxIdRef.current = null;
      }
    };
  }, [fetchMessages, selectedInboxId, stopBurst]);

  const openMessage = useCallback(
    async (inboxId: string, messageId: string) => {
      detailRequestRef.current?.abort();
      setSelectedMessageId(messageId);
      setWorkspaceError(null);
      const cached = messageCacheRef.current.get(messageId);
      if (cached) {
        setSelectedMessage(cached);
        setLoadingDetail(false);
        return;
      }
      const request = new AbortController();
      detailRequestRef.current = request;
      setLoadingDetail(true);
      try {
        const res = await apiFetch<{ message: MessageDetail }>(
          `${apiBase}/${inboxId}/messages/${messageId}`,
          { signal: request.signal },
        );
        if (request.signal.aborted) {
          return;
        }
        if (mode === "member") {
          // Owner reads always go to the server so that each one is audit-logged.
          cacheMessage(messageCacheRef.current, res.message);
        }
        setSelectedMessage(res.message);
        setLoadingDetail(false);
      } catch (err) {
        if (!request.signal.aborted) {
          setSelectedMessage(null);
          setLoadingDetail(false);
          setWorkspaceError(errorMessage(err, "Failed to load message."));
        }
      }
    },
    [apiBase, mode],
  );

  const closeMessage = useCallback(() => {
    detailRequestRef.current?.abort();
    setSelectedMessageId(null);
    setSelectedMessage(null);
    setLoadingDetail(false);
    setWorkspaceError(null);
  }, []);

  // Below the three-pane layout an open email fills the screen (see .pm-reader-open).
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 64rem)");
    const update = () => setNarrow(!wide.matches);
    update();
    wide.addEventListener("change", update);
    return () => wide.removeEventListener("change", update);
  }, []);
  const readerMessageId = narrow ? selectedMessageId : null;

  useReaderHistory({
    messageId: readerMessageId,
    onBack: closeMessage,
    onForward: (messageId) => {
      if (!narrow || !selectedInboxId || !messages.some((item) => item.id === messageId)) {
        return false;
      }
      void openMessage(selectedInboxId, messageId);
      return true;
    },
  });

  // Sent by the service worker when a notification is clicked while the app is open.
  useEffect(() => {
    if (mode !== "member" || !("serviceWorker" in navigator)) {
      return;
    }
    const onMessage = (event: MessageEvent<{ type?: string; url?: string }>) => {
      const { type, url } = event.data ?? {};
      if (type !== "pm-open-inbox" || typeof url !== "string") {
        return;
      }
      const inboxId = url.slice(`${routeBase}/`.length);
      if (inboxId === selectionRef.current.inboxId) {
        if (narrow) {
          closeMessage();
        }
        void fetchMessages(inboxId);
      } else if (
        selectionRef.current.messageId ||
        !inboxesRef.current.some((item) => item.id === inboxId)
      ) {
        // An open email owns a history entry on phones, and an unknown inbox needs a fresh list.
        window.location.assign(url);
      } else {
        window.history.pushState(null, "", url);
        setSelectedInboxId(inboxId);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [closeMessage, fetchMessages, mode, narrow, routeBase]);

  const readerRef = useRef<HTMLDivElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const messagesHeadingRef = useRef<HTMLHeadingElement>(null);
  const openedReaderRef = useRef<{ messageId: string; scrollY: number } | null>(null);
  useLayoutEffect(() => {
    if (readerMessageId) {
      openedReaderRef.current = { messageId: readerMessageId, scrollY: window.scrollY };
      readerRef.current?.scrollTo(0, 0);
      backButtonRef.current?.focus({ preventScroll: true });
      return;
    }
    const opened = openedReaderRef.current;
    if (!opened) {
      return;
    }
    openedReaderRef.current = null;
    const row = document.querySelector<HTMLElement>(`[data-message-id="${opened.messageId}"]`);
    if (narrow) {
      window.scrollTo(0, opened.scrollY);
    }
    // A deleted email has no row to return to.
    (row ?? messagesHeadingRef.current)?.focus({ preventScroll: true });
    if (narrow && row) {
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom < 0 || top > window.innerHeight) {
        row.scrollIntoView({ block: "center" }); // Opened on a wide screen, so never scrolled to.
      }
    }
  }, [narrow, readerMessageId]);

  const startBurst = useCallback(() => {
    if (!selectedInboxId) {
      return;
    }
    stopBurst();
    setBurstSecondsLeft(BURST_DURATION_SECONDS);
    void fetchMessages(selectedInboxId, { silent: true });

    burstPollRef.current = window.setInterval(() => {
      void fetchMessages(selectedInboxId, { silent: true });
    }, BURST_INTERVAL_MS);

    burstTickRef.current = window.setInterval(() => {
      setBurstSecondsLeft((prev) => {
        if (prev <= 1) {
          stopBurst();
          return 0;
        }
        return prev - 1;
      });
    }, 1_000);
  }, [fetchMessages, selectedInboxId, stopBurst]);

  const handleCreateInbox = async (localPart?: string) => {
    // The ref blocks a second submit that fires before `creating` re-renders.
    if (mode !== "member" || creatingRef.current) {
      return;
    }
    creatingRef.current = true;
    setCreating(true);
    setCreateError(null);
    try {
      const res = await apiFetch<{ inbox: InboxSummary }>("/api/inboxes", {
        method: "POST",
        ...(localPart ? { body: JSON.stringify({ localPart }) } : {}),
      });
      setCustomName("");
      setInboxes((prev) => [res.inbox, ...prev]);
      setSelectedInboxId(res.inbox.id);
      notify(`Created ${res.inbox.address}`, "success");
      window.history.replaceState(null, "", `${routeBase}/${res.inbox.id}`);
    } catch (err) {
      const msg = errorMessage(err, "Could not create inbox.");
      setCreateError(msg);
      notify(msg, "error");
      if (localPart) {
        customNameRef.current?.focus();
      }
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const handleCustomSubmit = (event: FormEvent) => {
    event.preventDefault();
    const name = customName.trim();
    if (!name) {
      // Addresses can never be reused, so a blank Enter must not create one by accident.
      setCreateError("Enter a name, or choose Random.");
      customNameRef.current?.focus();
      return;
    }
    void handleCreateInbox(name);
  };

  const forgetCachedMessages = (inboxId: string) => {
    for (const cached of [...messageCacheRef.current.values()]) {
      if (cached.inboxId === inboxId) {
        messageCacheRef.current.delete(cached.id);
      }
    }
  };

  const handleClearMessages = async () => {
    if (!selectedInbox || clearingMessages) {
      return;
    }
    const inboxId = selectedInbox.id;
    setConfirmClearMessages(false);
    setClearingMessages(true);
    setWorkspaceError(null);
    try {
      await apiFetch(`${apiBase}/${inboxId}/messages`, { method: "DELETE" });
      forgetCachedMessages(inboxId);
      setInboxes((prev) =>
        prev.map((item) =>
          item.id === inboxId ? { ...item, messageCount: 0, evictionWarning: false } : item,
        ),
      );
      if (selectionRef.current.inboxId === inboxId) {
        // Anything still loading was requested before the clear and would bring messages back.
        listRequestRef.current?.abort();
        listRequestRef.current = null;
        detailRequestRef.current?.abort();
        setLoadingList(false);
        setLoadingMore(false);
        setLoadingDetail(false);
        setMessages([]);
        setNextCursor(null);
        setSelectedMessage(null);
        setSelectedMessageId(null);
        setMessageCount(0);
        setEvictionWarning(false);
      }
      notify("Messages cleared. The address is still active.", "success");
    } catch (err) {
      const msg = errorMessage(err, "Could not clear messages.");
      setWorkspaceError(msg);
      notify(msg, "error");
    } finally {
      setClearingMessages(false);
    }
  };

  const handleDeleteInbox = async () => {
    if (!selectedInbox) {
      return;
    }
    setConfirmDeleteInbox(false);
    setDeletingInbox(true);
    setWorkspaceError(null);
    stopBurst();
    try {
      await apiFetch(`${apiBase}/${selectedInbox.id}`, { method: "DELETE" });
      notify("Inbox deleted. Its address remains permanently reserved.", "info");
      forgetCachedMessages(selectedInbox.id);
      if (mode === "owner") {
        setInboxes((prev) =>
          prev.map((item) =>
            item.id === selectedInbox.id
              ? { ...item, status: "deleted", deletedAt: new Date().toISOString(), messageCount: 0 }
              : item,
          ),
        );
        setMessages([]);
        setSelectedMessage(null);
        setSelectedMessageId(null);
        setMessageCount(0);
        setEvictionWarning(false);
      } else {
        const remaining = inboxes.filter((item) => item.id !== selectedInbox.id);
        setInboxes(remaining);
        const nextId = remaining[0]?.id ?? null;
        setSelectedInboxId(nextId);
        window.history.replaceState(null, "", nextId ? `${routeBase}/${nextId}` : routeBase);
      }
    } catch (err) {
      const msg = errorMessage(err, "Could not delete inbox.");
      setWorkspaceError(msg);
      notify(msg, "error");
    } finally {
      setDeletingInbox(false);
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    const inboxId = selectedInboxId;
    const removed = messages.find((item) => item.id === messageId);
    if (!inboxId || !removed || deletedIdsRef.current.has(messageId)) {
      return;
    }
    const removedDetail = selectedMessage?.id === messageId ? selectedMessage : null;
    const changeCount = (delta: number) => {
      if (selectionRef.current.inboxId === inboxId) {
        setMessageCount((prev) => Math.max(0, prev + delta));
      }
      setInboxes((prev) =>
        prev.map((item) =>
          item.id === inboxId
            ? { ...item, messageCount: Math.max(0, item.messageCount + delta) }
            : item,
        ),
      );
    };

    // Remove it right away; the server confirms in the background.
    deletedIdsRef.current.add(messageId);
    messageCacheRef.current.delete(messageId);
    setWorkspaceError(null);
    setMessages((prev) => prev.filter((item) => item.id !== messageId));
    changeCount(-1);
    if (selectedMessageId === messageId) {
      setSelectedMessageId(null);
      setSelectedMessage(null);
    }

    try {
      await apiFetch(`${apiBase}/${inboxId}/messages/${messageId}`, { method: "DELETE" });
      notify("Message deleted.", "success");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        // Already deleted elsewhere or evicted, so there is nothing to bring back.
        notify("That message was already gone.", "info");
        return;
      }
      deletedIdsRef.current.delete(messageId);
      changeCount(1);
      if (selectionRef.current.inboxId === inboxId) {
        setMessages((prev) => restoreMessage(prev, removed));
        // On a phone the user is back in the list, so the email must not pop open again.
        if (removedDetail && !narrow && selectionRef.current.messageId === null) {
          setSelectedMessageId(messageId);
          setSelectedMessage(removedDetail);
        }
      }
      notify(errorMessage(err, "Could not delete message."), "error");
    }
  };

  // Keyboard shortcuts: C copy address, R refresh (ignored when typing in inputs).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!selectedInbox) {
        return;
      }
      if (event.key === "c" || event.key === "C") {
        void copyText(selectedInbox.address).then((ok) =>
          notify(ok ? "Address copied to clipboard" : "Copy failed", ok ? "success" : "error"),
        );
      } else if (event.key === "r" || event.key === "R") {
        void fetchMessages(selectedInbox.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fetchMessages, notify, selectedInbox]);

  const activeCount = inboxes.filter((item) => item.status === "active").length;
  const atAccountCap = mode === "member" && activeCount >= maxInboxesPerAccount;

  const isMember = mode === "member";
  const Bar = isMember ? "header" : "div";
  const Body = isMember ? "main" : "div";
  const createDisabled = creating || atAccountCap;

  return (
    <div
      className={
        isMember
          ? "flex min-h-dvh flex-col bg-surface lg:h-dvh lg:min-h-[640px]"
          : "flex flex-col overflow-hidden rounded-2xl border bg-surface shadow-soft lg:h-[80dvh] lg:min-h-[640px]"
      }
    >
      {isMember ? <SessionKeepalive /> : null}

      <Bar className="shrink-0 border-b bg-surface-lowest">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          {isMember ? (
            <>
              <div className="basis-[calc(100%-8rem)] min-[1440px]:basis-auto min-[1440px]:border-r min-[1440px]:pr-4">
                <BrandLink />
              </div>

              <form
                onSubmit={handleCustomSubmit}
                noValidate
                className="group/create relative order-3 flex w-full flex-wrap items-center gap-2 sm:flex-nowrap md:max-w-[480px] lg:w-auto lg:min-w-[320px] lg:flex-1 min-[1440px]:order-none"
              >
                <label htmlFor="custom-local-part" className="sr-only">
                  New address name
                </label>
                <div className="flex h-9 min-w-0 flex-1 basis-full items-center rounded-xl border bg-surface-low has-[:focus-visible]:border-primary has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-primary">
                  <input
                    ref={customNameRef}
                    id="custom-local-part"
                    type="text"
                    value={customName}
                    onChange={(event) => {
                      setCustomName(event.target.value);
                      setCreateError(null);
                    }}
                    maxLength={64}
                    placeholder={
                      atAccountCap ? `${maxInboxesPerAccount}-inbox limit` : "shop, github, etc."
                    }
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    readOnly={creating}
                    disabled={atAccountCap}
                    aria-invalid={createError ? true : undefined}
                    aria-describedby="custom-local-part-domain custom-local-part-hint"
                    className="h-full w-full min-w-0 bg-transparent pl-3 font-mono text-[13px] text-ink outline-none placeholder:font-sans placeholder:text-[12px] placeholder:text-ink-muted disabled:cursor-not-allowed"
                  />
                  <span
                    id="custom-local-part-domain"
                    className="max-w-[60%] shrink-0 truncate pr-2.5 pl-1.5 font-mono text-[11px] text-ink-muted"
                  >
                    @{mailDomain}
                  </span>
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={createDisabled}
                  className="h-9 flex-1 sm:flex-none"
                >
                  {creating ? "Creating…" : "Create"}
                </Button>
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() => handleCreateInbox()}
                  disabled={createDisabled}
                  aria-label="Create a random address"
                  className="h-9 flex-1 sm:flex-none"
                >
                  <Dices aria-hidden="true" className="h-3.5 w-3.5" />
                  Random
                </Button>
                {/* Overlaid so hints and errors never move the layout. */}
                <p
                  id="custom-local-part-hint"
                  className={`pointer-events-none absolute top-full left-0 z-20 mt-1.5 max-w-full rounded-xl border px-3 py-2 text-[12px] leading-[17px] shadow-lift ${
                    createError
                      ? "border-error/30 bg-error-container text-on-error-container"
                      : `invisible bg-surface-lowest text-ink-muted ${customName ? "group-focus-within/create:visible" : ""}`
                  }`}
                >
                  {createError ??
                    (atAccountCap
                      ? `You have reached the ${maxInboxesPerAccount}-inbox limit. Delete one to create another.`
                      : "2–64 letters, numbers, dots, hyphens, or underscores. Deleted names cannot be reused.")}
                </p>
              </form>
            </>
          ) : (
            <p className="flex items-center gap-2 text-[13px] font-medium text-secondary">
              <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0" />
              Owner inspection: reads, exports, and deletions here are audit-logged.
            </p>
          )}

          <div className="order-4 flex flex-wrap items-center gap-2 lg:ml-auto min-[1440px]:order-none">
            <div
              role="group"
              aria-label="View mode"
              className="inline-flex rounded-full border bg-surface-container p-0.5"
            >
              {(["minimal", "security"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setAndPersistViewMode(option)}
                  aria-pressed={viewMode === option}
                  className={`pm-btn h-7 rounded-full px-3 text-[12px] font-medium capitalize focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                    viewMode === option
                      ? "bg-primary text-on-primary"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
            {selectedInbox ? (
              <>
                <a
                  href={`${apiBase}/${selectedInbox.id}/export?format=json`}
                  className={buttonClass("tonal", "sm")}
                >
                  Export JSON
                </a>
                <a
                  href={`${apiBase}/${selectedInbox.id}/export?format=markdown`}
                  className={buttonClass("tonal", "sm")}
                >
                  Export MD
                </a>
                {selectedInbox.status === "active" ? (
                  <>
                    <Button
                      variant="tonal"
                      size="sm"
                      disabled={messageCount === 0 || clearingMessages || deletingInbox}
                      onClick={() => setConfirmClearMessages(true)}
                    >
                      <Eraser aria-hidden="true" className="h-3.5 w-3.5" />
                      {clearingMessages ? "Clearing…" : "Clear messages"}
                    </Button>
                    <Button
                      variant="dangerSoft"
                      size="sm"
                      disabled={deletingInbox || clearingMessages}
                      onClick={() => setConfirmDeleteInbox(true)}
                    >
                      <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                      Delete Inbox
                    </Button>
                  </>
                ) : null}
              </>
            ) : null}
          </div>

          {isMember ? (
            <div className="order-2 ml-auto flex items-center gap-2 min-[1440px]:order-none min-[1440px]:ml-0">
              {isOwner ? (
                <Link
                  href="/owner"
                  aria-label="Owner panel"
                  title="Owner panel"
                  className={buttonClass("tonal", "icon")}
                >
                  <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                </Link>
              ) : null}
              <MobileAppButton />
              <ThemeToggle />
              <SignOutForm>
                <button
                  type="submit"
                  aria-label="Sign out"
                  title="Sign out"
                  className={buttonClass("tonal", "icon")}
                >
                  <LogOut aria-hidden="true" className="h-4 w-4" />
                </button>
              </SignOutForm>
            </div>
          ) : null}
        </div>

        {selectedInbox ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t bg-surface-low px-4 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${selectedInbox.status === "active" ? "bg-primary" : "bg-error"}`}
              />
              <span className="text-[12px] font-medium text-ink-muted">
                {selectedInbox.status === "active"
                  ? "Active Address"
                  : "Deleted address, never reused"}
              </span>
              <span className="rounded-2xl bg-primary-container px-3.5 py-1 font-mono text-[13px] font-medium break-all text-on-primary-container">
                {selectedInbox.address}
              </span>
              {evictionWarning && selectedInbox.status === "active" ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 rounded-2xl bg-secondary-container px-3 py-1 text-[12px] font-medium text-on-secondary-container"
                >
                  <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                  {messageCount >= maxMessagesPerInbox
                    ? "Full: the next email removes the oldest"
                    : `Nearly full: past ${maxMessagesPerInbox}, the oldest is removed`}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton
                value={selectedInbox.address}
                label="Copy"
                shortcut="C"
                copiedMessage="Inbox address copied"
              />
              <Button
                variant="tonal"
                size="sm"
                onClick={() => void fetchMessages(selectedInbox.id)}
                disabled={loadingList}
              >
                <RefreshCw
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`}
                />
                Refresh <span className="max-sm:hidden">(R)</span>
              </Button>
              {selectedInbox.status === "active" ? (
                burstSecondsLeft > 0 ? (
                  <Button variant="secondary" size="sm" onClick={stopBurst}>
                    <span
                      aria-hidden="true"
                      className="pm-pulse-dot h-2 w-2 rounded-full bg-on-secondary"
                    />
                    <span className="tabular-nums">Stop ({burstSecondsLeft}s)</span>
                  </Button>
                ) : (
                  <Button variant="primary" size="sm" onClick={startBurst}>
                    <Radio aria-hidden="true" className="h-3.5 w-3.5" />
                    Wait for mail
                  </Button>
                )
              ) : null}
              {isMember ? <AlertsButton pushPublicKey={pushPublicKey} /> : null}
            </div>
          </div>
        ) : null}
      </Bar>

      {workspaceError ? (
        <Notice tone="error" role="alert" className="mx-4 mt-3 shrink-0">
          {workspaceError}
        </Notice>
      ) : null}

      <Body
        id={isMember ? "main" : undefined}
        className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[200px_300px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[220px_360px_minmax(0,1fr)]"
      >
        {isMember ? <h1 className="sr-only">Your inboxes</h1> : null}

        {/* Left rail: a scrolling row on small screens, a column on large ones. */}
        <aside
          aria-label="Inboxes"
          className="flex min-w-0 flex-col gap-2 border-b bg-surface-low p-3 lg:border-r lg:border-b-0"
        >
          <h2 className="px-1 text-[12px] font-medium text-ink-muted">
            Inboxes ({activeCount} / {isMember ? maxInboxesPerAccount : maxActiveInboxesGlobal})
          </h2>
          {inboxes.length === 0 ? (
            <p className="px-1 text-[13px] text-ink-muted">No inboxes yet.</p>
          ) : (
            <ul className="-m-1 flex gap-1.5 overflow-x-auto p-1 lg:min-h-0 lg:flex-1 lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto">
              {inboxes.map((inbox) => {
                const active = inbox.id === selectedInboxId;
                return (
                  <li key={inbox.id} className="max-w-[240px] shrink-0 lg:max-w-none">
                    <a
                      href={`${routeBase}/${inbox.id}`}
                      onClick={(event) => handleInboxClick(event, inbox.id)}
                      aria-current={active ? "page" : undefined}
                      title={inbox.address}
                      className={`pm-btn block rounded-xl border px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${
                        active
                          ? "border-primary bg-surface-lowest text-primary"
                          : "border-transparent text-ink-muted hover:bg-surface-container hover:text-ink"
                      }`}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-mono text-[12px] font-medium">
                          {inbox.localPart}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                            inbox.status === "deleted"
                              ? "bg-error-container text-on-error-container"
                              : inbox.evictionWarning
                                ? "bg-secondary-container text-on-secondary-container"
                                : active
                                  ? "bg-primary-container text-on-primary-container"
                                  : "bg-surface-high text-ink-muted"
                          }`}
                        >
                          {inbox.status === "deleted"
                            ? "deleted"
                            : `${inbox.messageCount}/${inbox.maxMessages}`}
                        </span>
                      </span>
                      {!isMember && inbox.ownerEmail ? (
                        <span className="mt-0.5 block truncate text-[11px]">
                          {inbox.ownerEmail}
                        </span>
                      ) : null}
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
          {isMember && atAccountCap ? (
            <p className="px-1 text-[12px] leading-[17px] text-ink-muted">
              Limit reached. Delete an inbox to create another.
            </p>
          ) : null}
          {isMember ? (
            <nav
              aria-label="Utility"
              className="mt-auto hidden flex-col items-start gap-1.5 border-t px-1 pt-3 text-[12px] text-ink-muted lg:flex"
            >
              <Link href="/privacy" className={utilityLink}>
                Privacy Notice
              </Link>
              {isOwner ? (
                <Link href="/owner" className={utilityLink}>
                  Owner
                </Link>
              ) : null}
            </nav>
          ) : null}
        </aside>

        {!selectedInbox ? (
          <div className="flex flex-col items-center justify-center gap-3 p-10 text-center lg:col-span-2">
            <span className={emptyIcon}>
              <Inbox aria-hidden="true" className="h-6 w-6" />
            </span>
            <h2 className="text-[20px] font-semibold tracking-[-0.2px] text-ink">
              {isMember ? "Create your first address" : "Select an inbox to inspect"}
            </h2>
            <p className="max-w-[46ch] text-[14px] leading-[22px] text-ink-muted">
              {isMember
                ? "Type a name in the bar above, or generate a random address. It never expires on a timer and keeps its newest 100 messages."
                : "Choose an inbox from the list. Every view, export, and deletion is recorded in the audit log."}
            </p>
            {isMember ? (
              <Button variant="soft" onClick={() => handleCreateInbox()} disabled={createDisabled}>
                <Dices aria-hidden="true" className="h-4 w-4" />
                {creating ? "Creating…" : "Create random address"}
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <section
              aria-label="Messages"
              className="flex min-h-0 min-w-0 flex-col border-b lg:border-r lg:border-b-0"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-surface-low px-4 py-3">
                <div className="flex items-center gap-2">
                  <h2
                    ref={messagesHeadingRef}
                    tabIndex={-1}
                    className="rounded-lg text-[15px] font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    Messages
                  </h2>
                  <span className="rounded-full bg-primary-container px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap text-on-primary-container tabular-nums">
                    {messageCount} / {maxMessagesPerInbox}
                  </span>
                </div>
                {burstSecondsLeft > 0 ? (
                  <span className="text-[12px] font-medium whitespace-nowrap text-secondary lg:max-xl:hidden">
                    Checking every 5s
                  </span>
                ) : null}
              </div>

              <div className="flex flex-col gap-1.5 p-2 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                {loadingList && messages.length === 0 ? (
                  <p className="p-6 text-center text-[13px] text-ink-muted">Loading…</p>
                ) : messages.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
                    <span className={emptyIcon}>
                      <Mail aria-hidden="true" className="h-6 w-6" />
                    </span>
                    <p className="text-[14px] font-semibold text-ink">
                      {selectedInbox.status === "active" ? "No messages yet" : "No messages"}
                    </p>
                    <p className="text-[13px] leading-[20px] text-ink-muted">
                      {selectedInbox.status === "active"
                        ? "Send mail to this address, then choose Refresh, or Wait for mail to check for 90 seconds. Nothing is checked in the background."
                        : "This inbox was deleted along with its messages. It no longer receives mail."}
                    </p>
                  </div>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {messages.map((msg) => {
                      const active = msg.id === selectedMessageId;
                      const sender = parseSenderDisplay(msg.sender, msg.envelopeFrom);
                      const subject = msg.subject?.trim();
                      return (
                        <li key={msg.id}>
                          <button
                            type="button"
                            onClick={() => void openMessage(selectedInbox.id, msg.id)}
                            aria-current={active ? "true" : undefined}
                            data-message-id={msg.id}
                            className={`pm-btn flex w-full min-w-0 flex-col rounded-2xl border p-3.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                              active
                                ? "border-primary bg-surface-lowest"
                                : "border-transparent bg-surface-low hover:border-border hover:bg-surface-container"
                            }`}
                          >
                            <span className="flex w-full min-w-0 items-baseline justify-between gap-3">
                              <span className="min-w-0 truncate text-[14px] font-semibold text-ink">
                                {sender.name}
                              </span>
                              <span className="shrink-0 text-[12px] text-ink-muted">
                                {hydrated ? formatRelative(msg.receivedAt) : ""}
                              </span>
                            </span>
                            {sender.email && hasSeparateEmail(sender) ? (
                              <span
                                title={sender.email}
                                className="w-full truncate font-mono text-[12px] text-ink-muted"
                              >
                                {sender.email}
                              </span>
                            ) : null}
                            <span
                              className={`mt-1 line-clamp-2 w-full text-[14px] leading-[20px] break-words ${subject ? "text-ink" : "text-ink-muted"}`}
                            >
                              {subject || "(No subject)"}
                            </span>
                            <span className="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
                              {msg.attachmentCount > 0 ? (
                                <Badge tone="neutral">
                                  <Paperclip aria-hidden="true" className="h-3 w-3" />
                                  {msg.attachmentCount}
                                </Badge>
                              ) : null}
                              {msg.otpCount > 0 ? (
                                <Badge tone="primary">{msg.otpCount} OTP?</Badge>
                              ) : null}
                              {msg.bodyTruncated ? (
                                <Badge tone="warning">
                                  <AlertTriangle aria-hidden="true" className="h-3 w-3" />
                                  64 KiB cap
                                </Badge>
                              ) : null}
                              {viewMode === "security" && msg.authSummary.available ? (
                                <Badge tone="neutral">
                                  dmarc:{msg.authSummary.dmarc ?? "none"}
                                </Badge>
                              ) : null}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {nextCursor ? (
                  <Button
                    variant="tonal"
                    size="sm"
                    disabled={loadingMore}
                    onClick={() => void fetchMessages(selectedInbox.id, { cursor: nextCursor })}
                    className="w-full shrink-0"
                  >
                    {loadingMore ? "Loading older…" : "Load older messages"}
                  </Button>
                ) : null}
              </div>
            </section>

            <div
              ref={readerRef}
              className={`min-w-0 p-3 sm:p-4 lg:min-h-0 lg:overflow-y-auto ${
                selectedMessageId ? "pm-reader-open" : "max-lg:hidden"
              }`}
            >
              {selectedMessageId ? (
                <div className="sticky -top-3 z-10 -mx-3 -mt-3 mb-3 sm:-top-4 border-b bg-surface-lowest px-3 py-2 sm:-mx-4 sm:-mt-4 sm:mb-4 sm:px-4 lg:hidden">
                  <button
                    ref={backButtonRef}
                    type="button"
                    onClick={closeMessage}
                    className={buttonClass("tonal", "md")}
                  >
                    <ArrowLeft aria-hidden="true" className="h-4 w-4" />
                    Back to messages
                  </button>
                </div>
              ) : null}
              {selectedMessageId && workspaceError ? (
                <Notice tone="error" role="alert" className="mb-3 lg:hidden">
                  {workspaceError}
                </Notice>
              ) : null}
              <MessageDetailPane
                message={selectedMessage}
                loading={loadingDetail}
                viewMode={viewMode}
                onDelete={(messageId) => void handleDeleteMessage(messageId)}
              />
            </div>
          </>
        )}
      </Body>

      <ConfirmDialog
        open={confirmClearMessages}
        title="Clear all messages?"
        confirmLabel="Clear messages"
        busy={clearingMessages}
        onClose={() => setConfirmClearMessages(false)}
        onConfirm={() => void handleClearMessages()}
      >
        <p>
          Delete {messageCount === 1 ? "the only message" : `all ${messageCount} messages`} in{" "}
          <span className="font-mono break-all text-ink">{selectedInbox?.address}</span>? The
          address stays active and continues receiving mail.
        </p>
        <p className="mt-2 font-semibold text-ink">Cleared messages cannot be recovered.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDeleteInbox}
        title="Delete this inbox permanently?"
        confirmLabel="Delete inbox"
        busy={deletingInbox}
        onClose={() => setConfirmDeleteInbox(false)}
        onConfirm={() => void handleDeleteInbox()}
      >
        <p>
          Deleting <span className="font-mono text-ink">{selectedInbox?.address}</span> removes all
          stored messages in it.
        </p>
        <p className="mt-2 font-semibold text-ink">
          Deleted addresses remain permanently reserved as tombstones and are NEVER reused or
          reassigned.
        </p>
      </ConfirmDialog>
    </div>
  );
}
