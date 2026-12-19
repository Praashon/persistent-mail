"use client";

import Link from "next/link";
import { buttonClass, Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main
      id="main"
      className="mx-auto flex min-h-screen max-w-[640px] flex-col items-center justify-center px-4 py-16 text-center"
    >
      <Notice tone="error" title="Something went wrong" className="w-full text-left">
        An unexpected error prevented this view from loading. No message bodies or secrets are
        displayed here.
        {error.digest ? (
          <p className="mt-2 font-mono text-[12px]">Reference: {error.digest}</p>
        ) : null}
      </Notice>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button variant="primary" onClick={reset}>
          Try again
        </Button>
        <Link href="/" className={buttonClass("tonal", "md")}>
          Back to home
        </Link>
      </div>
    </main>
  );
}
