// The goggles, as the pages see them. W0: only the mock (?mock in the URL) is wired; the real
// USB side (WebUSB ADB, enabling ADB, installing) is written in W2.
import type { Bundle } from "./builds.ts";
import { RAVEN_MOD } from "./builds.ts";

export type Step = "check" | "prepare" | "upload" | "commit" | "start" | "health" | "finish";

export interface GogState {
  firmware: string;
  firmwareOk: boolean;      // RAVEN has a receiver profile for it (01.00.1600 only, for now)
  permissive: boolean;
  loader: string | null;    // the mod loader's version on the goggles, null when none
  dir: string | null;
  ram: boolean;
  bootStart: boolean;
  bootStartPossible: boolean;
  mods: { id: string; version: string; kind: "core" | "mod" }[];
  raven: string | null;     // RAVEN's version when installed
  previous: string[];
}

export interface RunOpts {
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
  connect(): Promise<void>;
  enableAdb(log: (s: string) => void): Promise<void>;
  state(): Promise<GogState>;
  run(bundle: Bundle, o: RunOpts): Promise<RunResult>;
  leaveRam(): Promise<void>;
  close(): Promise<void>;
}

export const SUPPORTED_FIRMWARE = ["01.00.1600"];

const notYet = () => Promise.reject(new Error("Connecting to real goggles is not built yet: open this page with ?mock to try the flow."));

class RealGoggles implements Goggles {
  readonly mock = false;
  connect = notYet;
  enableAdb = notYet;
  state = notYet;
  run = notYet;
  leaveRam = notYet;
  async close() {}
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MockGoggles implements Goggles {
  readonly mock = true;
  constructor(noLoader = false) {
    if (noLoader) { this.s.loader = null; this.s.dir = null; this.s.bootStart = false; this.s.mods = []; }
  }
  private s: GogState = {
    firmware: "01.00.1600", firmwareOk: true, permissive: true, loader: "0.3.0",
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

export const makeGoggles = (mock: boolean, o: { noLoader?: boolean } = {}): Goggles =>
  (mock ? new MockGoggles(o.noLoader) : new RealGoggles());
