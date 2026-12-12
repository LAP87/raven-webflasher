// Builds the flasher offers: listed by our server (/api/builds, from GitHub Releases),
// downloaded through it (/api/bundle/<id>) and checked here against the listed sha256.
export type Channel = "stable" | "latest" | "test";

export interface Build {
  id: string;            // raven-<modversion>-<git7>
  channel: Channel;
  title: string;
  notes: string;
  date: string;          // ISO
  git: string;
  mod_version: string;   // RAVEN's version
  core: string;          // the core the build was made with
  firmware: string[];
  size: number;
  sha256: string;
  url: string;           // same origin: /api/bundle/<id>  (the package for the mod loader)
  /** the standalone package of the same build (for goggles without a mod loader), if built */
  standalone?: { size: number; sha256: string; url: string };
}

/** A downloaded, checked build. */
export interface Bundle { build: Build; zip: Uint8Array }

export const RAVEN_MOD = "twotoz_analog";

export async function fetchBuilds(): Promise<Build[]> {
  const r = await fetch("/api/builds");
  if (!r.ok) throw new Error(`build list: HTTP ${r.status}`);
  const j = await r.json();
  if (j.schema !== 1 || !Array.isArray(j.builds)) throw new Error("build list: unknown format");
  return j.builds as Build[];
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Download a build's package for the route (mod loader or standalone), checked against its sha256. */
export async function loadBuild(b: Build, route: "loader" | "standalone", progress: (done: number, total: number) => void): Promise<Bundle> {
  const pkg = route === "loader" ? b : b.standalone;
  if (!pkg) throw new Error(`${b.title} has no standalone package`);
  const r = await fetch(pkg.url);
  if (!r.ok || !r.body) throw new Error(`download ${b.id}: HTTP ${r.status}`);
  const total = Number(r.headers.get("content-length")) || pkg.size;
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let done = 0;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    parts.push(value);
    done += value.length;
    progress(done, total);
  }
  const zip = new Uint8Array(done);
  let o = 0;
  for (const p of parts) { zip.set(p, o); o += p.length; }
  const sum = await sha256Hex(zip);
  if (sum !== pkg.sha256) throw new Error(`download ${b.id}: sha256 ${sum.slice(0, 12)}… does not match the list (${pkg.sha256.slice(0, 12)}…)`);
  return { build: b, zip };
}

/** The mods to install: what the goggles have now, plus (or minus) RAVEN. */
export function selectionFor(installed: string[], withRaven = true): string[] {
  const out = installed.filter((id) => id !== RAVEN_MOD && !id.startsWith("core."));
  if (withRaven) out.push(RAVEN_MOD);
  return out;
}
