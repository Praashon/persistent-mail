import Image from "next/image";
import { KineticStage } from "@/components/ui/kinetic-stage";

export type CharacterName =
  | "courier"
  | "shield-guardian"
  | "key-keeper"
  | "retention-bot"
  | "vault-keeper"
  | "mail-assistant";

/**
 * A 3D character "stage": white tonal card, soft diffused shadow, gentle float,
 * and pointer-parallax tilt. Images are local assets in /public/images/cairn.
 */
export function CharacterStage({
  name,
  alt,
  size = 160,
  className = "",
  floatDelay = "0s",
  priority = false,
  tone = "teal",
}: {
  name: CharacterName;
  alt: string;
  size?: number;
  className?: string;
  floatDelay?: string;
  priority?: boolean;
  tone?: "teal" | "violet" | "neutral";
}) {
  const shadow =
    tone === "teal" ? "shadow-teal" : tone === "violet" ? "shadow-violet" : "shadow-lift";
  return (
    <KineticStage className={className}>
      <div
        className={`flex h-full w-full items-center justify-center overflow-hidden rounded-[14px] bg-white ${shadow}`}
      >
        <div className="cairn-float" style={{ animationDelay: floatDelay }}>
          <Image
            src={`/images/cairn/${name}.png`}
            alt={alt}
            width={size}
            height={size}
            priority={priority}
            sizes={`${size}px`}
            className="object-contain select-none"
            draggable={false}
          />
        </div>
      </div>
    </KineticStage>
  );
}
