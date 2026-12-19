import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { CharacterStage } from "@/components/ui/character-stage";

export default function NotFound() {
  return (
    <main
      id="main"
      className="mx-auto flex min-h-screen max-w-[640px] flex-col items-center justify-center px-4 py-16 text-center"
    >
      <CharacterStage
        name="mail-assistant"
        alt="3D mail assistant character"
        size={180}
        className="mb-6 h-48 w-48"
      />
      <p className="font-mono text-[13px] font-semibold tracking-[0.4px] text-primary uppercase">
        404 · Not found
      </p>
      <h1 className="mt-2 font-display text-[32px] leading-[38px] tracking-[-0.6px] text-ink">
        This page does not exist.
      </h1>
      <p className="mt-3 text-[15px] leading-[24px] text-ink-muted">
        Check the address or return to Persistent Mail.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href="/" className={buttonClass("primary", "md")}>
          Back to home
        </Link>
        <Link href="/inboxes" className={buttonClass("tonal", "md")}>
          Open inboxes
        </Link>
      </div>
    </main>
  );
}
