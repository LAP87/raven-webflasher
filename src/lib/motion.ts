// Scroll motion for the landing page: reveal on view, and a scroll progress for parallax.
// Everything is off when the visitor asks for reduced motion.

export const reducedMotion =
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Adds class "in" the first time the element scrolls into view. Optional delay in ms (stagger). */
export function reveal(node: HTMLElement, delay = 0) {
  node.classList.add("rv");
  node.style.setProperty("--rv-delay", `${delay}ms`);
  if (reducedMotion || typeof IntersectionObserver !== "function") {
    node.classList.add("in");
    return {};
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          node.classList.add("in");
          io.disconnect();
        }
      }
    },
    { threshold: 0.18, rootMargin: "0px 0px -8% 0px" },
  );
  io.observe(node);
  return { destroy: () => io.disconnect() };
}

/** Sets --p on the element: 0 while its top is at the top of the viewport, 1 once it has scrolled out. */
export function scrollProgress(node: HTMLElement) {
  if (reducedMotion) return {};
  let raf = 0;
  const update = () => {
    raf = 0;
    const r = node.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height)));
    node.style.setProperty("--p", p.toFixed(4));
  };
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
  update();
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll);
  return {
    destroy() {
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
    },
  };
}

/** Moves --mx/--my (-1..1) with the pointer over the element, for a gentle tilt. */
export function tilt(node: HTMLElement) {
  if (reducedMotion) return {};
  const move = (e: PointerEvent) => {
    const r = node.getBoundingClientRect();
    node.style.setProperty("--mx", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
    node.style.setProperty("--my", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
  };
  const leave = () => { node.style.setProperty("--mx", "0"); node.style.setProperty("--my", "0"); };
  node.addEventListener("pointermove", move);
  node.addEventListener("pointerleave", leave);
  return { destroy() { node.removeEventListener("pointermove", move); node.removeEventListener("pointerleave", leave); } };
}
