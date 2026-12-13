// Page scroll that glides to a target and decelerates (cubic ease-out: an
// expo curve covers half a long trip in the first two frames and reads as a
// jump). It hands control back the moment the analyst scrolls, clicks or
// presses a key, and jumps straight there under prefers-reduced-motion.

const easeOut = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(1 - t, 3));

let cancelCurrent: (() => void) | null = null;

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Height covered by the sticky chip row, so targets land just below it. */
export function stickyOffset(): number {
  const bar = document.querySelector<HTMLElement>(".filter-chips");
  if (!bar || getComputedStyle(bar).position !== "sticky") return 0;
  return bar.getBoundingClientRect().height;
}

/**
 * Glide the window to `target` (a number, or a function re-read every frame
 * for targets that move while the content below loads). Duration grows with
 * the distance, between `min` and `max` ms. Returns a cancel function.
 */
export function glideTo(
  target: number | (() => number),
  { min = 380, max = 680, onDone }: { min?: number; max?: number; onDone?: () => void } = {},
): () => void {
  cancelCurrent?.();
  const read = typeof target === "function" ? target : () => target;
  const clamp = (y: number) => Math.max(0, Math.min(y, document.documentElement.scrollHeight - window.innerHeight));

  if (prefersReducedMotion()) {
    // Jump, then aim once more after the next layout in case the target moved.
    window.scrollTo({ top: clamp(read()), behavior: "instant" });
    const frame = requestAnimationFrame(() => { window.scrollTo({ top: clamp(read()), behavior: "instant" }); onDone?.(); });
    return () => cancelAnimationFrame(frame);
  }

  const from = window.scrollY;
  const dist = Math.abs(clamp(read()) - from);
  if (dist < 2) { onDone?.(); return () => {}; }
  const duration = Math.min(max, Math.max(min, 260 + dist / 6));
  // The clock starts on the first frame, not now: the render that triggered
  // the glide can hold that frame, and the curve would skip its start.
  let start: number | null = null;
  let frame = 0;

  // Finishing or being interrupted both count as done: the caller's follow-up
  // (showing the analysis, removing it) must happen either way.
  let done = false;
  const stop = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    for (const e of ["wheel", "touchstart", "pointerdown", "keydown"]) window.removeEventListener(e, stop, true);
    if (cancelCurrent === stop) cancelCurrent = null;
    onDone?.();
  };
  for (const e of ["wheel", "touchstart", "pointerdown", "keydown"]) window.addEventListener(e, stop, { capture: true, passive: true });

  const step = (now: number) => {
    start ??= now;
    const t = Math.min(1, (now - start) / duration);
    const to = clamp(read());
    window.scrollTo({ top: from + (to - from) * easeOut(t), behavior: "instant" });
    if (t < 1) frame = requestAnimationFrame(step);
    else stop();
  };
  frame = requestAnimationFrame(step);
  cancelCurrent = stop;
  return stop;
}
