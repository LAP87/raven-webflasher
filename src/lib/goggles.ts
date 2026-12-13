// The goggles, as the pages see them: real (WebUSB ADB) or the mock (?mock in the URL).
//
// RAVEN installs standalone: its own small runtime (raven-analog/raven standalone/, derived from
// tinkerglass) in /vendor/raven. The install follows tinkerglass' host/core/src/install.ts
// (AGPL-3.0-or-later, Copyright Zuim and contributors), cut down to one mod: upload an extracted
// version to /data/raven/stage, `tgd commit` from the upload, start the session in the stock UI's
// domain, wait for tgd's health check, then finalize (or roll back) and arm boot start.
import type { Bundle } from "./builds.ts";
import { GogglesAdb, type AdbOpts } from "./adb.ts";
import { enableAdb as enableAdbOverUsb } from "./usb-enable.ts";
import { PROBE, RAVEN, parseProbe, classify, type InstallMode, type TgdStatus } from "./install-mode.ts";
import { IDENTITY_CMD, TARGETS, buildTarget, detectDevice, parseIdentity, targetLabel, type Detection } from "./targets.ts";
import { readPackage, type Package } from "./package.ts";

export type Step = "check" | "prepare" | "upload" | "commit" | "start" | "health" | "finish";

export interface GogState {
  detection: Detection;     // model, firmware and the properties it came from
  firmware: string;
  firmwareOk: boolean;      // RAVEN has a receiver profile for it (Goggles 3 01.00.1600 only, for now)
  permissive: boolean;
  mode: InstallMode;        // standalone, or blocked by another mod platform
  other: string | null;     // the other platform found, for the status rows
  raven: string | null;     // RAVEN's version when installed (or in RAM)
  dir: string | null;
  ram: boolean;
  bootStart: boolean;       // armed: RAVEN starts at every normal power-on
  bootStartPossible: boolean;
  running: boolean;         // a RAVEN session runs now
  lastBoot: string | null;
  lastCrash: string | null;
}

export interface RunOpts {
  target: "ram" | "vendor";
  bootStart: boolean;
  log: (s: string) => void;
  step: (s: Step) => void;
  progress: (done: number, total: number) => void;
}

export interface RunResult { ok: boolean; rolledBack: boolean; error?: string; dir?: string }

export interface Goggles {
  readonly mock: boolean;
  /** Connect over ADB; when ADB is off, turn it on over the service interface first. */
  connect(log?: (s: string) => void): Promise<void>;
  state(): Promise<GogState>;
  run(bundle: Bundle, o: RunOpts): Promise<RunResult>;
  uninstall(purge: boolean, log: (s: string) => void): Promise<void>;
  setBootStart(on: boolean): Promise<void>;
  leaveRam(): Promise<void>;
  close(): Promise<void>;
}

export const SUPPORTED_FIRMWARE = TARGETS.g3.firmware;

/** SELinux state for fw 01.00.1600: physical addresses of the kernel's enforce word, written only
 *  when the word reads one of these signatures (a wrong address is skipped, never written). */
const SELINUX = { addrs: ["0x17b6648", "0x17e6888"], sigs: ["0x01000100", "0x01000000"], enforceOffset: 1 };

/** tinkerglass' contract: health_check_s 35, plus the stock UI's settle time and margin. */
const HEALTH_TIMEOUT_MS = 90_000;
const START_GRACE_MS = 5000;

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const healthy = (s: TgdStatus | null) => !!s?.session?.running && /healthy=1/.test(s.session.info ?? "");

function parseJson(out: string): Record<string, unknown> | null {
  const line = out.trim().split("\n").filter((l) => l.startsWith("{")).pop();
  if (!line) return null;
  try { return JSON.parse(line); } catch { return null; }
}

export class RealGoggles implements Goggles {
  readonly mock = false;
  private dev?: GogglesAdb;
  private adbOpts: AdbOpts;
  private pkgs = new Map<string, Package>();
  constructor(adbOpts: AdbOpts = {}) { this.adbOpts = adbOpts; }

  private async open() {
    await this.dev?.close();
    this.dev = await GogglesAdb.open(false, this.adbOpts);
  }

