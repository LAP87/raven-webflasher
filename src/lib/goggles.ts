// The goggles, as the pages see them: real (WebUSB ADB) or the mock (?mock in the URL).
//
// Two install routes, by model:
//  - G3: RAVEN installs standalone — its own small runtime (raven-analog/raven standalone/, derived
//    from tinkerglass) in /vendor/raven. The install follows tinkerglass' host/core/src/install.ts
//    (AGPL-3.0-or-later, Copyright Zuim and contributors), cut down to one mod: upload an extracted
//    version to /data/raven/stage, `tgd commit` from the upload, start the session in the stock UI's
//    domain, wait for tgd's health check, then finalize (or roll back) and arm boot start.
//  - N3: no /vendor install is possible (Enforcing policy, no permissive toggle). RAVEN runs as a
//    non-persistent RAM-daemon trial instead — stage the receiver bins on /data under the root ADB
//    shell and launch analog_view, which loads the Sparrow2 hook, starts rk_analogd and draws
//    VIDEO0 itself (the build's `ram` descriptor). Nothing is written to /vendor; see installN3.
import { compatible, identify, IDENTITY_QUERY, models, type Identity, type Route } from "./models.ts";
import type { Bundle, RamDescriptor } from "./builds.ts";
import { GogglesAdb, adbDevice, pickGoggles, type AdbOpts } from "./adb.ts";
import { enableAdb as enableAdbOverUsb, runN3ServiceCommand, type N3ServiceResult } from "./usb-enable.ts";
import { PROBE, RAVEN, RAVEN_N3, parseProbe, classify, type InstallMode, type TgdStatus } from "./install-mode.ts";
import { readPackage, type Package } from "./package.ts";
import { isRootContext, observeSelinux, readSelinux, selinuxDetails, selinuxSummary, type SelinuxCheck } from "./selinux.ts";

export type Step = "check" | "prepare" | "upload" | "commit" | "start" | "health" | "finish";

export interface GogState extends Identity {
  permissive: boolean;      // observed/prepared while reading state (G3). N3 preparation is delayed
                            // until a mutating operation, so merely connecting stays read-only.
  ready: boolean;           // the install may proceed (G3: permissive; N3: root ADB + service lane)
  readyReason?: string;     // when !ready, why, for the UI; undefined when ready
  selinux?: SelinuxCheck;   // latest readback, including failed queries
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
  /** Read the model and firmware over ADB, then disconnect. With ADB off, the user picks the
   *  goggles and ADB is turned on first (`route`); nothing else is sent or written. */
  inspect(route: Route, log?: (s: string) => void): Promise<GogState>;
  /** Connect over ADB; when ADB is off, turn it on over the service interface first. */
  connect(log?: (s: string) => void, route?: Route): Promise<void>;
  state(): Promise<GogState>;
  run(bundle: Bundle, o: RunOpts): Promise<RunResult>;
  uninstall(purge: boolean, log: (s: string) => void): Promise<void>;
  setBootStart(on: boolean): Promise<void>;
  leaveRam(): Promise<void>;
  close(): Promise<void>;
}

function detectionOnly(id: Identity): GogState {
  const reason = id.model === "Unknown"
    ? "We couldn't confirm the model. Check the USB connection and try again."
    : !id.firmwareOk ? `This build does not match the tested ${id.model} firmware (${models[id.model].firmware}).`
    : `${id.model} firmware confirmed. This read-only check has ended.`;
  return {
    ...id, mode: { route: "blocked", reason }, permissive: false, ready: false, readyReason: reason, other: null,
    raven: null, dir: null, ram: false, bootStart: false, bootStartPossible: false,
    running: false, lastBoot: null, lastCrash: null,
  };
}

/** SELinux state shared by the standalone runtime and host: physical addresses of the kernel's
 *  enforce word, written only when the word reads one of these signatures. A wrong address is
 *  skipped, never written. Both addresses are tried on supported G3 and N3 firmware. */
const SELINUX = { addrs: ["0x17b6648", "0x17e6888"], sigs: ["0x01000100", "0x01000000"], enforceOffset: 1 };
const SELINUX_PERMISSIVE_WORD = "0x01000000";

