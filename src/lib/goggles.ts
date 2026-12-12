// The goggles, as the pages see them: real (WebUSB ADB) or the mock (?mock in the URL).
// Installing on real goggles is not wired yet.
import type { Bundle } from "./builds.ts";
import { RAVEN_MOD } from "./builds.ts";
import { GogglesAdb, type AdbOpts } from "./adb.ts";
import { enableAdb as enableAdbOverUsb } from "./usb-enable.ts";
import { PROBE, LOADER_CTL, parseProbe, classify, type InstallMode } from "./install-mode.ts";

export type Step = "check" | "prepare" | "upload" | "commit" | "start" | "health" | "finish";

export interface GogState {
  firmware: string;
  firmwareOk: boolean;      // RAVEN has a receiver profile for it (01.00.1600 only, for now)
  permissive: boolean;
  loader: string | null;    // the mod loader's version on the goggles, null when none
  mode: InstallMode;        // how RAVEN goes on: as a mod in the loader, standalone, or not now
  dir: string | null;
  ram: boolean;
  bootStart: boolean;
  bootStartPossible: boolean;
  mods: { id: string; version: string; kind: "core" | "mod" }[];
  raven: string | null;     // RAVEN's version when installed
  previous: string[];
}

export interface RunOpts {
  route: "loader" | "standalone";
  target: "ram" | "vendor";
  mods: string[];
  bootStart: boolean;
  log: (s: string) => void;
  step: (s: Step) => void;
  progress: (done: number, total: number) => void;
}

export interface RunResult { ok: boolean; rolledBack: boolean; error?: string; dir?: string }

export interface Goggles {
  readonly mock: boolean;
  connect(pick?: boolean): Promise<void>;
  enableAdb(log: (s: string) => void): Promise<void>;
  state(): Promise<GogState>;
  run(bundle: Bundle, o: RunOpts): Promise<RunResult>;
  leaveRam(): Promise<void>;
  close(): Promise<void>;
}

export const SUPPORTED_FIRMWARE = ["01.00.1600"];

/** The goggles' internal build number → the firmware version DJI shows. */
const FIRMWARE_BY_BUILD: Record<string, string> = { "10.00.67.17": "01.00.1600" };

/** SELinux state for fw 01.00.1600: physical addresses of the kernel's enforce word, written only
 *  when the word reads one of these signatures (a wrong address is skipped, never written). */
const SELINUX = { addrs: ["0x17b6648", "0x17e6888"], sigs: ["0x01000100", "0x01000000"], enforceOffset: 1 };

export class RealGoggles implements Goggles {
  readonly mock = false;
  private dev?: GogglesAdb;
  private adbOpts: AdbOpts;
  constructor(adbOpts: AdbOpts = {}) { this.adbOpts = adbOpts; }

  async connect(pick = true) {
    await this.dev?.close();
    this.dev = await GogglesAdb.open(pick, this.adbOpts);
  }

  async enableAdb(log: (s: string) => void) {
    if ((await enableAdbOverUsb(log)) === "already") { await this.connect(false); return; }
    // the goggles come back with ADB after a few seconds; an allowed device needs no click
    for (let i = 0; i < 20; i++) {
      await wait(1000);
      try { await this.connect(false); log("ADB is on"); return; } catch { /* not back yet */ }
    }
    throw new Error("ADB should be on now: click “Connect goggles”.");
  }

  private need(): GogglesAdb {
    if (!this.dev) throw new Error("not connected");
    return this.dev;
  }

  private async selinuxMode(): Promise<"Permissive" | "Enforcing" | "unknown"> {
    const t = (await this.need().sh("getenforce 2>&1 || cat /sys/fs/selinux/enforce 2>&1")).out.trim();
    if (/permissive/i.test(t) || t === "0") return "Permissive";
    if (/enforcing/i.test(t) || t === "1" || /permission denied/i.test(t)) return "Enforcing";
    return "unknown";
  }

  /** Permissive until the next reboot (installing needs it); fw 01.00.1600 only. */
  private async makePermissive(): Promise<boolean> {
    if ((await this.selinuxMode()) === "Permissive") return true;
    const dev = this.need();
    for (const a of SELINUX.addrs) {
      const v = (await dev.sh(`busybox devmem ${a} 32 2>&1`)).out.trim().toLowerCase();
      if (!SELINUX.sigs.includes(v)) continue;
      const target = "0x" + (parseInt(a, 16) + SELINUX.enforceOffset).toString(16);
      await dev.sh(`busybox devmem ${target} 8 0x00`);
      for (let i = 0; i < 10; i++) { if ((await this.selinuxMode()) === "Permissive") return true; await wait(300); }
    }
    return false;
  }

