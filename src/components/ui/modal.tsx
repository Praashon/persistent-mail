"use client";

import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * Modal built on the native <dialog> element (focus containment + Escape),
 * with a 3D pop entrance.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-labelledby="pm-modal-title"
      className="m-auto w-[min(520px,calc(100vw-2rem))] rounded-[14px] bg-transparent p-0 text-ink backdrop:bg-[rgb(27_27_32/0.45)] backdrop:backdrop-blur-[2px]"
    >
      {open ? (
        <div className="cairn-pop rounded-[14px] bg-surface-lowest p-6 shadow-lift">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2
              id="pm-modal-title"
              className="font-display text-[22px] leading-7 tracking-[-0.3px]"
            >
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="rounded-[6px] p-1 text-ink-muted hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              aria-label="Close dialog"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>
          <div className="text-[14px] leading-[22px] text-ink-muted">{children}</div>
          {footer ? <div className="mt-6 flex flex-wrap justify-end gap-2">{footer}</div> : null}
        </div>
      ) : null}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  busy = false,
  tone = "danger",
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  tone?: "danger" | "primary";
}) {
  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={title}
      footer={
        <>
          <Button variant="tonal" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={tone} onClick={onConfirm} disabled={busy}>
            {busy ? "Working…" : confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}
