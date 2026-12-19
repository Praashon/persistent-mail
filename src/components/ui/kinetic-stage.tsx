"use client";

import { useCallback, useRef } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";

/**
 * KineticStage / TiltCard: CSS 3D pointer-parallax tilt (perspective 1000px,
 * preserve-3d) that resets on pointer leave and blur. Disabled automatically by
 * the `[data-tilt]` reduced-motion rule in globals.css.
 */
export function KineticStage({
  children,
  className = "",
  maxTilt = 8,
  depth = 18,
  style,
}: {
  children: ReactNode;
  className?: string;
  maxTilt?: number;
  depth?: number;
  style?: CSSProperties;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const frame = useRef<number | null>(null);

  const apply = useCallback((transform: string) => {
    if (frame.current !== null) {
      window.cancelAnimationFrame(frame.current);
    }
    frame.current = window.requestAnimationFrame(() => {
      if (innerRef.current) {
        innerRef.current.style.transform = transform;
      }
    });
  }, []);

  const reset = useCallback(() => {
    apply("rotateX(0deg) rotateY(0deg) translateZ(0px)");
  }, [apply]);

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "touch") {
        return;
      }
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      apply(
        `rotateX(${(-y * maxTilt).toFixed(2)}deg) rotateY(${(x * maxTilt).toFixed(2)}deg) translateZ(${depth}px)`,
      );
    },
    [apply, depth, maxTilt],
  );

  return (
    <div
      className={`cairn-scene ${className}`}
      style={style}
      onPointerMove={onPointerMove}
      onPointerLeave={reset}
      onBlur={reset}
    >
      <div
        ref={innerRef}
        data-tilt=""
        className="h-full w-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] [transform-style:preserve-3d]"
      >
        {children}
      </div>
    </div>
  );
}

export const TiltCard = KineticStage;