  async state(): Promise<GogState> {
    const dev = this.need();
    const build = (await dev.sh("getprop ro.dji.build.version")).out.trim();
    const firmware = FIRMWARE_BY_BUILD[build] ?? (build ? `build ${build}` : "unknown");
    const firmwareOk = SUPPORTED_FIRMWARE.includes(firmware);
    const permissive = firmwareOk ? await this.makePermissive() : (await this.selinuxMode()) === "Permissive";
    const probe = parseProbe((await dev.sh(PROBE)).out);
    const mode = classify(probe);
    const s = probe.status;
    const mods = s?.mods ?? [];
    return {
      firmware, firmwareOk, permissive, mode,
      loader: probe.loaderPresent ? (s?.version ?? "?") : null,
      dir: s?.dir ?? null, ram: !!s?.ram, bootStart: !!s?.armed, bootStartPossible: !!s?.boot_start_installed || firmwareOk,
      mods, raven: mods.find((m) => m.id === RAVEN_MOD)?.version ?? null, previous: s?.other_versions ?? [],
    };
  }

  async run(_bundle: Bundle, o: RunOpts): Promise<RunResult> {
    throw new Error(o.route === "loader"
      ? "Installing into the mod loader comes with the first published RAVEN build. Connecting and checking the goggles works already."
      : "Installing RAVEN standalone comes with the first published standalone build. Connecting and checking the goggles works already.");
  }

  async leaveRam() {
    const r = await this.need().sh(`${LOADER_CTL} leave-ram 2>&1`);
    if (!/"ok":\s*true/.test(r.out)) throw new Error(`Could not end the RAM try: ${r.out.trim().slice(-200)}`);
  }

  async close() { await this.dev?.close(); this.dev = undefined; }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MockGoggles implements Goggles {
  readonly mock = true;
  constructor(kind: MockKind = "loader") {
    if (kind === "noloader") { this.s.loader = null; this.s.mode = { route: "standalone" }; this.s.dir = null; this.s.bootStart = false; this.s.mods = []; }
    if (kind === "broken") this.s.mode = { route: "blocked", reason: "The mod loader's install is damaged (demo). Repair or reinstall the mod loader first." };
  }
  private s: GogState = {
    firmware: "01.00.1600", firmwareOk: true, permissive: true, loader: "0.3.0", mode: { route: "loader", loaderVersion: "0.3.0" },
    dir: "v0.3.0-d6e7c46d", ram: false, bootStart: true, bootStartPossible: true,
    mods: [
      { id: "core.display", version: "0.3.0", kind: "core" }, { id: "core.menu", version: "0.3.0", kind: "core" },
      { id: "background", version: "0.3.0", kind: "mod" }, { id: "sounds", version: "0.3.0", kind: "mod" },
      { id: "pcdisplay", version: "0.3.0", kind: "mod" },
    ],
    raven: null, previous: [],
  };
  async connect() { await wait(400); }
  async enableAdb(log: (s: string) => void) { log("ADB is already enabled"); }
  async state() { await wait(150); return structuredClone(this.s); }
  async run(bundle: Bundle, o: RunOpts): Promise<RunResult> {
    const steps: Step[] = ["check", "prepare", "upload", "commit", "start", "health", "finish"];
    for (const st of steps) {
      o.step(st); o.log(`${st}…`);
      if (st === "upload") for (let i = 0; i <= 20; i++) { o.progress(i, 20); await wait(60); }
      else await wait(st === "health" ? 1800 : 400);
    }
    const dir = `v${bundle.build.mod_version}-mock1234`;
    if (o.target === "vendor") { this.s.previous = [this.s.dir!]; this.s.dir = dir; this.s.bootStart = o.bootStart; }
    this.s.ram = o.target === "ram";
    this.s.raven = o.mods.includes(RAVEN_MOD) ? bundle.build.mod_version : null;
    return { ok: true, rolledBack: false, dir };
  }
  async leaveRam() { await wait(300); this.s.ram = false; }
  async close() {}
}

export type MockKind = "loader" | "noloader" | "broken";
export const makeGoggles = (mock: boolean, kind: MockKind = "loader"): Goggles =>
  (mock ? new MockGoggles(kind) : new RealGoggles());
