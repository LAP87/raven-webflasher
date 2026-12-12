// Two pages: "/" (landing) and "/flasher". The server answers every path with index.html.
export const route = $state({ path: typeof location !== "undefined" ? location.pathname : "/" });

export function go(path: string, e?: MouseEvent) {
  if (e && (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0)) return;
  e?.preventDefault();
  const [p, hash] = path.split("#");
  if (p && p !== location.pathname) { history.pushState({}, "", path); route.path = p; window.scrollTo(0, 0); }
  if (hash) document.getElementById(hash)?.scrollIntoView({ behavior: "smooth" });
}

if (typeof window !== "undefined") window.addEventListener("popstate", () => (route.path = location.pathname));
