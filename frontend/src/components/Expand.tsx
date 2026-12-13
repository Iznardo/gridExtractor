// Every "expand" in the app: the content unrolls from its header and rolls
// back up before it is removed, so the page never jumps. The height follows
// the content while it is open too (a "Loading…" line turning into the full
// analysis grows smoothly instead of popping).
//
// When the opened content would run past the bottom of the screen, the page
// glides the header to the top (as the Jungle tab does) and, on close, glides
// back to where you were. Under prefers-reduced-motion it only fades.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { glideTo, prefersReducedMotion, stickyOffset } from "../pages/positions/glide";

/** "auto": glide only when the content does not fit below its header. */
type Glide = boolean | "auto";

const OPEN_EASE = "cubic-bezier(0.16, 1, 0.3, 1)";    // quick start, long settle
const CLOSE_EASE = "cubic-bezier(0.4, 0, 0.2, 1)";

function useExpandMotion(open: boolean, glide: Glide, anchorOf: (wrap: HTMLElement) => HTMLElement) {
  const [render, setRender] = useState(open);
  if (open && !render) setRender(true);   // mount at once; the effect below animates it in

  const wrap = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const lastH = useRef<number | null>(null);        // height we last settled on
  const anim = useRef<Animation | null>(null);
  const target = useRef(0);                          // height the running animation heads to
  const returnTo = useRef<number | null>(null);
  const glided = useRef(false);
  const firstOpen = useRef(open);                    // open from the start: no entrance

  const animate = (from: number, to: number, closing: boolean) => {
    const el = wrap.current;
    if (!el) return;
    anim.current?.cancel();
    anim.current = null;
    const dist = Math.abs(to - from);
    if (prefersReducedMotion() || dist < 2) {
      el.style.overflow = "";
      if (closing) setRender(false);
      return;
    }
    el.style.overflow = "hidden";
    target.current = to;
    const a = el.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: closing ? Math.min(320, 180 + dist / 8) : Math.min(520, 260 + dist / 5),
      easing: closing ? CLOSE_EASE : OPEN_EASE,
      fill: closing ? "forwards" : "none",
    });
    anim.current = a;
    a.onfinish = () => {
      if (anim.current !== a) return;
      anim.current = null;
      if (closing) setRender(false);
      else el.style.overflow = "";
    };
  };

  const maybeGlide = (h: number) => {
    const el = wrap.current;
    if (!el || glided.current || glide === false) return;
    const anchor = anchorOf(el);
    const r = anchor.getBoundingClientRect();
    if (glide === "auto" && r.bottom + h <= window.innerHeight - 24) return;
    glided.current = true;
    returnTo.current = window.scrollY;
    glideTo(() => anchor.getBoundingClientRect().top + window.scrollY - stickyOffset() - 12);
  };

  // Open / close.
  useLayoutEffect(() => {
    const el = wrap.current;
    const body = inner.current;
    if (open) {
      if (!el || !body) return;
      if (firstOpen.current) { firstOpen.current = false; lastH.current = body.offsetHeight; return; }
      const from = anim.current ? el.getBoundingClientRect().height : 0;
      const h = body.offsetHeight;
      lastH.current = h;
      animate(from, h, false);
      if (!prefersReducedMotion()) {
        body.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
      } else {
        body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
      }
      maybeGlide(h);
    } else if (render && el) {
      firstOpen.current = false;
      animate(el.getBoundingClientRect().height, 0, true);
      glided.current = false;
      const y = returnTo.current;
      returnTo.current = null;
      if (y != null) glideTo(y, { min: 300, max: 460 });
    }
    // Only the open flag drives this; render follows it.
  }, [open]);  // eslint-disable-line react-hooks/exhaustive-deps

  // While open, follow the content's height (data arriving, toggles inside).
  useEffect(() => {
    const body = inner.current;
    const el = wrap.current;
    if (!open || !body || !el) return;
    const ro = new ResizeObserver(() => {
      const h = body.offsetHeight;
      const prev = lastH.current;
      lastH.current = h;
      if (prev == null || Math.abs(h - prev) < 2) return;
      // A few pixels of settling mid-unroll: let the running animation finish
      // (it ends on auto height anyway) instead of restarting its curve.
      if (anim.current && Math.abs(h - target.current) < 12) return;
      animate(anim.current ? el.getBoundingClientRect().height : prev, h, false);
      maybeGlide(h);
    });
    ro.observe(body);
    return () => ro.disconnect();
  }, [open, render]);  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => anim.current?.cancel(), []);

  return { render, wrap, inner };
}

const prevSibling = (wrap: HTMLElement) => (wrap.previousElementSibling as HTMLElement | null) ?? wrap;

/** A block that unrolls under the element before it. */
export function Expand({ open, children, glide = "auto", anchor = "prev", className }: {
  open: boolean; children: ReactNode; glide?: Glide;
  /** What the glide brings to the top: the header before it, or the block itself. */
  anchor?: "prev" | "self"; className?: string;
}) {
  const { render, wrap, inner } = useExpandMotion(open, glide, anchor === "self" ? (w) => w : prevSibling);
  if (!render) return null;
  return (
    <div ref={wrap} className={"xp" + (className ? ` ${className}` : "")}>
      <div ref={inner} className="xp-body">{children}</div>
    </div>
  );
}

/** A table detail row that unrolls under the row before it. The cell has no
 *  padding of its own (it would show while collapsed): pad `.xp-body`. */
export function ExpandRow({ open, colSpan, className, glide = "auto", children }: {
  open: boolean; colSpan: number; className?: string; glide?: Glide; children: ReactNode;
}) {
  const { render, wrap, inner } = useExpandMotion(open, glide, (w) =>
    (w.closest("tr")?.previousElementSibling as HTMLElement | null) ?? w);
  if (!render) return null;
  return (
    <tr className={className}>
      <td colSpan={colSpan} className="xp-cell">
        <div ref={wrap} className="xp">
          <div ref={inner} className="xp-body">{children}</div>
        </div>
      </td>
    </tr>
  );
}
