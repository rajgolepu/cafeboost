import React, { useEffect, useRef, useState } from "react";
import { animate } from "framer-motion";
import { fmtStat } from "@/lib/numbers";

interface AnimatedCounterProps {
  value: number;
  duration?: number;
  format?: (val: number) => string;
  className?: string;
}

export function AnimatedCounter({
  value,
  duration = 0.8,
  // Compact past 4 digits (fmtStat) — raw toLocaleString broke layouts and
  // rendered device-dependent grouping once numbers grew (2026-09-30).
  format = (val) => fmtStat(Math.floor(val)),
  className,
}: AnimatedCounterProps) {
  const [displayValue, setDisplayValue] = useState(value);
  const prevValueRef = useRef(value);

  useEffect(() => {
    const controls = animate(prevValueRef.current, value, {
      duration,
      ease: [0.16, 1, 0.3, 1], // swift curve
      onUpdate: (latest) => {
        setDisplayValue(latest);
      },
    });

    prevValueRef.current = value;
    return () => controls.stop();
  }, [value, duration]);

  return <span className={className ?? "font-mono-numbers"}>{format(displayValue)}</span>;
}