/** tinkerglass' contract: health_check_s 35, plus the stock UI's settle time and margin. */
const HEALTH_TIMEOUT_MS = 90_000;
const START_GRACE_MS = 5000;
// The N3 RAM daemon has to load the Sparrow2 hook on-device and bring the stream up before the
// receiver reports usb=1 / demod=quadversity; don't give up before this.
const N3_START_GRACE_MS = 30_000;
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const healthy = (s: TgdStatus | null) => !!s?.session?.running && /healthy=1/.test(s.session.info ?? "");

function notHealthy(before: TgdStatus | null, after: TgdStatus | null): string {
  const lastCrash = after?.last_crash;
  const crash = lastCrash && lastCrash !== before?.last_crash
    ? ` (${before ? "" : "last recorded crash, timing unverified: "}${lastCrash})` : "";
  return `RAVEN did not become healthy${crash}`;
}

function parseJson(out: string): Record<string, unknown> | null {
  const line = out.trim().split("\n").filter((l) => l.startsWith("{")).pop();
  if (!line) return null;
  try { return JSON.parse(line); } catch { return null; }
}

export class RealGoggles implements Goggles {
  readonly mock = false;
  private dev?: GogglesAdb;
  private lastSelinux?: SelinuxCheck;
  private adbOpts: AdbOpts;
  enable: typeof enableAdbOverUsb = enableAdbOverUsb;   // the ADB enable (tests replace it)
  runN3Service: typeof runN3ServiceCommand = runN3ServiceCommand;   // the dji_services lane (tests replace it)
  private pkgs = new Map<string, Package>();
  constructor(adbOpts: AdbOpts = {}) { this.adbOpts = adbOpts; }

  // A separate short-lived connection: read the identity and disconnect. Never fall back to
  // installation; with ADB off, only the enable itself goes over the service lane.
  async inspect(route: Route, log: (s: string) => void = () => {}): Promise<GogState> {
    const dev = await this.link(true, route, log);
    try {
      const response = await dev.sh(IDENTITY_QUERY);
      return detectionOnly(identify(response.code === 0 ? response.out : ""));
    } finally {
      await dev.close();
    }
  }

  /** An ADB connection. With `pick`, the user chooses the goggles: one with ADB off has it turned
   *  on first. Without, a goggles this site may already open is used, or ADB is turned on. */
  private async link(pick: boolean, route: Route, log: (s: string) => void): Promise<GogglesAdb> {
    let device: USBDevice | undefined;
    if (pick) {
      device = await pickGoggles(this.adbOpts);
      if (!device) throw new Error("No goggles selected.");
      const d = adbDevice(device, this.adbOpts);
      if (d) { log("ADB was already on; the enable route was skipped."); return GogglesAdb.on(d, this.adbOpts); }
    } else {
      // goggles with ADB this site may already use: no picker
      try { const d = await GogglesAdb.allowed(this.adbOpts); if (d) { log("ADB was already on; the enable route was skipped."); return d; } } catch { /* none yet */ }
    }
    // the picker lists the goggles with ADB on or off; with ADB off, turn it on first
    log("ADB is off: turning it on…");
    device ??= await pickGoggles(this.adbOpts);
    if (!device) throw new Error("No goggles selected.");
    const on = await this.enable(log, { device, route, usb: this.adbOpts.usb });
    // the goggles come back with ADB after a few seconds; an allowed device needs no click
    for (let i = 0; on === "enabled" && i < 19; i++) {
      await wait(1000);
      try { const d = await GogglesAdb.allowed(this.adbOpts); if (d) { log("ADB is on"); return d; } } catch { /* not back yet */ }
    }
    const d = await GogglesAdb.allowed(this.adbOpts);
    if (d) { log("ADB is on"); return d; }
    throw new Error("ADB should be on now: click the button again.");
  }

