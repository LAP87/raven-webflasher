// Which way RAVEN goes onto these goggles:
//   loader      a mod loader is installed and healthy: RAVEN installs as a mod in it, next to the
//               user's other mods (the loader's own install, health check and rollback)
//   standalone  no mod loader: RAVEN installs on its own
//   blocked     something is in the way (a damaged loader install, a standalone test session
//               still running): nothing is installed until it is sorted out
// One shell round trip gathers the facts (`PROBE`); `classify` decides, without device access.

/** The mod loader's control program on the goggles, and the RAM staging area of RAVEN's
 *  standalone launcher (functional paths on the goggles). */
export const LOADER_CTL = "/vendor/tinkerglass/current/bin/tgd";
export const STANDALONE_STAGE = "/dev/rk-stage";

const MARK = { loader: "@@LOADER", none: "@@NO_LOADER", stage: "@@STAGE" };

export const PROBE =
  `if [ -x ${LOADER_CTL} ]; then echo ${MARK.loader}; ${LOADER_CTL} status 2>&1; else echo ${MARK.none}; fi; ` +
  `echo ${MARK.stage}; ls ${STANDALONE_STAGE} 2>/dev/null`;

export interface LoaderStatus {
  installed?: boolean; version?: string; dir?: string; ram?: boolean; armed?: boolean;
  boot_start_installed?: boolean; index_error?: string; tree?: string | null;
  mods?: { id: string; version: string; kind: "core" | "mod" }[]; other_versions?: string[];
}

export interface Probe {
  loaderPresent: boolean;
  status: LoaderStatus | null;     // null: no answer, or not JSON
  statusText: string;              // what the loader printed, for the error message
  stageDirs: string[];             // standalone launcher sessions staged in RAM
}

export function parseProbe(out: string): Probe {
  const [head, stage = ""] = out.split(MARK.stage);
  const loaderPresent = head.includes(MARK.loader);
  const text = head.replace(MARK.loader, "").replace(MARK.none, "").trim();
  let status: LoaderStatus | null = null;
  const line = text.split("\n").find((l) => l.trim().startsWith("{"));
  if (line) { try { status = JSON.parse(line); } catch { status = null; } }
  const stageDirs = stage.split(/\s+/).map((s) => s.trim()).filter((s) => /^[0-9a-f]{6,64}$/i.test(s));
  return { loaderPresent, status, statusText: text, stageDirs };
}

export type InstallMode =
  | { route: "loader"; loaderVersion: string }
  | { route: "standalone" }
  | { route: "blocked"; reason: string };

export function classify(p: Probe): InstallMode {
  if (p.stageDirs.length)
    return { route: "blocked", reason: "A standalone RAVEN test session is still loaded in RAM. Restart the goggles, then connect again." };
  if (!p.loaderPresent) return { route: "standalone" };
  const s = p.status;
  if (!s) return { route: "blocked", reason: `The mod loader is there but did not answer (${p.statusText.slice(-160) || "no output"}). Restart the goggles and try again; nothing will be installed over a loader that doesn't answer.` };
  if (s.index_error) return { route: "blocked", reason: `The mod loader's install is damaged (${s.index_error}). Repair or reinstall the mod loader first.` };
  if (s.tree) return { route: "blocked", reason: `The mod loader's files are not in order (${s.tree}). Repair or reinstall the mod loader first.` };
  if (!s.installed) return { route: "blocked", reason: "The mod loader's program is there but no version is installed. Reinstall the mod loader, or remove it to install RAVEN standalone." };
  return { route: "loader", loaderVersion: s.version ?? "?" };
}