  async connect(log: (s: string) => void = () => {}) {
    // goggles with ADB this site may already use: no picker
    try { await this.open(); return; } catch { /* none yet */ }
    // the picker lists the goggles with ADB on or off; with ADB off, turn it on first
    if ((await enableAdbOverUsb(log)) === "already") { await this.open(); return; }
    // the goggles come back with ADB after a few seconds; an allowed device needs no click
    for (let i = 0; i < 20; i++) {
      await wait(1000);
      try { await this.open(); log("ADB is on"); return; } catch { /* not back yet */ }
    }
    throw new Error("ADB should be on now: click “Connect goggles” again.");
  }

  private need(): GogglesAdb {
    if (!this.dev) throw new Error("not connected");
    return this.dev;
  }

  /** A tgd command; its one JSON line. `bin` defaults to the installed tgd. */
  private async tgd(args: string, bin: string = RAVEN.tgd): Promise<Record<string, unknown>> {
    const r = await this.need().sh(`${bin} ${args} 2>&1`);
    const j = parseJson(r.out);
    if (!j) throw new Error(`tgd ${args.split(" ")[0]}: no answer (${r.out.trim().slice(-200) || `exit ${r.code}`})`);
    if (j.ok !== true) throw new Error(`tgd ${args.split(" ")[0]}: ${String(j.error ?? "failed")}`);
    return j;
  }

  private async status(): Promise<TgdStatus | null> {
    const r = await this.need().sh(`[ -x ${RAVEN.tgd} ] && ${RAVEN.tgd} status 2>&1`);
    return parseJson(r.out) as TgdStatus | null;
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
    const usb = `2ca3:${dev.usb.productId.toString(16).padStart(4, "0")}`;
    const detection = detectDevice(parseIdentity((await dev.sh(IDENTITY_CMD)).out, usb, dev.usb.productName || undefined));
    const firmware = detection.firmware;
    const firmwareOk = detection.model === "g3" && SUPPORTED_FIRMWARE.includes(firmware);
    const permissive = firmwareOk ? await this.makePermissive() : (await this.selinuxMode()) === "Permissive";
    const probe = parseProbe((await dev.sh(PROBE)).out);
    const mode = classify(probe);
    const s = probe.raven.status;
    const installed = !!s?.installed;
    return {
      detection, firmware, firmwareOk, permissive, mode,
      other: probe.tinkerglass.present ? `tinkerglass ${probe.tinkerglass.status?.version ?? ""}`.trim()
        : probe.natartos.present ? "natartos" : null,
      raven: installed ? s?.mods?.find((m) => m.kind === "mod")?.version ?? s?.version ?? "?" : null,
      dir: installed ? s?.dir ?? null : null, ram: !!s?.ram, bootStart: !!s?.armed, bootStartPossible: firmwareOk,
      running: !!s?.session?.running, lastBoot: s?.last_boot ?? null, lastCrash: s?.last_crash ?? null,
    };
  }

  private requirePermissive() {
    return this.selinuxMode().then((m) => {
      if (m !== "Permissive") throw new Error("SELinux is enforcing: reconnect the goggles (or restart them and connect again)");
    });
  }

  private async upload(pkg: Package, o: RunOpts) {
    const dev = this.need();
    const dirs = new Set<string>([`${RAVEN.stage}/files`]);
    for (const f of pkg.files) dirs.add(`${RAVEN.stage}/files/${f.path}`.replace(/\/[^/]+$/, ""));
    // the only directories host code creates (the ADB shell has umask 000): tgd normalises the
    // rest of the tree at commit and removes the stage afterwards
    const m = RAVEN.treeMode;
    const r = await dev.sh(`umask 022; { [ -d ${RAVEN.data} ] || mkdir -m ${m} ${RAVEN.data}; } && rm -rf ${RAVEN.stage} && ` +
      `mkdir -m ${m} ${RAVEN.stage} && mkdir -p ${[...dirs].map(shq).join(" ")}`);
    if (r.code !== 0) throw new Error(`cannot prepare ${RAVEN.stage}: ${r.out.trim().slice(-200)}`);
    const total = pkg.files.reduce((n, f) => n + f.size, 0);
    let done = 0;
    for (const f of pkg.files) {
      await dev.push(`${RAVEN.stage}/files/${f.path}`, f.data, f.mode);
      done += f.size;
      o.progress(done, total);
    }
    await dev.push(`${RAVEN.stage}/index`, new TextEncoder().encode(pkg.index), 0o644);
    await dev.sh(`chmod 755 ${RAVEN.stageTgd}`);
  }

