// What is on the goggles, and whether RAVEN can go on:
//   standalone  no other mod platform: RAVEN installs with its own small runtime (/vendor/raven),
//               or is there already (install again, update, remove)
//   blocked     another platform is installed (tinkerglass) or running (natartos)
//               (nothing is installed until that is sorted out)
// One shell round trip gathers the facts (`PROBE`); `classify` decides, without device access.

/** RAVEN's runtime on the goggles (standalone/contract/device.json in raven-analog/raven). */
export const RAVEN = {
  root: "/vendor/raven",
  tgd: "/vendor/raven/current/bin/tgd",
  data: "/data/raven",
  stage: "/data/raven/stage",
  stageTgd: "/data/raven/stage/files/bin/tgd",
  sessionDomain: "u:r:dji_services:s0",
  treeMode: "0771",
} as const;

/** Other mod platforms for DJI Goggles 3 (functional paths on the goggles). */
export const OTHERS = {
  tinkerglassTgd: "/vendor/tinkerglass/current/bin/tgd",
  tinkerglassRoot: "/vendor/tinkerglass",
  natartos: "/vendor/natartos",
} as const;

const M = { raven: "@@RAVEN_ON", noRaven: "@@RAVEN_OFF", tg: "@@TG_ON", noTg: "@@TG_OFF", nat: "@@NAT_DIR", natRun: "@@NAT_RUNNING", end: "@@END" };

export const PROBE = [
  `if [ -x ${RAVEN.tgd} ]; then echo ${M.raven}; ${RAVEN.tgd} status 2>&1; else echo ${M.noRaven}; fi`,
  `if [ -x ${OTHERS.tinkerglassTgd} ]; then echo ${M.tg}; ${OTHERS.tinkerglassTgd} status 2>&1; else echo ${M.noTg}; fi`,
  `[ -d ${OTHERS.natartos} ] && echo ${M.nat}`,
  // natartos has no init script: it runs only when a tool started inject.sh from a shell (the
  // pattern can't match this grep's own command line)
  `grep -qs 'natartos/inje[c]t.sh' /proc/[0-9]*/cmdline && echo ${M.natRun}`,
  `echo ${M.end}`,
].join("; ");

/** `tgd status` (RAVEN's runtime and tinkerglass print the same shape). */
export interface TgdStatus {
  ok?: boolean; tgd?: string; installed?: boolean; version?: string; dir?: string; ram?: boolean; armed?: boolean;
  boot_start_installed?: boolean; boot_trigger?: boolean | null; index_error?: string; tree?: string | null;
  mods?: { id: string; version: string; kind: "core" | "mod" }[]; other_versions?: string[];
  attempts?: number; attempts_max?: number; disabled?: boolean;
  last_boot?: string | null; last_crash?: string | null;
  session?: { running: boolean; info: string | null; health: string | null };
}

export interface Probe {
  raven: { present: boolean; status: TgdStatus | null; text: string };
  tinkerglass: { present: boolean; status: TgdStatus | null; text: string };
  natartos: { present: boolean; running: boolean };
}

function json(text: string): TgdStatus | null {
  const line = text.split("\n").filter((l) => l.trim().startsWith("{")).pop();
  if (!line) return null;
  try { return JSON.parse(line); } catch { return null; }
}

function between(out: string, a: string, b: string[]): string {
  const i = out.indexOf(a);
  if (i < 0) return "";
  const rest = out.slice(i + a.length);
  const j = Math.min(...b.map((m) => rest.indexOf(m)).filter((k) => k >= 0), rest.length);
  return rest.slice(0, j).trim();
}

export function parseProbe(out: string): Probe {
  const all = Object.values(M);
  const rText = between(out, M.raven, all), tText = between(out, M.tg, all);
  return {
    raven: { present: out.includes(M.raven), status: out.includes(M.raven) ? json(rText) : null, text: rText },
    tinkerglass: { present: out.includes(M.tg), status: out.includes(M.tg) ? json(tText) : null, text: tText },
    natartos: { present: out.includes(M.nat), running: out.includes(M.natRun) },
  };
}

export type InstallMode =
  | { route: "standalone"; note?: string }
  | { route: "blocked"; reason: string };

export function classify(p: Probe): InstallMode {
  // tinkerglass: its tgd is there (installed, or a RAM try). An empty /vendor/tinkerglass (the RAM
  // try's mount point, or a version kept after an uninstall) runs nothing and does not count.
  if (p.tinkerglass.present) {
    const v = p.tinkerglass.status?.version;
    const running = p.tinkerglass.status?.session?.running;
    return { route: "blocked", reason:
      `tinkerglass${v ? ` ${v}` : ""} is on these goggles${running ? " and running" : ""}. RAVEN's web install runs without it and ` +
      "never installs next to another mod platform: remove tinkerglass first (its app: More → Uninstall), restart the goggles, then connect again. " +
      "To keep tinkerglass, add RAVEN to it with the try-out tool instead (github.com/raven-analog/raven, docs/TRY-ON-TINKERGLASS.md)." };
  }
  if (p.natartos.running)
    return { route: "blocked", reason: "natartos is running on these goggles. Restart the goggles (it does not start by itself), then connect again." };
  const nat = p.natartos.present ? "natartos' files are on these goggles (inactive: it never starts by itself); RAVEN leaves them alone." : undefined;
  if (!p.raven.present) return nat ? { route: "standalone", note: nat } : { route: "standalone" };
  // RAVEN's own install never blocks: an install runs the new version's tgd from the upload, so
  // installing again is how a damaged one is repaired
  const s = p.raven.status;
  if (!s) return { route: "standalone", note: `RAVEN's runtime is there but did not answer (${p.raven.text.slice(-160) || "no output"}). Installing again repairs it.` };
  if (s.index_error) return { route: "standalone", note: `RAVEN's install is damaged (${s.index_error}). Installing again repairs it.` };
  return { route: "standalone" };
}
