/**
 * Animated UI primitives — reusable motion components for smooth modern UX.
 * Use these instead of raw framer-motion in page code.
 */
import { fmtStat } from "@/lib/numbers";
import {
  motion,
  useInView,
  useMotionValue,
  useSpring,
  useTransform,
  type HTMLMotionProps,
  type Variants,
} from "framer-motion";
import {
  forwardRef,
  type ReactNode,
  type MouseEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  EASE,
  HOVER_LIFT,
  HOVER_SCALE,
  SPRING,
  TAP_SCALE,
  counterTransition,
  fadeUp,
  prefersReducedMotion,
  revealVariants,
  staggerContainer,
  staggerDefault,
  staggerFast,
  staggerHero,
} from "@/lib/motion";

// ─── RevealOnScroll ──────────────────────────────────────────────────────────
// Element fades up when it enters the viewport. Use for scroll-triggered reveals.
interface RevealOnScrollProps extends Omit<HTMLMotionProps<"div">, "ref"> {
  children: ReactNode;
  delay?: number;
  amount?: number; // 0-1, how much of element must be in view
  once?: boolean;
  y?: number; // how far to travel
}

export function RevealOnScroll({
  children,
  delay = 0,
  amount = 0.2,
  once = true,
  y = 24,
  className,
  ...props
}: RevealOnScrollProps) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once, amount });

  if (prefersReducedMotion()) {
    return <div className={className} {...(props as Record<string, unknown>)}>{children}</div>;
  }

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y }}
      animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y }}
      transition={{ ...SPRING.gentle, delay, duration: 0.6 }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

// ─── StaggerList ─────────────────────────────────────────────────────────────
// Container that staggers children entrance. Children must use `StaggerItem`.
interface StaggerListProps {
  children: ReactNode;
  speed?: "fast" | "default" | "hero";
  className?: string;
  delayChildren?: number;
  staggerChildren?: number;
}

export function StaggerList({
  children,
  speed = "default",
  className,
  delayChildren,
  staggerChildren,
}: StaggerListProps) {
  const variants: Variants =
    staggerChildren !== undefined
      ? staggerContainer(staggerChildren, delayChildren ?? 0.05)
      : speed === "fast"
        ? staggerFast
        : speed === "hero"
          ? staggerHero
          : staggerDefault;

  return (
    <motion.div
      initial="initial"
      animate="animate"
      variants={variants}
      className={className}
    >
      {children}
    </motion.div>
  );
}

// ─── StaggerItem ─────────────────────────────────────────────────────────────
// Child of StaggerList — fades up on parent animation.
interface StaggerItemProps {
  children: ReactNode;
  className?: string;
  variant?: "fadeUp" | "fadeScale" | "fade";
}

export function StaggerItem({ children, className, variant = "fadeUp" }: StaggerItemProps) {
  const variants: Variants =
    variant === "fadeScale"
      ? {
          initial: { opacity: 0, scale: 0.95 },
          animate: { opacity: 1, scale: 1, transition: SPRING.default },
        }
      : variant === "fade"
        ? {
            initial: { opacity: 0 },
            animate: { opacity: 1, transition: { duration: 0.3, ease: EASE.out } },
          }
        : fadeUp;

  return (
    <motion.div variants={variants} className={className}>
      {children}
    </motion.div>
  );
}

// ─── MagneticButton ──────────────────────────────────────────────────────────
// Button that subtly follows cursor (Linear-style magnetic effect).
interface MagneticButtonProps extends HTMLMotionProps<"button"> {
  children: ReactNode;
  strength?: number; // 0-1, how much it follows
  className?: string;
}

export const MagneticButton = forwardRef<HTMLButtonElement, MagneticButtonProps>(
  ({ children, strength = 0.3, className, onMouseMove, onMouseLeave, ...props }, ref) => {
    const x = useMotionValue(0);
    const y = useMotionValue(0);
    const springX = useSpring(x, SPRING.snappy);
    const springY = useSpring(y, SPRING.snappy);

    const [reduce, setReduce] = useState(false);
    useEffect(() => setReduce(prefersReducedMotion()), []);

    const handleMove = (e: MouseEvent<HTMLButtonElement>) => {
      if (reduce) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      x.set((e.clientX - cx) * strength);
      y.set((e.clientY - cy) * strength);
      onMouseMove?.(e);
    };

    const handleLeave = (e: MouseEvent<HTMLButtonElement>) => {
      x.set(0);
      y.set(0);
      onMouseLeave?.(e);
    };

    return (
      <motion.button
        ref={ref}
        style={{ x: springX, y: springY }}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
        whileTap={TAP_SCALE}
        className={className}
        {...props}
      >
        {children}
      </motion.button>
    );
  },
);
MagneticButton.displayName = "MagneticButton";

// ─── HoverLift ───────────────────────────────────────────────────────────────
// Wraps any element to give it a subtle lift + shadow on hover.
interface HoverLiftProps extends HTMLMotionProps<"div"> {
  children: ReactNode;
  lift?: number;
  scale?: number;
  className?: string;
}

export function HoverLift({
  children,
  lift = -4,
  scale = 1,
  className,
  ...props
}: HoverLiftProps) {
  return (
    <motion.div
      whileHover={{ y: lift, scale, transition: SPRING.snappy }}
      whileTap={scale !== 1 ? { scale: scale - 0.01 } : undefined}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

// ─── TiltCard ────────────────────────────────────────────────────────────────
// 3D tilt effect that follows cursor (Stripe-style).
interface TiltCardProps extends HTMLMotionProps<"div"> {
  children: ReactNode;
  maxTilt?: number; // degrees
  perspective?: number;
  className?: string;
}

export function TiltCard({
  children,
  maxTilt = 8,
  perspective = 1000,
  className,
  ...props
}: TiltCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const rotateX = useMotionValue(0);
  const rotateY = useMotionValue(0);
  const springRotateX = useSpring(rotateX, SPRING.gentle);
  const springRotateY = useSpring(rotateY, SPRING.gentle);

  const [reduce, setReduce] = useState(false);
  useEffect(() => setReduce(prefersReducedMotion()), []);

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    if (reduce || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const xPct = (e.clientX - rect.left) / rect.width - 0.5;
    const yPct = (e.clientY - rect.top) / rect.height - 0.5;
    rotateX.set(-yPct * maxTilt);
    rotateY.set(xPct * maxTilt);
  };

  const handleLeave = () => {
    rotateX.set(0);
    rotateY.set(0);
  };

  return (
    <motion.div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      style={{
        rotateX: springRotateX,
        rotateY: springRotateY,
        transformStyle: "preserve-3d",
        perspective,
      }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

// ─── AnimatedNumber ──────────────────────────────────────────────────────────
// Number that smoothly tweens between values.
interface AnimatedNumberProps {
  value: number;
  duration?: number;
  format?: (n: number) => string;
  className?: string;
}

export function AnimatedNumber({
  value,
  duration = 0.8,
  format = (n) => fmtStat(Math.round(n)),
  className,
}: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setDisplay(value);
      return;
    }
    let start: number | null = null;
    const initial = display;
    const delta = value - initial;
    if (delta === 0) return;

    let raf: number;
    const step = (ts: number) => {
      if (!start) start = ts;
      const progress = Math.min((ts - start) / (duration * 1000), 1);
      // easeOutQuart
      const eased = 1 - Math.pow(1 - progress, 4);
      setDisplay(initial + delta * eased);
      if (progress < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, duration]);

  return <span className={className}>{format(display)}</span>;
}

// ─── FadeInOnView ────────────────────────────────────────────────────────────
// Alternative to RevealOnScroll using framer's `whileInView`.
interface FadeInOnViewProps extends HTMLMotionProps<"div"> {
  children: ReactNode;
  delay?: number;
  y?: number;
  amount?: number;
}

export function FadeInOnView({
  children,
  delay = 0,
  y = 24,
  amount = 0.2,
  className,
  ...props
}: FadeInOnViewProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount }}
      transition={{ ...SPRING.gentle, delay, duration: 0.6 }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

// ─── PressableScale ──────────────────────────────────────────────────────────
// Generic wrapper that adds press scale to any element.
interface PressableScaleProps extends HTMLMotionProps<"div"> {
  children: ReactNode;
  className?: string;
  scale?: number;
}

export function PressableScale({
  children,
  scale = 0.97,
  className,
  ...props
}: PressableScaleProps) {
  return (
    <motion.div whileTap={{ scale, transition: SPRING.snappy }} className={className} {...props}>
      {children}
    </motion.div>
  );
}

// Re-export commonly used for convenience
export { HOVER_LIFT, HOVER_SCALE, TAP_SCALE, revealVariants, counterTransition };
