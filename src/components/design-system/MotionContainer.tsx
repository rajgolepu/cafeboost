import React, { type ReactNode } from "react";
import { motion, type HTMLMotionProps } from "framer-motion";

export const springTransition = {
  type: "spring",
  stiffness: 300,
  damping: 30,
};

export const swiftTransition = {
  type: "tween",
  ease: [0.16, 1, 0.3, 1],
  duration: 0.35,
};

interface MotionContainerProps extends HTMLMotionProps<"div"> {
  children: ReactNode;
  animation?: "fade" | "slide-up" | "slide-down" | "scale" | "none";
  preset?: "spring" | "swift" | "smooth";
}

export function MotionContainer({
  children,
  animation = "fade",
  preset = "swift",
  className,
  ...props
}: MotionContainerProps) {
  const transition =
    preset === "spring"
      ? springTransition
      : preset === "swift"
      ? swiftTransition
      : { duration: 0.2 };

  const variants = {
    none: {},
    fade: {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
    },
    "slide-up": {
      initial: { opacity: 0, y: 12 },
      animate: { opacity: 1, y: 0 },
      exit: { opacity: 0, y: -12 },
    },
    "slide-down": {
      initial: { opacity: 0, y: -12 },
      animate: { opacity: 1, y: 0 },
      exit: { opacity: 0, y: 12 },
    },
    scale: {
      initial: { opacity: 0, scale: 0.96 },
      animate: { opacity: 1, scale: 1 },
      exit: { opacity: 0, scale: 0.96 },
    },
  };

  return (
    <motion.div
      initial="initial"
      animate="animate"
      exit="exit"
      variants={variants[animation]}
      transition={transition}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

interface StaggerContainerProps extends HTMLMotionProps<"div"> {
  children: ReactNode;
  delayChildren?: number;
  staggerChildren?: number;
}

export function StaggerContainer({
  children,
  delayChildren = 0,
  staggerChildren = 0.05,
  ...props
}: StaggerContainerProps) {
  return (
    <motion.div
      initial="initial"
      animate="animate"
      variants={{
        initial: {},
        animate: {
          transition: {
            delayChildren,
            staggerChildren,
          },
        },
      }}
      {...props}
    >
      {children}
    </motion.div>
  );
}
