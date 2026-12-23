import { useEffect, useLayoutEffect, useRef } from "react";

/** Plays a short animation, unless the person has asked their phone for less motion. */
function animate(el: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
  if (!el.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.animate(frames, options);
}

/** Bounces the element when `on` changes, e.g. once the server has counted your vote. */
export function useBounce<T extends HTMLElement>(on: boolean) {
  const ref = useRef<T>(null);
  const before = useRef(on);
  useEffect(() => {
    if (before.current === on) return;
    before.current = on;
    if (!ref.current) return;
    animate(
      ref.current,
      [{ transform: "scale(1)" }, { transform: "scale(1.45)", offset: 0.4 }, { transform: "scale(1)" }],
      { duration: 280, easing: "ease-out" },
    );
  }, [on]);
  return ref;
}

/** Slides list rows (marked with data-id) to their new place when `order` changes. */
export function useSlide<T extends HTMLElement>(order: string) {
  const ref = useRef<T>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    ref.current?.querySelectorAll<HTMLElement>("[data-id]").forEach((row) => {
      const id = row.dataset.id!;
      const top = row.offsetTop;
      next.set(id, top);
      const from = tops.current.get(id);
      if (from === undefined || from === top) return;
      // The song moving up passes in front.
      const zIndex = from > top ? 2 : 1;
      animate(
        row,
        [
          { transform: `translateY(${from - top}px)`, zIndex },
          { transform: "none", zIndex },
        ],
        { duration: 320, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
      );
    });
    tops.current = next;
  }, [order]);
  return ref;
}
