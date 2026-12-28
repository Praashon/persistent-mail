"use client";

import { ChevronDown, RefreshCw, ScrollText } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch, errorMessage, formatDateTime } from "@/components/ui/client-utils";
import { Badge, Notice } from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";
import type { AuditEventRecord } from "@/lib/services/owner";

const PAGE_SIZE = 50;
const MAX_METADATA_CHARS = 600;

interface AuditPageResponse {
  events: AuditEventRecord[];
  nextCursor: string | null;
}

function shortId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 8)}…` : id;
}

function formatMetadata(
  metadata: Record<string, unknown>,
): { text: string; truncated: boolean } | null {
  if (!metadata || Object.keys(metadata).length === 0) {
    return null;
  }
  let pretty = "";
  try {
    pretty = JSON.stringify(metadata, null, 2);
  } catch {
    return { text: "[unserializable metadata]", truncated: false };
  }
  if (pretty.length > MAX_METADATA_CHARS) {
    return { text: `${pretty.slice(0, MAX_METADATA_CHARS)}…`, truncated: true };
  }
  return { text: pretty, truncated: false };
}

export function AuditClient() {
  const { notify } = useToast();
  const [events, setEvents] = useState<AuditEventRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await apiFetch<AuditPageResponse>(`/api/owner/audit?limit=${PAGE_SIZE}`);
      setEvents(data.events);
      setNextCursor(data.nextCursor);
    } catch (error) {
      const message = errorMessage(error, "Unable to load audit log.");
      setLoadError(message);
      notify(message, "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const handleLoadOlder = useCallback(async () => {
    if (!nextCursor) {
      return;
    }
    setLoadingMore(true);
    try {
      const data = await apiFetch<AuditPageResponse>(
        `/api/owner/audit?limit=${PAGE_SIZE}&cursor=${encodeURIComponent(nextCursor)}`,
      );
      setEvents((current) => {
        const seen = new Set(current.map((item) => item.id));
        const appended = data.events.filter((item) => !seen.has(item.id));
        return [...current, ...appended];
      });
      setNextCursor(data.nextCursor);
    } catch (error) {
      notify(errorMessage(error, "Failed to load older audit events."), "error");
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, notify]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="secondary">{events.length} loaded</Badge>
          {nextCursor ? <Badge tone="neutral">More available</Badge> : null}
        </div>
        <Button variant="tonal" size="sm" onClick={loadInitial} disabled={loading || loadingMore}>
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      <Notice tone="info" title="90-day retention · no message bodies or secrets">
        Audit events are retained for 90 days and removed by the daily housekeeping job. Message
        bodies, OAuth credentials, webhook secrets, invite codes, and raw IP addresses are never
        logged.
      </Notice>

      {loadError ? (
        <Notice tone="error" role="alert" title="Could not load audit log">
          {loadError}
        </Notice>
      ) : null}

      <section
        aria-label="Audit events"
        className="pm-enter overflow-hidden rounded-2xl bg-surface-lowest border shadow-soft"
      >
        {loading && events.length === 0 ? (
          <div className="px-6 py-12 text-center text-[14px] text-ink-muted">
            Loading audit events…
          </div>
        ) : events.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-surface-container text-primary">
              <ScrollText aria-hidden="true" className="h-6 w-6" />
            </span>
            <p className="font-display font-semibold text-[18px] text-ink">
              No audit events recorded yet
            </p>
          </div>
        ) : (
          <div
            tabIndex={0}
            className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
          >
            <table className="w-full min-w-[860px] border-collapse text-left text-[13px]">
              <thead className="bg-surface-low text-[12px] font-semibold tracking-[0.4px] text-ink-muted uppercase">
                <tr>
                  <th scope="col" className="px-5 py-3">
                    Timestamp
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Actor
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Action
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Target
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Metadata
                  </th>
                </tr>
              </thead>
              <tbody>
                {events.map((event, index) => {
                  const formatted = formatMetadata(event.metadata);
                  return (
                    <tr
                      key={event.id}
                      className={`align-top ${index % 2 === 1 ? "bg-surface-low/50" : "bg-surface-lowest"}`}
                    >
                      <td className="px-5 py-3.5 whitespace-nowrap text-ink-muted">
                        {formatDateTime(event.createdAt)}
                      </td>
                      <td className="px-5 py-3.5">
                        {event.actorEmail ? (
                          <span className="font-mono break-all text-ink">{event.actorEmail}</span>
                        ) : (
                          <Badge tone="neutral">system</Badge>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="rounded-lg bg-surface-container px-2 py-0.5 font-mono text-[12px] font-semibold text-ink">
                          {event.action}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-ink">{event.targetType}</div>
                          {event.targetId ? (
                            <div
                              className="font-mono text-[12px] text-ink-muted"
                              title={event.targetId}
                            >
                              {shortId(event.targetId)}
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        {formatted ? (
                          <div>
                            <pre className="max-h-40 max-w-[380px] overflow-x-auto overflow-y-auto rounded-lg bg-surface-low px-3 py-2 font-mono text-[12px] leading-[18px] whitespace-pre-wrap break-words text-ink-muted">
                              {formatted.text}
                            </pre>
                            {formatted.truncated ? (
                              <span className="mt-1 block text-[11px] text-ink-muted">
                                Truncated to {MAX_METADATA_CHARS} characters
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {nextCursor ? (
        <div className="flex justify-center">
          <Button variant="tonal" onClick={handleLoadOlder} disabled={loadingMore}>
            <ChevronDown aria-hidden="true" className="h-4 w-4" />
            {loadingMore ? "Loading older events…" : "Load older"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