  /** Start the session as at boot: tgd in the stock UI's domain (`su` may runcon into it only
   *  while permissive). init knows our service only after a boot trigger made it parse the rc. */
  private async startSession() {
    await this.tgd("start --detach", `runcon ${RAVEN.sessionDomain} ${RAVEN.tgd}`);
  }

  private async waitHealthy(log: (s: string) => void): Promise<TgdStatus | null> {
    const t0 = Date.now();
    let last: TgdStatus | null = null, seen = false, told = false;
    while (Date.now() - t0 < HEALTH_TIMEOUT_MS) {
      await wait(1000);
      try { last = await this.status(); } catch (e) { log(`waiting: ${e instanceof Error ? e.message : e}`); continue; }
      if (healthy(last)) return last;
      if (last?.session?.running) {
        seen = true;
        if (!told && /ui=\d+/.test(last.session.info ?? "") && !/ui=0\b/.test(last.session.info ?? "")) {
          told = true;
          log("the modded UI is up; tgd checks its health 35 s after it started…");
        }
      } else if (seen || Date.now() - t0 >= START_GRACE_MS) return last;
    }
    return last;
  }

  async run(bundle: Bundle, o: RunOpts): Promise<RunResult> {
    const { log } = o;
    o.step("check");
    await this.requirePermissive();
    const st = await this.state();
    if (st.mode.route === "blocked") throw new Error(st.mode.reason);
    // last line of defence: a payload only goes on the model it was built for
    const want = buildTarget(bundle.build);
    if (st.detection.model !== want)
      throw new Error(`This build is for ${TARGETS[want].label}, but the connected goggles are ${targetLabel(st.detection.model)}. Nothing was installed.`);
    if (!st.firmwareOk) throw new Error(`firmware ${st.firmware}: RAVEN needs ${SUPPORTED_FIRMWARE.join(" or ")}`);
    const ram = o.target === "ram";

    o.step("prepare");
    let pkg = this.pkgs.get(bundle.build.id);
    if (!pkg) {
      pkg = await readPackage(bundle.zip);
      this.pkgs.set(bundle.build.id, pkg);
    }
    log(`package ${pkg.dir}: ${pkg.files.length} files checked`);
    const before = await this.status().catch(() => null);
    if (before?.session?.running) {
      log("stopping the running RAVEN session…");
      await this.tgd("stop");
    }

    o.step("upload");
    log(`uploading ${pkg.files.length} files…`);
    await this.upload(pkg, o);

    o.step("commit");
    log(ram ? "installing into RAM…" : "installing (atomic swap, /vendor read-only afterwards)…");
    const commit = await this.tgd(`commit ${RAVEN.stage}${ram ? " --ram" : ""}`, RAVEN.stageTgd);
    const previous = typeof commit.previous === "string" ? commit.previous : null;
    await this.need().sh(`${RAVEN.tgd} journal ${shq(`${ram ? "RAM install" : "install"} ${pkg.dir} by the web flasher`)} >/dev/null 2>&1`);

    o.step("start");
    log("starting RAVEN…");
    await this.startSession();

    o.step("health");
    const after = await this.waitHealthy(log);

    o.step("finish");
    if (healthy(after)) {
      if (previous && !ram) { await this.tgd("finalize"); log(`removed the previous version ${previous}`); }
      if (!ram) {
        try {
          await this.tgd(o.bootStart ? "arm" : "disarm");
          log(o.bootStart ? "start at power-on: on" : "start at power-on: off");
        } catch (e) { log(`start at power-on unchanged: ${e instanceof Error ? e.message : e}`); }
      }
      log(`${pkg.dir} is running and healthy`);
      return { ok: true, rolledBack: false, dir: pkg.dir };
    }
    const crash = after?.last_crash ? ` (${after.last_crash})` : "";
    const error = `RAVEN did not become healthy${crash}`;
    log(error);
    let rolledBack = false;
    if (previous && !ram) {
      log(`rolling back to ${previous}…`);
      try {
        await this.tgd("stop").catch(() => {});
        await this.tgd("rollback");
        rolledBack = true;
        await this.startSession().catch(() => {});
      } catch (e) { log(`rollback failed: ${e instanceof Error ? e.message : e}`); }
    } else {
      await this.tgd("stop").catch(() => {});
    }
    return { ok: false, rolledBack, error };
  }