  async connect(log: (s: string) => void = () => {}, route: Route = "G3") {
    await this.dev?.close();
    this.lastSelinux = undefined;
    this.dev = await this.link(false, route, log);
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

  private async selinuxMode(): Promise<SelinuxCheck["mode"]> {
    const { identity, context } = this.lastSelinux ?? {};
    this.lastSelinux = { ...await readSelinux((cmd) => this.need().sh(cmd)),
      ...(identity ? { identity } : {}), ...(context ? { context } : {}) };
    return this.lastSelinux.mode;
  }

  /** Make SELinux permissive until the next reboot through the signature-guarded /dev/mem route
   *  shared with tgd boot. The 32-bit word is read back after the byte write: getenforce alone is
   *  not a valid verifier on the N3 because u:r:su:s0 may be denied that query. */
  private async makePermissive(): Promise<boolean> {
    if ((await this.selinuxMode()) === "Permissive") return true;
    const dev = this.need();
    for (const a of SELINUX.addrs) {
      const v = (await dev.sh(`busybox devmem ${a} 32 2>&1`)).out.trim().toLowerCase();
      if (!SELINUX.sigs.includes(v)) continue;
      if (v === SELINUX_PERMISSIVE_WORD) return true;
      const target = "0x" + (parseInt(a, 16) + SELINUX.enforceOffset).toString(16);
      await dev.sh(`busybox devmem ${target} 8 0x00`);
      for (let i = 0; i < 10; i++) {
        const word = (await dev.sh(`busybox devmem ${a} 32 2>&1`)).out.trim().toLowerCase();
        if (word === SELINUX_PERMISSIVE_WORD || (await this.selinuxMode()) === "Permissive") return true;
        await wait(300);
      }
    }
    return false;
  }

  // ---- N3 RAM-daemon runtime -------------------------------------------------------------------
  // The N3 is never installed into /vendor: its Enforcing policy forbids the write, the staged tgd
  // is not executable there, and there is no runtime permissive toggle (setenforce denied, every
  // /dev/mem access EPERM). So RAVEN runs the proven bench path over ADB instead — stage the
  // receiver bins on /data under the root ADB shell (u:r:su:s0) and launch analog_view, which loads
  // the Sparrow2 hook on-device, starts rk_analogd and draws VIDEO0 itself. No /vendor write, no
  // SELinux toggle, nothing to brick; a power cycle returns the goggles to stock.

  /** The RAM descriptor for a run (the build's own), or the stable defaults for `state` detection. */
  private ramPaths(bundle?: Bundle): RamDescriptor {
    return bundle?.build.ram ?? {
      root: RAVEN_N3.root, data_root: RAVEN_N3.dataRoot, run_root: RAVEN_N3.run, ipc: RAVEN_N3.ipc,
      push: [], entry: RAVEN_N3.entry, daemon: RAVEN_N3.daemon, tgd: RAVEN_N3.tgd, fonts: RAVEN_N3.fonts, args: [],
    };
  }

  /** Is our RAM-trial viewer running now? */
  private async n3Alive(): Promise<boolean> {
    return (await this.need().sh(`pidof ${RAVEN_N3.process} >/dev/null 2>&1 && echo up`)).out.includes("up");
  }

  /** The receiver's analog.status as key=value pairs (empty when there is no status file). */
  private async n3StatusKV(ipc: string): Promise<Record<string, string>> {
    const r = await this.need().sh(`cat ${ipc}/analog.status 2>/dev/null`);
    const kv: Record<string, string> = {};
    for (const line of r.out.split("\n")) { const i = line.indexOf("="); if (i > 0) kv[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
    return kv;
  }

  /** Stop a running N3 trial: ask analog_view to leave VIDEO0, stop the tgd session (it stops
   *  the modded dji_glasses and restores the stock UI), then make sure the trial processes are
   *  gone. Never throws. */
  private async n3Stop(ram: RamDescriptor, log: (s: string) => void = () => {}): Promise<void> {
    const entry = `${ram.root}/${ram.entry}`;
    const tgd = `${ram.root}/${ram.tgd ?? RAVEN_N3.tgd}`;
    const fonts = `${ram.root}/${ram.fonts}`;
    await this.need().sh(
      `[ -x ${shq(entry)} ] && TG_UI_FONTS=${shq(fonts)} TG_MOD_ID=twotoz_analog ${shq(entry)} stop >/dev/null 2>&1; ` +
      `[ -x ${shq(tgd)} ] && ${shq(tgd)} stop >/dev/null 2>&1; ` +
      `pkill -x ${RAVEN_N3.process} 2>/dev/null; pkill -x rk_analogd 2>/dev/null; ` +
      `for p in $(pidof dji_glasses); do tr '\\0' '\\n' < /proc/$p/environ 2>/dev/null | grep -q ${shq(ram.root)} && kill -9 $p 2>/dev/null; done; true`).catch(() => {});
    for (let i = 0; i < 20 && (await this.n3Alive()); i++) await wait(300);
    await wait(500);
    // The trial stops the stock UI while it owns VIDEO0. If analog_view was killed instead of
    // stopped, nothing restarted it: bring the goggles back to a usable stock UI.
    await this.need().sh(
      `[ "$(getprop init.svc.dji_glasses)" = running ] || ` +
      `{ setprop dji.glasses_service 1; setprop ctl.start dji_glasses; }`).catch(() => {});
    log("stopped the running RAM trial");
  }

  /** Run one command as uid 0 in u:r:dji_services:s0 through the N3 service lane, if the lane is
   *  attached to the ADB device. */
  private async n3ServiceCommand(cmd: string, log: (s: string) => void): Promise<N3ServiceResult> {
    const dev = this.need();
    if (!dev.usb) return { reply: null, error: "the service lane is not available" };
    const r = await this.runN3Service(dev.usb, cmd);
    if (r.error) log(`service lane: ${r.error}`);
    return r;
  }

  /** Stop the stock UI before tgd spawns RAVEN's preloaded one. In su:s0 ctl.stop stops init's
   *  service but the dji_services process can survive and keep planes 5/6 over VIDEO0; the
   *  dji_services lane is the one domain SELinux lets kill it. */
  private async n3StopStockUi(log: (s: string) => void): Promise<boolean> {
    const dev = this.need();
    const r = await dev.sh(`setprop ctl.stop dji_glasses; sleep 1; pidof dji_glasses 2>/dev/null || true`);
    const pids = r.out.trim().split(/\s+/).filter((p) => /^\d+$/.test(p));
    if (!pids.length) { log("the stock UI is stopped."); return true; }
    log(`stopping the surviving stock UI (pid ${pids.join(", ")}) through the service lane.`);
    const res = await this.n3ServiceCommand(`kill -9 ${pids.join(" ")}`, log);
    if (res.error) return false;
    for (let i = 0; i < 10; i++) {
      await wait(200);
      const left = await dev.sh(`pidof dji_glasses 2>/dev/null || true`);
      const now = left.out.trim().split(/\s+/).filter((p) => /^\d+$/.test(p));
      if (!pids.some((p) => now.includes(p))) return true;
    }
    log("the stock UI is still running.");
    return false;
  }

  /** Wait until the loader inside the preloaded dji_glasses has every module and has drawn. */
  private async n3WaitUi(ram: RamDescriptor, log: (s: string) => void): Promise<boolean> {
    const healthPath = `${ram.run_root}/health`, bcPath = `${ram.run_root}/breadcrumb`;
    const t0 = Date.now();
    let last = "";
    while (Date.now() - t0 < 15_000) {
      const r = await this.need().sh(
        `cat ${shq(healthPath)} 2>/dev/null; echo; cat ${shq(bcPath)} 2>/dev/null; echo; pidof dji_glasses 2>/dev/null || true`);
      const lines = r.out.replaceAll("\r", "").split("\n");
      const health = lines.find((l) => l.includes("pid=")) ?? "";
      const kv: Record<string, string> = {};
      for (const tok of health.split(/\s+/)) { const i = tok.indexOf("="); if (i > 0) kv[tok.slice(0, i)] = tok.slice(i + 1); }
      const done = lines.some((l) => l.trim() === "done");
      const loaded = Number(kv.loaded ?? -1), expected = Number(kv.expected ?? -1), pid = Number(kv.pid ?? -1);
      const alive = lines.some((l) => l.trim().split(/\s+/).includes(String(pid)) && pid > 0);
      last = `loaded=${kv.loaded ?? "?"}/${kv.expected ?? "?"} breadcrumb=${done ? "done" : "?"} pid=${kv.pid ?? "?"}`;
      if (loaded > 0 && loaded === expected && done && alive) {
        log(`modded dji_glasses ready (${last})`);
        return true;
      }
      await wait(200);
    }
    log(`the modded UI did not become ready (${last || "no health report"})`);
    return false;
  }

  /** Start RAVEN's runtime from /data (tgd in the root ADB domain): stop the stock UI, spawn the
   *  preloaded dji_glasses (core.display GUI lease + 5D keys), wait until its modules are loaded. */
  private async n3StartUi(ram: RamDescriptor, log: (s: string) => void): Promise<void> {
    const dev = this.need();
    const tgd = `${ram.root}/${ram.tgd ?? RAVEN_N3.tgd}`;
    if (!(await this.n3StopStockUi(log)))
      throw new Error("could not stop the stock UI: the N3 service lane did not allow killing it in dji_services");
    log("starting the RAVEN UI runtime (tgd start).");
    const r = await dev.sh(`${shq(tgd)} start --detach 2>&1`);
    const j = parseJson(r.out);
    if (!j || j.ok !== true) throw new Error(`tgd start failed: ${r.out.trim().slice(-300) || `exit ${r.code}`}`);
    if (!(await this.n3WaitUi(ram, log))) throw new Error("the modded dji_glasses did not load its modules");
  }

  /** Wait for the viewer to come up: its process stays alive and the receiver reports the Sparrow2
   *  link with the CP Fusion hook loaded (usb=1, demod=quadversity). A rejected hook
   *  (demod=unavailable) fails. Without a VTX there is no picture yet, which is not a failure. */
  private async n3WaitUp(ram: RamDescriptor, log: (s: string) => void): Promise<boolean> {
    const t0 = Date.now();
    let told = false, lastDemod = "";
    while (Date.now() - t0 < N3_START_GRACE_MS) {
      await wait(1000);
      if (!(await this.n3Alive())) return false;   // exited during start: the log says why
      const kv = await this.n3StatusKV(ram.ipc);
      if (!Object.keys(kv).length) continue;
      if (!told) { told = true; log(`receiver: demod=${kv.demod ?? "?"} usb=${kv.usb ?? "?"} cfg=${kv.cfg ?? "?"} stream=${kv.stream ?? "?"}`); }
      if (kv.demod && kv.demod !== lastDemod) lastDemod = kv.demod;
      if (kv.demod === "unavailable") { log("the CP Fusion hook was rejected (demod=unavailable)"); return false; }
      if (kv.usb === "1" && kv.demod === "quadversity") {
        log(`receiver up: signal_db=${kv.signal_db ?? "?"} link=${kv.link ?? "?"} st_video0=${kv.st_video0 ?? "0"} fps`);
        return true;
      }
    }
    // still running at the grace deadline but the Sparrow link never confirmed: report, treat as
    // started (the daemon is up; it keeps retrying the hook and the window)
    log(`analog_view is running; the Sparrow2 link has not confirmed yet (demod=${lastDemod || "?"})`);
    return this.n3Alive();
  }

  async state(): Promise<GogState> {
    const dev = this.need();
    const response = await dev.sh(IDENTITY_QUERY);
    const id = identify(response.code === 0 ? response.out : "");
    if ((id.model !== "G3" && id.model !== "N3") || !id.firmwareOk) return detectionOnly(id);
    const { firmwareOk } = id;
    // The G3 is made permissive while its state is prepared. Connecting to an N3 stays read-only:
    // readiness is only a root ADB shell (u:r:su:s0). RAVEN never installs into /vendor on the N3,
    // so there is no SELinux toggle and no service lane to prepare.
    let permissive = false, ready: boolean, readyReason: string | undefined;
    if (id.model === "N3") {
      this.lastSelinux = await observeSelinux((cmd) => dev.sh(cmd));
      const root = isRootContext(this.lastSelinux);
      ready = root;
      readyReason = root ? undefined
        : "RAVEN needs a root ADB shell on the N3 (u:r:su:s0). The connected shell is not root: open the N3's root ADB and connect again.";
    } else {
      permissive = await this.makePermissive();
      ready = permissive;
      readyReason = permissive ? undefined : selinuxSummary(this.lastSelinux);
    }
    const probe = parseProbe((await dev.sh(PROBE)).out);
    const mode = classify(probe);
    let raven: string | null, ram: boolean, running: boolean, dir: string | null;
    let bootStart = false, lastBoot: string | null = null, lastCrash: string | null = null;
    if (id.model === "N3") {
      // RAVEN on the N3 is RAM only: a running analog_view, never a /vendor install.
      running = ready && (await this.n3Alive());
      ram = running;
      dir = running ? RAVEN_N3.root : null;
      raven = running ? ((await dev.sh(`cat ${RAVEN_N3.version} 2>/dev/null`)).out.trim() || "?") : null;
    } else {
      const s = probe.raven.status;
      const installed = !!s?.installed;
      raven = installed ? s?.mods?.find((m) => m.kind === "mod")?.version ?? s?.version ?? "?" : null;
      dir = installed ? s?.dir ?? null : null;
      ram = !!s?.ram; bootStart = !!s?.armed; running = !!s?.session?.running;
      lastBoot = s?.last_boot ?? null; lastCrash = s?.last_crash ?? null;
    }
    return {
      ...id, permissive, ready, readyReason, selinux: this.lastSelinux, mode,
      other: probe.tinkerglass.present ? `tinkerglass ${probe.tinkerglass.status?.version ?? ""}`.trim()
        : probe.tinkerglass.partial ? "tinkerglass (incomplete uninstall)"
        : probe.tinkerglass.usbActive ? "tinkerglass USB"
        : probe.natartos.present ? "natartos" : null,
      raven,
      // N3 boot start is unavailable (RAM-daemon trial only); only the G3 installs to /vendor.
      dir, ram, bootStart, bootStartPossible: firmwareOk && id.model === "G3",
      running, lastBoot, lastCrash,
    };
  }

  /** Ensure the install may proceed — the G3 permissive, or the N3's root ADB shell — and
   *  return the assessed state. Reads the goggles afresh. */
  private async requireReady(): Promise<GogState> {
    const st = await this.state();
    if (!st.ready) {
      const detail = st.selinux ? `\n${selinuxDetails(st.selinux)}` : "";
      throw new Error(`${st.readyReason ?? selinuxSummary(st.selinux)}${detail}`);
    }
    return st;
  }

  private async package(bundle: Bundle): Promise<Package> {
    let pkg = this.pkgs.get(bundle.build.id);
    if (!pkg) { pkg = await readPackage(bundle.zip); this.pkgs.set(bundle.build.id, pkg); }
    return pkg;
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

  private async waitHealthy(log: (s: string) => void, graceMs: number = START_GRACE_MS): Promise<TgdStatus | null> {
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
      } else if (seen || Date.now() - t0 >= graceMs) return last;
    }
    return last;
  }

  async run(bundle: Bundle, o: RunOpts): Promise<RunResult> {
    o.step("check");
    const st = await this.requireReady();
    if (st.mode.route === "blocked") throw new Error(st.mode.reason);
    if (!compatible(st, bundle.build)) throw new Error("This build does not match the connected goggles and firmware.");
    return st.model === "N3" ? this.installN3(bundle, o) : this.installG3(bundle, o);
  }

  // The N3 runs the standalone package as a non-persistent trial from /data under the root ADB
  // shell (u:r:su:s0). The whole package is staged under /data/raven/current; tgd (built with
  // -DRK_N3 so TG_PATH_CURRENT is /data/raven/current) starts the preloaded dji_glasses there -
  // core.display provides the GUI-hide lease and 5D key filter - and analog_view draws VIDEO0
  // beneath it with TG_MOD_ID/RK_GUI_ALPHA=0. Nothing is written to /vendor and SELinux stays
  // Enforcing; teardown stops both and restores the stock UI.
  private async installN3(bundle: Bundle, o: RunOpts): Promise<RunResult> {
    const { log } = o;
    const dev = this.need();
    const ram = bundle.build.ram;
    if (!ram) throw new Error(
      "This build has no N3 RAM-daemon descriptor. Rebuild RAVEN from the n3_0900 profile (raven-analog/raven).");

    o.step("prepare");
    const pkg = await this.package(bundle);
    log(`package ${pkg.dir}: ${pkg.files.length} files checked`);
    const staged = pkg.files.filter((f) => ram.push.some((p) => f.path === p.replace(/\/$/, "") || f.path.startsWith(p)));
    if (!staged.length) throw new Error("the package has no files to stage for the N3 RAM route");
    await this.n3Stop(ram, log);   // end any earlier trial (restores stock digital first)
    // The stock agent needs its receiver up before the hook load resets it: a trial started right
    // after the UI came back fails the first SET_BW (the hook is up, the RF is not). Let it settle.
    log("waiting for the stock receiver to settle…");
    await wait(20_000);
    // The receiver's run state is kept on /data and survives a trial (a power cycle does not clear
    // it). A stale l1c.cfg tells analog_view the Sparrow2 hook is still loaded, so it skips loading
    // it and rk_analogd talks to a stock receiver: the tune then fails (-3) and the viewer exits. A
    // stale gui_hidden/gui_hide keeps the stock GUI hidden behind it. Clear the state so every RAM
    // trial starts from a fresh receiver and a fresh tgd session.
    const stale = [
      `${ram.ipc}/l1c.cfg`, `${ram.ipc}/analog.status`, `${ram.ipc}/analog.cmd`, `${ram.ipc}/sdr-canvas.bin`,
      `${ram.run_root}/display/gui_hidden`, `${ram.run_root}/display/gui_hide`, `${ram.run_root}/display/popup.lock`,
      `${ram.run_root}/twotoz_analog/view.lock`,
      `${ram.run_root}/stop.req`, `${ram.run_root}/session`, `${ram.run_root}/health`, `${ram.run_root}/breadcrumb`,
      `${ram.run_root}/crash`, `${ram.run_root}/session.lock`,
    ];
    await dev.sh(`rm -f ${stale.map(shq).join(" ")}`);

    o.step("upload");
    const dirs = new Set<string>([ram.root, ram.run_root, `${ram.data_root}/config`, `${ram.data_root}/data`,
      `${ram.data_root}/state`, `${ram.data_root}/log`]);
    for (const f of staged) dirs.add(`${ram.root}/${f.path}`.replace(/\/[^/]+$/, ""));
    const mk = await dev.sh(`umask 022; rm -rf ${shq(ram.root)} && mkdir -p ${[...dirs].map(shq).join(" ")}`);
    if (mk.code !== 0) throw new Error(`cannot prepare ${ram.root}: ${mk.out.trim().slice(-200)}`);
    log(`staging ${staged.length} files to ${ram.root}…`);
    const total = staged.reduce((n, f) => n + f.size, 0);
    let done = 0;
    for (const f of staged) { await dev.push(`${ram.root}/${f.path}`, f.data, f.mode); done += f.size; o.progress(done, total); }
    await dev.push(`${ram.root}/index`, new TextEncoder().encode(pkg.index), 0o644);
    const entry = `${ram.root}/${ram.entry}`, fonts = `${ram.root}/${ram.fonts}`;
    const tgd = `${ram.root}/${ram.tgd ?? RAVEN_N3.tgd}`;
    const daemon = `${ram.root}/${ram.daemon}`, splash = `${ram.root}/bin/raven-splash`;
    await dev.sh(`chmod 755 ${[...new Set([entry, daemon, tgd, splash])].map(shq).join(" ")} 2>/dev/null; true`);
    await dev.push(`${ram.root}/version`, new TextEncoder().encode(pkg.dir), 0o644);

    o.step("start");
    try {
      log("starting the RAVEN UI runtime (tgd start).");
      await this.n3StartUi(ram, log);
      log("starting analog_view (loads the Sparrow2 hook, starts rk_analogd, draws VIDEO0).");
      const args = (ram.args ?? []).map(shq).join(" ");
      // setsid + detach so the viewer keeps running after the one-shot ADB shell returns. Close the
      // shell's inherited descriptors in the child: otherwise the background viewer keeps the ADB
      // shell stream open and the flasher waits on the launch forever. TG_MOD_ID tells analog_view
      // the modded dji_glasses is its UI parent (do not stop it); RK_GUI_ALPHA=0 hides the stock
      // OSD through core.display while keeping the 5D joystick.
      const launch = await dev.sh(
        `cd ${shq(ram.root)} && TG_UI_FONTS=${shq(fonts)} TG_MOD_ID=twotoz_analog RK_GUI_ALPHA=0 setsid sh -c ` +
        `'exec 3>&- 4>&- 5>&- 6>&- 7>&- 8>&- 9>&-; exec "$0" "$@"' ` +
        `${shq(entry)} ${args} </dev/null >${shq(`${ram.root}/view.log`)} 2>&1 &`, 8000);
      if (launch.code !== 0) throw new Error(`could not launch analog_view: ${launch.out.trim().slice(-200)}`);

      o.step("health");
      if (await this.n3WaitUp(ram, log)) {
        o.step("finish");
        log(`${pkg.dir} is running from RAM`);
        return { ok: true, rolledBack: false, dir: ram.root };
      }
    } catch (e) {
      log(e instanceof Error ? e.message : String(e));
    }
    const tail = (await dev.sh(
      `tail -n 20 ${shq(`${ram.root}/view.log`)} 2>/dev/null; ` +
      `tail -n 20 ${shq(`${ram.ipc}/rk_analogd.log`)} 2>/dev/null; ` +
      `tail -n 20 ${shq(`${ram.data_root}/log/raven.log`)} 2>/dev/null`)).out.trim();
    if (tail) log(`logs: ${tail.slice(-1200)}`);
    await this.n3Stop(ram);
    return { ok: false, rolledBack: false, error: "analog_view did not come up (see the log)" };
  }

  // The G3 route: SELinux is permissive, so the whole install runs over the ADB shell.
  private async installG3(bundle: Bundle, o: RunOpts): Promise<RunResult> {
    const { log } = o;
    const ram = o.target === "ram";

    o.step("prepare");
    const pkg = await this.package(bundle);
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

    if (healthy(after)) {
      o.step("finish");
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
    const error = notHealthy(before, after);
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
    const st = await this.requireReady();
    if (st.model === "N3") {
      // RAM-daemon trial: stop it (stock digital restored) and remove the /data tree. No /vendor
      // write and no SELinux toggle, so there is nothing to undo there.
      const ram = this.ramPaths();
      await this.n3Stop(ram, log);
      log(purge ? "removing the RAM runtime and saved channels…" : "removing the RAM runtime (saved channels are kept)…");
      await this.need().sh(purge ? `rm -rf ${shq(ram.data_root)}` : `rm -rf ${shq(ram.root)} ${shq(ram.run_root)}`);
      log("removed; the stock UI is running");
      log("a power cycle returns the radio fully to stock");
      return;
    }
    if (!(await this.status())) { log("RAVEN is not installed"); return; }
    log(purge ? "removing RAVEN and its saved channels…" : "removing RAVEN (saved channels are kept)…");
    const r = await this.tgd(`uninstall${purge ? " --purge" : ""}`);
    log(`removed${r.ram ? " (including the RAM try)" : ""}; the stock UI is running`);
    log("restart the goggles once to finish (radio fully stock, SELinux back to normal)");
  }

  async setBootStart(on: boolean) {
    const st = await this.requireReady();
    if (st.model === "N3") throw new Error("Start at power-on is not available on the Goggles N3.");
    await this.tgd(on ? "arm" : "disarm");
  }

  async leaveRam() {
    const dev = this.need();
    const id = identify((await dev.sh(IDENTITY_QUERY)).out);
    if (id.model === "N3") {
      // Stop the viewer (stock digital restored); the staged /data files are left for a quick
      // restart, and a reboot would clear the running process just the same.
      await this.n3Stop(this.ramPaths());
    } else {
      await this.tgd("leave-ram");
    }
  }

  async close() { await this.dev?.close(); this.dev = undefined; }
}

class MockGoggles implements Goggles {
  readonly mock = true;
  constructor(kind: MockKind = "clean") {
    if (kind === "n3") Object.assign(this.s, { model: "N3", firmware: models.N3.firmware, bootStartPossible: false, permissive: false });
    if (kind === "installed") Object.assign(this.s, { raven: "0.2.9", dir: "v0.2.9-1a2b3c4d", bootStart: true, running: true, lastBoot: "ok" });
    if (kind === "tinkerglass") Object.assign(this.s, { other: "tinkerglass 0.3.0", mode: { route: "blocked", reason:
      "tinkerglass 0.3.0 is on these goggles (demo). tinkerglass isn't supported yet: support for adding RAVEN to tinkerglass is coming later. For now: remove tinkerglass with its own app (Uninstall), restart the goggles, then connect again." } });
  }
  private s: GogState = {
    model: "G3", firmware: models.G3.firmware, firmwareOk: true, permissive: true, ready: true, mode: { route: "standalone" }, other: null,
    raven: null, dir: null, ram: false, bootStart: false, bootStartPossible: true, running: false, lastBoot: null, lastCrash: null,
  };
  async inspect(_route: Route) {
    const { model, firmware, firmwareOk } = this.s;
    return detectionOnly({ model, firmware, firmwareOk });
  }
  async connect(_log?: (s: string) => void, _route?: Route) { await wait(400); }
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

export type MockKind = "n3" | "clean" | "installed" | "tinkerglass";
export const makeGoggles = (mock: boolean, kind: MockKind = "clean"): Goggles =>
  (mock ? new MockGoggles(kind) : new RealGoggles());
