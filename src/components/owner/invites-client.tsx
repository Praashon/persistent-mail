"use client";

import { KeyRound, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch, errorMessage, formatDateTime } from "@/components/ui/client-utils";
import { CopyButton } from "@/components/ui/copy-button";
import { ConfirmDialog } from "@/components/ui/modal";
import { Badge, Notice } from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";
import type { InviteRecord } from "@/lib/services/invites";

interface CreatedInvite {
  invite: InviteRecord;
  rawCode: string;
}

function statusBadgeTone(status: InviteRecord["status"]): "success" | "neutral" | "warning" {
  if (status === "active") {
    return "success";
  }
  if (status === "expired") {
    return "warning";
  }
  return "neutral";
}

function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

export function InvitesClient() {
  const { notify } = useToast();
  const [invites, setInvites] = useState<InviteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createdInvite, setCreatedInvite] = useState<CreatedInvite | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<InviteRecord | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadInvites = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await apiFetch<{ invites: InviteRecord[] }>("/api/owner/invites");
      setInvites(data.invites);
    } catch (error) {
      const message = errorMessage(error, "Unable to load invite codes.");
      setLoadError(message);
      notify(message, "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  const handleCreate = useCallback(async () => {
    setCreating(true);
    try {
      const result = await apiFetch<CreatedInvite>("/api/owner/invites", {
        method: "POST",
      });
      // Keep rawCode strictly in ephemeral React state; never log or persist it.
      setCreatedInvite(result);
      setInvites((current) => [result.invite, ...current]);
      notify("Invite code created. Copy it now — it is shown only once.", "success");
    } catch (error) {
      notify(errorMessage(error, "Failed to create invite code."), "error");
    } finally {
      setCreating(false);
    }
  }, [notify]);

  const handleConfirmRevoke = useCallback(async () => {
    if (!revokeTarget) {
      return;
    }
    setRevoking(true);
    try {
      const result = await apiFetch<{ id: string; revoked: true }>(
        `/api/owner/invites/${encodeURIComponent(revokeTarget.id)}`,
        { method: "DELETE" },
      );
      setInvites((current) => current.filter((item) => item.id !== result.id));
      setCreatedInvite((current) => (current?.invite.id === result.id ? null : current));
      setRevokeTarget(null);
      notify("Invite code revoked.", "success");
    } catch (error) {
      notify(errorMessage(error, "Failed to revoke invite code."), "error");
    } finally {
      setRevoking(false);
    }
  }, [notify, revokeTarget]);

  const activeCount = invites.filter((item) => item.status === "active").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="primary">{activeCount} active</Badge>
          <Badge tone="neutral">{invites.length} total</Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="tonal" size="sm" onClick={loadInvites} disabled={loading}>
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Refresh
          </Button>
          <Button variant="primary" size="sm" onClick={handleCreate} disabled={creating}>
            <Plus aria-hidden="true" className="h-4 w-4" />
            {creating ? "Creating…" : "Create invite code"}
          </Button>
        </div>
      </div>

      {createdInvite ? (
        <section
          role="alert"
          aria-labelledby="one-time-code-heading"
          className="pm-pop rounded-2xl bg-secondary p-5 text-on-secondary shadow-lift"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2
                id="one-time-code-heading"
                className="font-display font-semibold text-[20px] leading-6 tracking-[-0.2px]"
              >
                Copy this single-use invite code now
              </h2>
              <p className="mt-1 text-[14px] leading-[22px]">
                This code is <strong>shown only once</strong>, is single-use, and expires in 7 days
                ({formatDateTime(createdInvite.invite.expiresAt)}). Only its hash is stored on the
                server. Share it out-of-band — Persistent Mail never emails or texts invite codes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCreatedInvite(null)}
              aria-label="Dismiss one-time invite code"
              className="rounded-lg p-1 text-on-secondary opacity-80 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <code className="block flex-1 overflow-x-auto rounded-lg bg-surface-lowest px-4 py-3 font-mono text-[15px] font-semibold tracking-[0.5px] text-ink select-all">
              {createdInvite.rawCode}
            </code>
            <CopyButton
              value={createdInvite.rawCode}
              label="Copy code"
              copiedMessage="Invite code copied"
              variant="primary"
              className="h-11 px-4 text-[13px]"
            />
          </div>

          <div className="mt-3 flex justify-end">
            <Button variant="tonal" size="sm" onClick={() => setCreatedInvite(null)}>
              I have saved it — clear from screen
            </Button>
          </div>
        </section>
      ) : null}

      <Notice tone="info" title="Hashed storage & manual sharing">
        Invite codes are cryptographically random, single-use, stored as SHA-256 hashes only, and
        expire after 7 days. Revoking an unused code deletes it immediately and records an audit
        event.
      </Notice>

      {loadError ? (
        <Notice tone="error" role="alert" title="Could not load invites">
          {loadError}
        </Notice>
      ) : null}

      <section
        aria-label="Invite codes"
        className="pm-enter overflow-hidden rounded-2xl bg-surface-lowest border shadow-soft"
      >
        {loading && invites.length === 0 ? (
          <div className="px-6 py-12 text-center text-[14px] text-ink-muted">
            Loading invite codes…
          </div>
        ) : invites.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-surface-container text-primary">
              <KeyRound aria-hidden="true" className="h-6 w-6" />
            </span>
            <p className="font-display font-semibold text-[18px] text-ink">No invite codes yet</p>
            <p className="mt-1 max-w-[420px] text-[14px] text-ink-muted">
              Generate a single-use code when you are ready to invite someone, then share it
              privately out-of-band.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-[14px]">
              <thead className="bg-surface-low text-[12px] font-semibold tracking-[0.4px] text-ink-muted uppercase">
                <tr>
                  <th scope="col" className="px-5 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Invite ID
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Created
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Expires
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Redeemed
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {invites.map((invite, index) => (
                  <tr
                    key={invite.id}
                    className={index % 2 === 1 ? "bg-surface-low/50" : "bg-surface-lowest"}
                  >
                    <td className="px-5 py-3.5">
                      <Badge tone={statusBadgeTone(invite.status)}>{invite.status}</Badge>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-[13px] text-ink" title={invite.id}>
                      {shortId(invite.id)}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap text-ink-muted">
                      {formatDateTime(invite.createdAt)}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap text-ink-muted">
                      {formatDateTime(invite.expiresAt)}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap text-ink-muted">
                      {formatDateTime(invite.redeemedAt)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {invite.status === "active" ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setRevokeTarget(invite)}
                          className="text-error hover:bg-error-container hover:text-on-error-container"
                        >
                          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                          Revoke
                        </Button>
                      ) : (
                        <span className="text-[12px] text-ink-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={revokeTarget !== null}
        title="Revoke invite code?"
        confirmLabel="Revoke code"
        tone="danger"
        busy={revoking}
        onClose={() => setRevokeTarget(null)}
        onConfirm={handleConfirmRevoke}
      >
        <p>
          Revoking invite{" "}
          <span className="font-mono text-ink">{revokeTarget ? shortId(revokeTarget.id) : ""}</span>{" "}
          permanently removes it so it can no longer be redeemed. This action is recorded in the
          audit log.
        </p>
      </ConfirmDialog>
    </div>
  );
}
