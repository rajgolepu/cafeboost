/**
 * ScrollToSection — smooth-scroll to a section on the same page.
 * Avoids the HashRouter 404 trap: plain `<a href="#x">` is intercepted by
 * HashRouter and treated as a route change, which 404s if the hash isn't
 * a defined route. This handler prevents the default navigation and just
 * scrolls, so the React Router is never involved.
 */
import { type MouseEvent, type ReactNode } from "react";

interface ScrollToSectionProps {
  /** Section ID on the same page to scroll to. */
  targetId: string;
  /** Optional element classes (e.g. for styling an `<a>` look). */
  className?: string;
  children: ReactNode;
  /** Called in addition to the scroll — useful for closing mobile menus. */
  onAfterScroll?: () => void;
}

export function ScrollToSection({ targetId, className, children, onAfterScroll }: ScrollToSectionProps) {
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const el = document.getElementById(targetId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      // Section not on this page — fall back to top of document.
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    onAfterScroll?.();
  };
  return (
    <a href={`#${targetId}`} onClick={handleClick} className={className}>
      {children}
    </a>
  );
}
