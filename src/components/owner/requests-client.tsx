"use client";

import Link from "next/link";
import { Check, RefreshCw, Trash2, UserCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { apiFetch, errorMessage, formatDateTime } from "@/components/ui/client-utils";
import { ConfirmDialog } from "@/components/ui/modal";
import { Badge, Notice } from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";
import type { InviteRequestRecord } from "@/lib/services/invites";

function statusTone(status: InviteRequestRecord["status"]): "warning" | "success" | "neutral" {
  if (status === "pending") {
    return "warning";
  }
  if (status === "approved") {
    return "success";
  }
  return "neutral";
}

function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

export function RequestsClient() {
  const { notify } = useToast();
  const [requests, setRequests] = useState<InviteRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InviteRequestRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await apiFetch<{ requests: InviteRequestRecord[] }>("/api/owner/requests");
      setRequests(data.requests);
    } catch (error) {
      const message = errorMessage(error, "Unable to load invite requests.");
      setLoadError(message);
      notify(message, "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const handleResolve = useCallback(
    async (request: InviteRequestRecord, status: "approved" | "declined") => {
      setUpdatingId(request.id);
      try {
        const result = await apiFetch<{ request: InviteRequestRecord }>(
          `/api/owner/requests/${encodeURIComponent(request.id)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ status }),
          },
        );
        setRequests((current) =>
          current.map((item) => (item.id === result.request.id ? result.request : item)),
        );
        notify(
          status === "approved"
            ? "Request marked approved. Create an invite in Invites and share it out-of-band."
            : "Request declined.",
          "success",
        );
      } catch (error) {
        notify(errorMessage(error, "Failed to update request status."), "error");
      } finally {
        setUpdatingId(null);
      }
    },
    [notify],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    try {
      const result = await apiFetch<{ id: string; deleted: true }>(
        `/api/owner/requests/${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" },
      );
      setRequests((current) => current.filter((item) => item.id !== result.id));
      setDeleteTarget(null);
      notify("Invite request deleted.", "success");
    } catch (error) {
      notify(errorMessage(error, "Failed to delete invite request."), "error");
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, notify]);

  const pendingCount = requests.filter((item) => item.status === "pending").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={pendingCount > 0 ? "warning" : "neutral"}>{pendingCount} pending</Badge>
          <Badge tone="neutral">{requests.length} total</Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/owner/invites" className={buttonClass("primary", "sm")}>
            Open invites
          </Link>
          <Button variant="tonal" size="sm" onClick={loadRequests} disabled={loading}>
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      <Notice tone="info" title="30-day automatic deletion · no automatic delivery">
        Every invite request is automatically deleted 30 days after submission, whether pending or
        resolved. Approving a request does <strong>not</strong> send anything — create a code in{" "}
        <Link
          href="/owner/invites"
          className="font-semibold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          Invites
        </Link>{" "}
        and share it out-of-band.
      </Notice>

      {loadError ? (
        <Notice tone="error" role="alert" title="Could not load requests">
          {loadError}
        </Notice>
      ) : null}

      {loading && requests.length === 0 ? (
        <div className="rounded-2xl bg-surface-lowest px-6 py-12 text-center text-[14px] text-ink-muted border shadow-soft">
          Loading invite requests…
        </div>
      ) : requests.length === 0 ? (
        <div className="pm-enter flex flex-col items-center rounded-2xl bg-surface-lowest px-6 py-14 text-center border shadow-soft">
          <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-surface-container text-primary">
            <UserCheck aria-hidden="true" className="h-6 w-6" />
          </span>
          <p className="font-display font-semibold text-[18px] text-ink">No invite requests</p>
          <p className="mt-1 max-w-[440px] text-[14px] text-ink-muted">
            Submissions from the public Request an invite form will appear here for review.
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {requests.map((request, index) => {
            const busy = updatingId === request.id;
            return (
              <li
                key={request.id}
                className="pm-enter rounded-2xl bg-surface-lowest p-5 border shadow-soft"
                style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={statusTone(request.status)}>{request.status}</Badge>
                      <Badge tone="neutral">{request.contactMethod}</Badge>
                      <span className="font-mono text-[12px] text-ink-muted" title={request.id}>
                        {shortId(request.id)}
                      </span>
                    </div>

                    <p className="font-mono text-[15px] font-semibold break-all text-ink">
                      {request.contactValue}
                    </p>

                    {request.note ? (
                      <div className="rounded-xl bg-surface-low px-3.5 py-2.5">
                        <p className="text-[11px] font-semibold tracking-[0.4px] text-ink-muted uppercase">
                          Note (plain text)
                        </p>
                        <p className="mt-1 text-[14px] leading-[22px] whitespace-pre-wrap break-words text-ink">
                          {request.note}
                        </p>
                      </div>
                    ) : null}

                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-muted">
                      <span>Submitted {formatDateTime(request.createdAt)}</span>
                      {request.resolvedAt ? (
                        <span>Resolved {formatDateTime(request.resolvedAt)}</span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy || request.status === "approved"}
                      onClick={() => handleResolve(request, "approved")}
                    >
                      <Check aria-hidden="true" className="h-3.5 w-3.5" />
                      Approve
                    </Button>
                    <Button
                      variant="tonal"
                      size="sm"
                      disabled={busy || request.status === "declined"}
                      onClick={() => handleResolve(request, "declined")}
                    >
                      <X aria-hidden="true" className="h-3.5 w-3.5" />
                      Decline
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => setDeleteTarget(request)}
                      className="text-error hover:bg-error-container hover:text-on-error-container"
                    >
                      <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                      Delete early
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete invite request early?"
        confirmLabel="Delete request"
        tone="danger"
        busy={deleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      >
        <p>
          This permanently removes request{" "}
          <span className="font-mono text-ink">{deleteTarget ? shortId(deleteTarget.id) : ""}</span>{" "}
          before the 30-day automatic deletion deadline. This action is recorded in the audit log.
        </p>
      </ConfirmDialog>
    </div>
  );
}
