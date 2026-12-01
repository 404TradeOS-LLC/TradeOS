"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowRight } from "lucide-react";
import { MetalLogo } from "./metal-logo";
export function Schematics({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`schematics ${className}`}
      viewBox="0 0 1440 1000"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <g fill="none">
        {Array.from({ length: 10 }, (_, i) => {
          const y = 150 + i * 78;
          return (
            <path
              key={i}
              pathLength="1"
              style={{ "--line": i } as CSSProperties}
              d={`M -100 ${y} H ${140 + i * 14} L ${230 + i * 14} ${y + 90} H 450 M 1540 ${y} H ${1300 - i * 14} L ${1210 - i * 14} ${y + 90} H 990`}
            />
          );
        })}
        <path
          className="circuit-spine"
          d="M30 40H350L410 100V280M1410 960H1090L1030 900V720M30 960H280L340 900V760M1410 40H1160L1100 100V240"
        />
        {[
          [410, 280],
          [1030, 720],
          [340, 760],
          [1100, 240],
        ].map(([cx, cy], i) => (
          <circle key={i} cx={cx} cy={cy} r="4" />
        ))}
      </g>
    </svg>
  );
}
export function CinematicIntro({
  duration,
  onComplete,
}: {
  duration: number;
  onComplete: () => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    skip = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let cancelled = false,
      dispose: (() => void) | undefined;
    const start = performance.now();
    const timeout = window.setTimeout(onComplete, duration);
    const unavailable = () => setReady(false);
    node.addEventListener("cinema-unavailable", unavailable);
    skip.current?.focus({ preventScroll: true });
    import("./cinema")
      .then(({ createCinema }) => {
        if (cancelled || performance.now() - start > duration * 0.68) return;
        try {
          dispose = createCinema(node, () => ({ start, duration }));
          setReady(true);
        } catch {
          /* Vector fallback remains visible if the GPU is unavailable. */
        }
      })
      .catch(() => {
        /* Slow/offline chunk loading never delays the exit. */
      });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onComplete();
    };
    document.addEventListener("keydown", key);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      dispose?.();
      document.removeEventListener("keydown", key);
      node.removeEventListener("cinema-unavailable", unavailable);
    };
  }, [duration, onComplete]);
  // The skip control lives OUTSIDE the animated film section, in its own
  // non-animated top layer of the same dialog. It used to sit inside
  // `.intro-film`, which runs the `film-exit` opacity animation for the
  // whole intro lifetime: on a real phone (beta Dec 1, Billy's iPhone) the
  // button was unclickable and the intro had to finish on its own, and in
  // automation a plain locator click failed intermittently — its
  // multi-round-trip actionability sequence raced the 4s auto-dismiss
  // fuse (1 in 3 immediate clicks lost the race, hanging at "visible,
  // enabled and stable" or "scrolling into view" until the intro
  // detached). A control nested in a continuously animating container is
  // never reliably actionable; as a sibling of the film it has no animated
  // ancestor, is the hit target by construction, and stays tappable for
  // the full intro. The film itself keeps its exit fade; the skip row
  // simply unmounts with the dialog (no fade of its own — a fade on the
  // button would reintroduce the same hazard for its last 640ms).
  // The dialog role, Tab trap, auto-focus, and Escape handling move to
  // the wrapper so they still cover the skip control.
  return (
    <div
      className="intro-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="TradeOS introduction"
      onKeyDown={(e) => {
        if (e.key === "Tab") {
          e.preventDefault();
          skip.current?.focus();
        }
      }}
    >
      <section
        className={`intro-film ${ready ? "has-webgl" : "vector-fallback"}`}
        style={{ "--intro-time": `${duration}ms` } as CSSProperties}
        aria-hidden="true"
      >
        <div ref={host} className="film-canvas" aria-hidden="true" />
        <div className="film-fallback" aria-hidden="true">
          <Schematics />
          <div className="film-logo">
            <MetalLogo variant="mark" className="film-emblem" />
            <MetalLogo variant="logo" className="film-word" />
          </div>
        </div>
        <div className="film-vignette" aria-hidden="true" />
        <div className="film-corner film-top" aria-hidden="true">
          <span>TRADEOS</span>
          <span>404 TRADEOS LLC</span>
        </div>
        <div className="film-timeline" aria-hidden="true">
          <span />
        </div>
      </section>
      <div className="film-corner film-bottom">
        <span aria-hidden="true">404 TRADEOS LLC</span>
        <button
          ref={skip}
          type="button"
          className="skip-film"
          onClick={onComplete}
        >
          Skip intro <ArrowRight size={15} />
        </button>
      </div>
    </div>
  );
}
