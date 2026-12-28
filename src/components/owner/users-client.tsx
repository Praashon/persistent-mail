"use client";

import { RefreshCw, ShieldCheck, UserCheck, UserX, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch, errorMessage, formatDateTime } from "@/components/ui/client-utils";
import { ConfirmDialog } from "@/components/ui/modal";
import { Badge, Notice } from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";
import type { OwnerUserRecord } from "@/lib/services/owner";

interface PendingStatusChange {
  user: OwnerUserRecord;
  nextStatus: "active" | "disabled";
}

export function UsersClient({ currentOwnerId }: { currentOwnerId: string }) {
  const { notify } = useToast();
  const [users, setUsers] = useState<OwnerUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingChange, setPendingChange] = useState<PendingStatusChange | null>(null);
  const [updating, setUpdating] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await apiFetch<{ users: OwnerUserRecord[] }>("/api/owner/users");
      setUsers(data.users);
    } catch (error) {
      const message = errorMessage(error, "Unable to load users.");
      setLoadError(message);
      notify(message, "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleConfirmChange = useCallback(async () => {
    if (!pendingChange) {
      return;
    }
    setUpdating(true);
    try {
      const result = await apiFetch<{ user: Omit<OwnerUserRecord, "activeInboxCount"> }>(
        `/api/owner/users/${encodeURIComponent(pendingChange.user.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: pendingChange.nextStatus }),
        },
      );
      setUsers((current) =>
        current.map((item) =>
          item.id === result.user.id
            ? { ...result.user, activeInboxCount: item.activeInboxCount }
            : item,
        ),
      );
      notify(
        pendingChange.nextStatus === "disabled" ? "Account disabled." : "Account enabled.",
        "success",
      );
      setPendingChange(null);
    } catch (error) {
      notify(errorMessage(error, "Failed to update account status."), "error");
      setPendingChange(null);
    } finally {
      setUpdating(false);
    }
  }, [notify, pendingChange]);

  const activeCount = users.filter((item) => item.status === "active").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success">{activeCount} active</Badge>
          <Badge tone="neutral">{users.length} total</Badge>
        </div>
        <Button variant="tonal" size="sm" onClick={loadUsers} disabled={loading}>
          <RefreshCw aria-hidden="true" className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      <Notice tone="info" title="Owner protection & retention">
        Owner accounts and your own signed-in account cannot be disabled from this panel. Disabling
        a member blocks sign-in and inbox access until re-enabled without deleting their reserved
        addresses or messages. Every change is audit-logged.
      </Notice>

      {loadError ? (
        <Notice tone="error" role="alert" title="Could not load users">
          {loadError}
        </Notice>
      ) : null}

      <section
        aria-label="User accounts"
        className="pm-enter overflow-hidden rounded-2xl bg-surface-lowest border shadow-soft"
      >
        {loading && users.length === 0 ? (
          <div className="px-6 py-12 text-center text-[14px] text-ink-muted">Loading accounts…</div>
        ) : users.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-surface-container text-primary">
              <Users aria-hidden="true" className="h-6 w-6" />
            </span>
            <p className="font-display font-semibold text-[18px] text-ink">
              No user accounts found
            </p>
          </div>
        ) : (
          <div
            tabIndex={0}
            className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
          >
            <table className="w-full min-w-[820px] border-collapse text-left text-[14px]">
              <thead className="bg-surface-low text-[12px] font-semibold tracking-[0.4px] text-ink-muted uppercase">
                <tr>
                  <th scope="col" className="px-5 py-3">
                    Email
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Role
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Active inboxes
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Disclosure accepted
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Created
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {users.map((user, index) => {
                  const isSelf = user.id === currentOwnerId;
                  const isOwner = user.role === "owner";
                  const protectedAccount = isSelf || isOwner;
                  const nextStatus: "active" | "disabled" =
                    user.status === "active" ? "disabled" : "active";
                  const protectionReason = isSelf
                    ? "You cannot disable your own account."
                    : "Owner accounts are protected.";

                  return (
                    <tr
                      key={user.id}
                      className={index % 2 === 1 ? "bg-surface-low/50" : "bg-surface-lowest"}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[13px] break-all text-ink">
                            {user.email}
                          </span>
                          {isSelf ? <Badge tone="primary">You</Badge> : null}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={isOwner ? "secondary" : "neutral"}>
                          {isOwner ? <ShieldCheck aria-hidden="true" className="h-3 w-3" /> : null}
                          {user.role}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={user.status === "active" ? "success" : "error"}>
                          {user.status}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-[13px] text-ink">
                        {user.activeInboxCount}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-ink-muted">
                        {formatDateTime(user.disclosureAcceptedAt)}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap text-ink-muted">
                        {formatDateTime(user.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {protectedAccount ? (
                          <div className="inline-flex flex-col items-end gap-1">
                            <Button
                              variant="tonal"
                              size="sm"
                              disabled
                              title={protectionReason}
                              aria-describedby={`protected-reason-${user.id}`}
                            >
                              {user.status === "active" ? "Disable" : "Enable"}
                            </Button>
                            <span
                              id={`protected-reason-${user.id}`}
                              className="text-[11px] text-ink-muted"
                            >
                              {protectionReason}
                            </span>
                          </div>
                        ) : (
                          <Button
                            variant={nextStatus === "disabled" ? "ghost" : "primary"}
                            size="sm"
                            onClick={() => setPendingChange({ user, nextStatus })}
                            className={
                              nextStatus === "disabled"
                                ? "text-error hover:bg-error-container hover:text-on-error-container"
                                : ""
                            }
                          >
                            {nextStatus === "disabled" ? (
                              <UserX aria-hidden="true" className="h-3.5 w-3.5" />
                            ) : (
                              <UserCheck aria-hidden="true" className="h-3.5 w-3.5" />
                            )}
                            {nextStatus === "disabled" ? "Disable" : "Enable"}
                          </Button>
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

      <ConfirmDialog
        open={pendingChange !== null}
        title={
          pendingChange?.nextStatus === "disabled"
            ? "Disable member account?"
            : "Enable member account?"
        }
        confirmLabel={
          pendingChange?.nextStatus === "disabled" ? "Disable account" : "Enable account"
        }
        tone={pendingChange?.nextStatus === "disabled" ? "danger" : "primary"}
        busy={updating}
        onClose={() => setPendingChange(null)}
        onConfirm={handleConfirmChange}
      >
        {pendingChange?.nextStatus === "disabled" ? (
          <p>
            Disable <span className="font-mono text-ink">{pendingChange.user.email}</span>? They
            will immediately lose access to their account and inboxes until re-enabled. Existing
            addresses and messages stay retained.
          </p>
        ) : (
          <p>
            Re-enable <span className="font-mono text-ink">{pendingChange?.user.email ?? ""}</span>?
            Active accounts count toward the configured global account cap.
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}
