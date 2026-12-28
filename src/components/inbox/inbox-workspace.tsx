"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Download,
  Inbox,
  LayoutGrid,
  Paperclip,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type {
  InboxSummary,
  MessageDetail,
  MessageSummary,
  PaginatedMessages,
} from "@/lib/services/inboxes";
import { MessageDetailPane } from "@/components/inbox/message-detail";
import { hasSeparateEmail, parseSenderDisplay } from "@/components/inbox/sender-utils";
import { Button, buttonClass, inputClass, labelClass } from "@/components/ui/button";
import { CharacterStage } from "@/components/ui/character-stage";
import { apiFetch, errorMessage, formatRelative } from "@/components/ui/client-utils";
import { copyText, CopyButton } from "@/components/ui/copy-button";
import { ConfirmDialog } from "@/components/ui/modal";
import { Badge, Notice } from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";

const VIEW_STORAGE_KEY = "pm-inbox-view";
const BURST_DURATION_SECONDS = 90;
const BURST_INTERVAL_MS = 5_000;

type ViewMode = "minimal" | "security";

export function InboxWorkspace({
  mode,
  initialInboxes,
  initialInboxId,
  mailDomain,
  maxInboxesPerAccount,
  maxActiveInboxesGlobal,
  maxMessagesPerInbox,
  apiBase,
  routeBase,
}: {
  mode: "member" | "owner";
  initialInboxes: InboxSummary[];
  initialInboxId?: string;
  /** Shown beside the name field; only member mode can create inboxes. */
  mailDomain?: string;
  maxInboxesPerAccount: number;
  maxActiveInboxesGlobal: number;
  maxMessagesPerInbox: number;
  apiBase: "/api/inboxes" | "/api/owner/inboxes";
  routeBase: "/inboxes" | "/owner/inboxes";
}) {
  const router = useRouter();
  const { notify } = useToast();

  const [inboxes, setInboxes] = useState<InboxSummary[]>(initialInboxes);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(
    initialInboxId ?? initialInboxes[0]?.id ?? null,
  );
  const [viewMode, setViewMode] = useState<ViewMode>("minimal");

  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [evictionWarning, setEvictionWarning] = useState(false);
  const [messageCount, setMessageCount] = useState(0);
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
  const [deletingMessage, setDeletingMessage] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [burstSecondsLeft, setBurstSecondsLeft] = useState(0);
  const burstPollRef = useRef<number | null>(null);
  const burstTickRef = useRef<number | null>(null);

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

  const fetchMessages = useCallback(
    async (inboxId: string, opts?: { cursor?: string; silent?: boolean }) => {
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
        const page = await apiFetch<PaginatedMessages>(`${apiBase}/${inboxId}/messages${query}`);
        setInboxes((prev) => prev.map((item) => (item.id === page.inbox.id ? page.inbox : item)));
        setMessageCount(page.messageCount);
        setEvictionWarning(page.evictionWarning);
        if (opts?.cursor) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            return [...prev, ...page.messages.filter((m) => !seen.has(m.id))];
          });
          setNextCursor(page.nextCursor);
        } else {
          setMessages(page.messages);
          setNextCursor(page.nextCursor);
        }
      } catch (err) {
        if (!opts?.silent) {
          setWorkspaceError(errorMessage(err, "Failed to load messages."));
        }
      } finally {
        setLoadingList(false);
        setLoadingMore(false);
      }
    },
    [apiBase],
  );

  // Load messages when the selected inbox changes.
  useEffect(() => {
    stopBurst();
    setSelectedMessageId(null);
    setSelectedMessage(null);
    setMessages([]);
    setNextCursor(null);
    if (!selectedInboxId) {
      setMessageCount(0);
      setEvictionWarning(false);
      return;
    }
    void fetchMessages(selectedInboxId);
  }, [fetchMessages, selectedInboxId, stopBurst]);

  const openMessage = useCallback(
    async (inboxId: string, messageId: string) => {
      setSelectedMessageId(messageId);
      setLoadingDetail(true);
      setWorkspaceError(null);
      try {
        const res = await apiFetch<{ message: MessageDetail }>(
          `${apiBase}/${inboxId}/messages/${messageId}`,
        );
        setSelectedMessage(res.message);
      } catch (err) {
        setSelectedMessage(null);
        setWorkspaceError(errorMessage(err, "Failed to load message."));
      } finally {
        setLoadingDetail(false);
      }
    },
    [apiBase],
  );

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
      router.replace(`${routeBase}/${res.inbox.id}`);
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
        router.replace(nextId ? `${routeBase}/${nextId}` : routeBase);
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
    if (!selectedInboxId) {
      return;
    }
    setDeletingMessage(true);
    setWorkspaceError(null);
    try {
      await apiFetch(`${apiBase}/${selectedInboxId}/messages/${messageId}`, {
        method: "DELETE",
      });
      setMessages((prev) => prev.filter((item) => item.id !== messageId));
      setMessageCount((prev) => Math.max(0, prev - 1));
      setInboxes((prev) =>
        prev.map((item) =>
          item.id === selectedInboxId
            ? { ...item, messageCount: Math.max(0, item.messageCount - 1) }
            : item,
        ),
      );
      if (selectedMessageId === messageId) {
        setSelectedMessageId(null);
        setSelectedMessage(null);
      }
      notify("Message deleted.", "success");
    } catch (err) {
      const msg = errorMessage(err, "Could not delete message.");
      setWorkspaceError(msg);
      notify(msg, "error");
    } finally {
      setDeletingMessage(false);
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

  return (
    <div className="flex flex-col gap-4">
      {mode === "owner" ? (
        <Notice tone="owner" title="Owner Inspection Mode">
          <span className="flex items-center gap-2">
            <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
            All reads, exports, and deletions in this view use the audited owner routes and are
            recorded in the audit log.
          </span>
        </Notice>
      ) : null}

      {workspaceError ? (
        <Notice tone="error" role="alert">
          {workspaceError}
        </Notice>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left rail: inbox list */}
        <aside
          aria-label="Inboxes"
          className="flex flex-col gap-3 rounded-[14px] bg-surface-low p-4 shadow-soft lg:col-span-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
              <Inbox aria-hidden="true" className="h-4 w-4 text-primary" />
              {mode === "owner" ? "All inboxes" : "Your inboxes"}
            </h2>
            <Badge tone={atAccountCap ? "warning" : "neutral"}>
              {mode === "owner"
                ? `${activeCount}/${maxActiveInboxesGlobal}`
                : `${activeCount}/${maxInboxesPerAccount}`}
            </Badge>
          </div>

          {mode === "member" ? (
            <form onSubmit={handleCustomSubmit} noValidate className="flex flex-col gap-2">
              <label htmlFor="custom-local-part" className={labelClass}>
                New address
              </label>
              <div>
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
                  placeholder="netflix, github, shopping…"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  readOnly={creating}
                  disabled={atAccountCap}
                  aria-invalid={createError ? true : undefined}
                  aria-describedby="custom-local-part-domain custom-local-part-hint"
                  className={`${inputClass} bg-surface-lowest font-mono`}
                />
                <p
                  id="custom-local-part-domain"
                  className="mt-1 font-mono text-[12px] break-all text-ink-muted"
                >
                  @{mailDomain}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={creating || atAccountCap}
                  className="flex-1"
                >
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  {creating ? "Creating…" : "Create"}
                </Button>
                <Button
                  variant="tonal"
                  size="md"
                  onClick={() => handleCreateInbox()}
                  disabled={creating || atAccountCap}
                  aria-label="Create a random address"
                >
                  Random
                </Button>
              </div>
              <p
                id="custom-local-part-hint"
                className={`text-[12px] leading-[17px] ${createError ? "font-semibold text-error" : "text-ink-muted"}`}
              >
                {createError ??
                  (atAccountCap
                    ? `You have reached the ${maxInboxesPerAccount}-inbox limit. Delete one to create another.`
                    : "2–64 letters, numbers, dots, hyphens, or underscores. Deleted names cannot be reused.")}
              </p>
            </form>
          ) : null}

          <div className="flex flex-col gap-1.5">
            {inboxes.length === 0 ? (
              <p className="rounded-[10px] bg-surface-lowest p-3 text-[13px] text-ink-muted">
                No inboxes yet.
              </p>
            ) : (
              inboxes.map((inbox) => {
                const active = inbox.id === selectedInboxId;
                return (
                  <Link
                    key={inbox.id}
                    href={`${routeBase}/${inbox.id}`}
                    onClick={() => setSelectedInboxId(inbox.id)}
                    className={`cairn-btn flex flex-col gap-1 rounded-[10px] px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                      active
                        ? "bg-primary text-on-primary shadow-teal"
                        : "bg-surface-lowest text-ink hover:bg-surface-container"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[12px] font-medium">
                        {inbox.localPart}
                      </span>
                      <span
                        className={`rounded-[6px] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                          inbox.status === "deleted"
                            ? "bg-error-container text-on-error-container"
                            : inbox.evictionWarning
                              ? "bg-warning text-on-warning"
                              : active
                                ? "bg-on-primary/15 text-on-primary"
                                : "bg-surface-container text-ink-muted"
                        }`}
                      >
                        {inbox.status === "deleted"
                          ? "deleted"
                          : `${inbox.messageCount}/${inbox.maxMessages}`}
                      </span>
                    </div>
                    {mode === "owner" && inbox.ownerEmail ? (
                      <span
                        className={`truncate text-[11px] ${active ? "text-on-primary/80" : "text-ink-muted"}`}
                      >
                        {inbox.ownerEmail}
                      </span>
                    ) : null}
                  </Link>
                );
              })
            )}
          </div>

          <p className="mt-auto pt-2 text-[11px] leading-[16px] text-ink-muted">
            {mode === "member"
              ? "Active addresses never expire on a timer. The owner can inspect all messages (audit-logged)."
              : "Deleted addresses stay permanently reserved as tombstones."}
          </p>
        </aside>

        {/* Main workspace: toolbar + list + detail */}
        <div className="flex flex-col gap-4 lg:col-span-9">
          {!selectedInbox ? (
            <div className="cairn-enter flex flex-col items-center justify-center gap-4 rounded-[14px] bg-surface-lowest p-10 text-center shadow-lift">
              <CharacterStage
                name="key-keeper"
                alt="3D character holding a key ready to create an inbox"
                size={180}
                tone="teal"
                className="h-48 w-48"
              />
              <h2 className="font-display text-[26px] leading-8 text-ink">
                {mode === "owner" ? "Select an inbox to inspect" : "Create your first alias inbox"}
              </h2>
              <p className="max-w-[440px] text-[14px] leading-[22px] text-ink-muted">
                {mode === "owner"
                  ? "Choose an inbox from the left rail. Every view, export, and deletion is recorded in the audit log."
                  : "Choose a name under Your inboxes, or generate a random address here. It stays yours with no time expiry and keeps the newest 100 messages."}
              </p>
              {mode === "member" ? (
                <Button
                  variant="tonal"
                  size="lg"
                  onClick={() => handleCreateInbox()}
                  disabled={creating}
                >
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  {creating ? "Creating…" : "Create random address"}
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              {/* Toolbar */}
              <div className="flex flex-col gap-3 rounded-[14px] bg-surface-lowest p-4 shadow-soft">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold tracking-[0.5px] text-ink-muted uppercase">
                      {selectedInbox.status === "deleted"
                        ? "Deleted tombstone address (never reused)"
                        : "Active receive-only address"}
                    </p>
                    <p className="mt-0.5 font-mono text-[14px] font-semibold break-all text-primary sm:text-[15px]">
                      {selectedInbox.address}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyButton
                      value={selectedInbox.address}
                      label="Copy (C)"
                      copiedMessage="Inbox address copied"
                      variant="primary"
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
                      Refresh (R)
                    </Button>
                    {selectedInbox.status === "active" ? (
                      burstSecondsLeft > 0 ? (
                        <Button variant="warning" size="sm" onClick={stopBurst}>
                          <span
                            aria-hidden="true"
                            className="cairn-pulse-dot h-2 w-2 rounded-[2px] bg-on-warning"
                          />
                          <span className="font-mono tabular-nums">Stop ({burstSecondsLeft}s)</span>
                        </Button>
                      ) : (
                        <Button variant="tonal" size="sm" onClick={startBurst}>
                          <Radio aria-hidden="true" className="h-3.5 w-3.5" />
                          Wait for mail (90s)
                        </Button>
                      )
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-surface-low px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[12px] font-semibold text-ink-muted">View:</span>
                    <button
                      type="button"
                      onClick={() => setAndPersistViewMode("minimal")}
                      aria-pressed={viewMode === "minimal"}
                      className={`cairn-btn inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                        viewMode === "minimal"
                          ? "bg-primary text-on-primary shadow-teal"
                          : "bg-surface-lowest text-ink-muted hover:bg-surface-high hover:text-ink"
                      }`}
                    >
                      <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" />
                      Minimal
                    </button>
                    <button
                      type="button"
                      onClick={() => setAndPersistViewMode("security")}
                      aria-pressed={viewMode === "security"}
                      className={`cairn-btn inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                        viewMode === "security"
                          ? "bg-secondary text-on-secondary shadow-violet"
                          : "bg-surface-lowest text-ink-muted hover:bg-surface-high hover:text-ink"
                      }`}
                    >
                      <Shield aria-hidden="true" className="h-3.5 w-3.5" />
                      Security
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={`${apiBase}/${selectedInbox.id}/export?format=json`}
                      className={buttonClass("tonal", "sm")}
                    >
                      <Download aria-hidden="true" className="h-3.5 w-3.5" />
                      Export JSON
                    </a>
                    <a
                      href={`${apiBase}/${selectedInbox.id}/export?format=markdown`}
                      className={buttonClass("tonal", "sm")}
                    >
                      <Download aria-hidden="true" className="h-3.5 w-3.5" />
                      Export MD
                    </a>
                    {selectedInbox.status === "active" ? (
                      <Button
                        variant="tonal"
                        size="sm"
                        disabled={deletingInbox}
                        onClick={() => setConfirmDeleteInbox(true)}
                        className="text-error hover:bg-error-container hover:text-on-error-container"
                      >
                        <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                        Delete inbox
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Eviction warning at >= 90 / 100 */}
              {evictionWarning && selectedInbox.status === "active" ? (
                <Notice tone="warning" role="alert" title="FIFO eviction warning">
                  This inbox has {messageCount} / {maxMessagesPerInbox} messages. When the{" "}
                  {maxMessagesPerInbox + 1}th message arrives, the oldest message will be
                  automatically evicted. Export anything you want to keep.
                </Notice>
              ) : null}

              {/* Security mode accent banner */}
              {viewMode === "security" ? (
                <div className="cairn-enter flex items-center gap-4 rounded-[14px] bg-surface-container p-3.5 shadow-soft">
                  <CharacterStage
                    name="shield-guardian"
                    alt="3D guardian character holding a shield"
                    size={64}
                    tone="violet"
                    className="h-16 w-16 shrink-0"
                  />
                  <div className="text-[13px] leading-[19px] text-ink-muted">
                    <p className="font-semibold text-ink">Security view enabled</p>
                    <p>
                      Cloudflare SPF/DKIM/DMARC authentication summaries stay expanded on every
                      message. Results are informational only — never used for trust or access.
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Message list + Detail pane */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <section
                  aria-label="Messages"
                  className="flex flex-col gap-2 rounded-[14px] bg-surface-low p-3 shadow-soft xl:col-span-5"
                >
                  <div className="flex items-center justify-between px-1">
                    <p className="text-[12px] font-semibold tracking-[0.4px] text-ink-muted uppercase">
                      Messages ({messageCount} / {maxMessagesPerInbox})
                    </p>
                    {burstSecondsLeft > 0 ? (
                      <span className="font-mono text-[11px] font-semibold text-primary">
                        Polling every 5s
                      </span>
                    ) : null}
                  </div>

                  {loadingList && messages.length === 0 ? (
                    <p className="p-4 text-center font-mono text-[13px] text-ink-muted">Loading…</p>
                  ) : messages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-3 rounded-[10px] bg-surface-lowest p-6 text-center">
                      <CharacterStage
                        name="mail-assistant"
                        alt="3D mail assistant character waiting for messages"
                        size={120}
                        tone="neutral"
                        className="h-32 w-32"
                      />
                      <p className="text-[14px] font-semibold text-ink">No messages yet</p>
                      <p className="text-[12px] leading-[18px] text-ink-muted">
                        Send mail to this address, then click Refresh or start the 90-second wait
                        mode. There is no background polling when wait mode is off.
                      </p>
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-2">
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
                              className={`cairn-btn flex w-full items-start gap-3 rounded-[10px] p-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                                active
                                  ? "bg-surface-lowest shadow-teal ring-2 ring-primary/40"
                                  : "bg-surface-lowest/75 hover:bg-surface-lowest"
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[15px] font-semibold ${
                                  active ? "bg-primary text-on-primary" : "bg-surface-high text-ink"
                                }`}
                              >
                                {sender.initial}
                              </span>
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="flex min-w-0 items-baseline justify-between gap-3">
                                  <span className="min-w-0 truncate text-[14px] font-semibold text-ink">
                                    {sender.name}
                                  </span>
                                  <span className="shrink-0 font-mono text-[12px] text-ink-muted">
                                    {formatRelative(msg.receivedAt)}
                                  </span>
                                </span>
                                {sender.email && hasSeparateEmail(sender) ? (
                                  <span
                                    title={sender.email}
                                    className="truncate font-mono text-[12px] text-ink-muted"
                                  >
                                    {sender.email}
                                  </span>
                                ) : null}
                                <span
                                  className={`mt-1.5 line-clamp-2 text-[14px] leading-[20px] font-medium break-words ${subject ? "text-ink" : "text-ink-muted"}`}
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
                      className="mt-1 w-full"
                    >
                      {loadingMore ? "Loading older…" : "Load older messages"}
                    </Button>
                  ) : null}
                </section>

                <div className="xl:col-span-7">
                  <MessageDetailPane
                    message={selectedMessage}
                    loading={loadingDetail}
                    viewMode={viewMode}
                    deleting={deletingMessage}
                    onDelete={(messageId) => void handleDeleteMessage(messageId)}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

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
