// Version order for RAVEN builds: "1.2.3" < "1.2.4"; a build with a suffix ("0.3.1-9d3f3fc")
// sorts below the same version without one. Returns <0, 0 or >0.
export function compareVersions(a: string, b: string): number {
  const [an, as = ""] = a.split(/-(.*)/s);
  const [bn, bs = ""] = b.split(/-(.*)/s);
  const ap = an.split(".").map(Number), bp = bn.split(".").map(Number);
  for (let i = 0; i < Math.max(ap.length, bp.length); i++) {
    const d = (ap[i] || 0) - (bp[i] || 0);
    if (d) return d;
  }
  if (as === bs) return 0;
  return !as ? 1 : !bs ? -1 : 0;
}