  async uninstall(purge: boolean, log: (s: string) => void) {
    await this.requirePermissive();
    if (!(await this.status())) { log("RAVEN is not installed"); return; }
    log(purge ? "removing RAVEN and its saved channels…" : "removing RAVEN (saved channels are kept)…");
    const r = await this.tgd(`uninstall${purge ? " --purge" : ""}`);
    log(`removed${r.ram ? " (including the RAM try)" : ""}; the stock UI is running`);
    log("restart the goggles once to finish (radio fully stock, SELinux back to normal)");
  }

  async setBootStart(on: boolean) {
    await this.requirePermissive();
    await this.tgd(on ? "arm" : "disarm");
  }

  async leaveRam() {
    await this.tgd("leave-ram");
  }

  async close() { await this.dev?.close(); this.dev = undefined; }
}

const MOCK_G3 = detectDevice(parseIdentity("e3t_zv902\n10.00.67.17", "2ca3:0020"));
const MOCK_N3 = detectDevice(parseIdentity("e3t_zv300\n10.00.59.41", "2ca3:0020"));
const MOCK_G2 = detectDevice(parseIdentity("e3t_zv900\n", "2ca3:0020"));
const MOCK_UNKNOWN = detectDevice(parseIdentity("\n9.9.9", "2ca3:0020"));

class MockGoggles implements Goggles {
  readonly mock = true;
  constructor(kind: MockKind = "clean") {
    if (kind === "n3") Object.assign(this.s, { detection: MOCK_N3, firmware: MOCK_N3.firmware, firmwareOk: false });
    if (kind === "g2") Object.assign(this.s, { detection: MOCK_G2, firmware: MOCK_G2.firmware, firmwareOk: false });
    if (kind === "unknown") Object.assign(this.s, { detection: MOCK_UNKNOWN, firmware: MOCK_UNKNOWN.firmware, firmwareOk: false });
    if (kind === "installed") Object.assign(this.s, { raven: "0.2.9", dir: "v0.2.9-1a2b3c4d", bootStart: true, running: true, lastBoot: "ok" });
    if (kind === "tinkerglass") Object.assign(this.s, { other: "tinkerglass 0.3.0", mode: { route: "blocked", reason:
      "tinkerglass 0.3.0 is on these goggles (demo). tinkerglass isn't supported yet: support for adding RAVEN to tinkerglass is coming later. For now: remove tinkerglass with its own app (Uninstall), restart the goggles, then connect again." } });
  }
  private s: GogState = {
    detection: MOCK_G3, firmware: MOCK_G3.firmware, firmwareOk: true, permissive: true, mode: { route: "standalone" }, other: null,
    raven: null, dir: null, ram: false, bootStart: false, bootStartPossible: true, running: false, lastBoot: null, lastCrash: null,
  };
  async connect() { await wait(400); }
  async state() { await wait(150); return structuredClone(this.s); }
  async run(bundle: Bundle, o: RunOpts): Promise<RunResult> {
    const steps: Step[] = ["check", "prepare", "upload", "commit", "start", "health", "finish"];
    for (const st of steps) {
      o.step(st); o.log(`${st}…`);
      if (st === "upload") for (let i = 0; i <= 20; i++) { o.progress(i, 20); await wait(60); }
      else await wait(st === "health" ? 1800 : 400);
    }
    const dir = `v${bundle.build.mod_version}-mock1234`;
    Object.assign(this.s, { raven: bundle.build.mod_version, dir, ram: o.target === "ram", running: true });
    if (o.target === "vendor") this.s.bootStart = o.bootStart;
    return { ok: true, rolledBack: false, dir };
  }
  async uninstall(_purge: boolean, log: (s: string) => void) {
    await wait(600); log("removed; the stock UI is running");
    Object.assign(this.s, { raven: null, dir: null, ram: false, bootStart: false, running: false });
  }
  async setBootStart(on: boolean) { await wait(200); this.s.bootStart = on; }
  async leaveRam() { await wait(300); Object.assign(this.s, { ram: false, raven: null, dir: null, running: false }); }
  async close() {}
}

export type MockKind = "clean" | "installed" | "tinkerglass" | "n3" | "g2" | "unknown";
export const mockKind = (v: string | null): MockKind =>
  v === "installed" || v === "tinkerglass" || v === "n3" || v === "g2" || v === "unknown" ? v : "clean";
export const makeGoggles = (mock: boolean, kind: MockKind = "clean"): Goggles =>
  (mock ? new MockGoggles(kind) : new RealGoggles());
