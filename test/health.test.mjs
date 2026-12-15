import { test } from "node:test";
import assert from "node:assert/strict";
import { RealGoggles } from "../src/lib/goggles.ts";

// G3: SELinux is permissive, so the whole install runs over the ADB shell (g.tgd).
async function install(after) {
  const g = new RealGoggles();
  const steps = [], commands = [];
  g.pkgs.set("test", { dir: "test", files: [] });
  g.upload = g.startSession = async () => {};
  g.state = async () => ({ mode: { route: "standalone" }, model: "G3", firmware: "01.00.1600", firmwareOk: true, ready: true });
  g.status = async () => ({ last_crash: "old crash" });
  g.need = () => ({ sh: async () => {} });
  g.tgd = async cmd => { commands.push(cmd); return {}; };
  g.waitHealthy = async () => after;
  const result = await g.run({ build: { id: "test", firmware: ["01.00.1600"], standalone: {} } }, {
    target: "vendor", bootStart: true, log() {}, step: s => steps.push(s), progress() {},
  });
  return { result, steps, commands };
}

test("a fresh crash fails at health and never arms boot", async () => {
  const { result, steps, commands } = await install({ last_crash: "signal 11" });
  assert.equal(result.ok, false);
  assert.match(result.error, /signal 11/);
  assert.equal(steps.at(-1), "health");
  assert.ok(!commands.includes("arm"));
});

test("a timeout does not blame a previous crash", async () => {
  const { result } = await install({ last_crash: "old crash" });
  assert.doesNotMatch(result.error, /old crash/);
});

test("only a healthy session advances to finish and arms boot", async () => {
  const { result, steps, commands } = await install({ session: { running: true, info: "healthy=1" } });
  assert.equal(result.ok, true);
  assert.equal(steps.at(-1), "finish");
  assert.ok(commands.includes("arm"));
});

// N3: a non-persistent RAM-daemon trial. The receiver bins and fonts are staged on /data under the
// root ADB shell and analog_view is launched from there — no /vendor write, no SELinux toggle.
function n3Package() {
  const f = (path, size) => ({ path, mode: 0o644, label: "file", sha256: "", size, data: new Uint8Array(size) });
  return { dir: "v0.1.7-abc1234", index: "raven-index 1\n", version: "0.1.7", id: "abc12345", files: [
    f("mods/twotoz_analog/bin/analog_view", 10),
    f("mods/twotoz_analog/bin/rk_analogd", 10),
    f("mods/twotoz_analog/twotoz_analog.so", 5),
    f("mods/twotoz_analog/assets/raven_logo.rgba", 5),
    f("lib/ui/body.tgf", 5),
    f("lib/loader.so", 5),
    f("bin/tgd", 5),
    f("core/display.so", 5),
    f("menu", 5),
  ] };
}
const N3_RAM = {
  root: "/data/raven/current", data_root: "/data/raven", run_root: "/data/raven/run",
  ipc: "/data/raven/run/raven-analog",
  push: ["mods/twotoz_analog/", "lib/ui/", "bin/", "core/", "lib/", "NOTICE", "boot.rc", "menu"],
  entry: "mods/twotoz_analog/bin/analog_view", daemon: "mods/twotoz_analog/bin/rk_analogd",
  tgd: "bin/tgd", fonts: "lib/ui", args: ["--freq", "5865"],
};
async function installN3Ram(up, { ram = N3_RAM } = {}) {
  const g = new RealGoggles();
  const steps = [], sh = [], pushed = [], logs = [], svc = [];
  g.pkgs.set("test", n3Package());
  g.state = async () => ({ mode: { route: "standalone" }, model: "N3", firmware: "01.00.0900", firmwareOk: true, ready: true });
  g.need = () => ({
    usb: {},
    sh: async cmd => {
      sh.push(cmd);
      if (cmd.includes(" start --detach")) return { code: 0, out: '{"ok":true,"detached":true,"pid": 123}\n' };
      return { code: 0, out: "" };
    },
    push: async (path) => { pushed.push(path); },
  });
  g.runN3Service = async (_usb, cmd) => { svc.push(cmd); return { reply: 0 }; };
  g.n3Stop = async () => { sh.push("stop"); };
  g.n3WaitUi = async () => true;
  g.n3WaitUp = async () => up;
  let result, thrown;
  try {
    result = await g.run({ build: { id: "test", model: "N3", firmware: ["01.00.0900"], standalone: {}, ...(ram ? { ram } : {}) } }, {
      target: "ram", bootStart: false, log: s => logs.push(s), step: s => steps.push(s), progress() {},
    });
  } catch (e) { thrown = e; }
  return { result, thrown, steps, sh, pushed, logs, svc };
}

test("N3 stages the full standalone runtime, starts its modded UI with tgd, then launches analog_view", async () => {
  const { result, steps, sh, pushed, svc } = await installN3Ram(true);
  assert.equal(result.ok, true);
  assert.equal(steps.at(-1), "finish");
  assert.equal(result.dir, "/data/raven/current");
  // staged: runtime supervisor, loader, core mods and the receiver mod and fonts under /data
  for (const p of ["mods/twotoz_analog/bin/analog_view", "mods/twotoz_analog/bin/rk_analogd",
                   "mods/twotoz_analog/twotoz_analog.so", "lib/ui/body.tgf", "lib/loader.so",
                   "bin/tgd", "core/display.so", "menu", "version"])
    assert.ok(pushed.includes(`/data/raven/current/${p}`), p);
  assert.equal(pushed.filter(p => p === "/data/raven/current/index").length, 1);
  // tgd start runs in the root ADB domain; the stock UI is stopped first and a surviving process
  // would go through the dji_services lane
  assert.ok(sh.some(c => /\/data\/raven\/current\/bin\/tgd'? start --detach/.test(c)));
  assert.ok(sh.some(c => /setprop ctl\.stop dji_glasses/.test(c)));
  // analog_view runs beneath the preloaded UI: mod id set (do not stop it) and GUI alpha 0
  assert.ok(sh.some(c => /TG_UI_FONTS=.*\/data\/raven\/current\/lib\/ui.*TG_MOD_ID=twotoz_analog.*RK_GUI_ALPHA=0.*setsid .*\/data\/raven\/current\/mods\/twotoz_analog\/bin\/analog_view/.test(c)));
  assert.ok(sh.some(c => /chmod 755 .*analog_view.* .*rk_analogd.* .*bin\/tgd/.test(c)));
  assert.equal(sh[0], "stop", "any earlier trial is stopped first");
  assert.equal(svc.length, 0, "no service-lane kill when ctl.stop already removed the stock UI");
  // nothing touches /vendor, a remount or SELinux
  assert.ok(!sh.some(c => /\/vendor|remount|setenforce|devmem|tgd commit/.test(c)));
});

test("N3 kills a surviving stock dji_glasses through the dji_services lane and verifies it", async () => {
  const g = new RealGoggles(), calls = [], svc = [], logs = [];
  let pids = "4321 987";
  g.need = () => ({
    usb: {},
    sh: async (cmd) => {
      calls.push(cmd);
      if (cmd.includes("pidof dji_glasses")) return { code: 0, out: pids ? `${pids}\n` : "" };
      return { code: 0, out: "" };
    },
  });
  g.runN3Service = async (_usb, cmd) => { svc.push(cmd); pids = ""; return { reply: 0 }; };
  assert.equal(await g.n3StopStockUi(s => logs.push(s)), true);
  assert.deepEqual(svc, ["kill -9 4321 987"]);
  assert.ok(logs.some(l => /service lane|surviving stock UI/.test(l)));
  // a refusal fails the step instead of silently leaving the stock UI over VIDEO0
  pids = "4321";
  g.runN3Service = async () => ({ reply: null, error: "refused" });
  assert.equal(await g.n3StopStockUi(() => {}), false);
});

test("N3 reports the viewer log and stops when analog_view does not come up", async () => {
  const { result, steps, sh, logs } = await installN3Ram(false);
  assert.equal(result.ok, false);
  assert.match(result.error, /did not come up/);
  assert.ok(steps.includes("health"));
  assert.ok(sh.some(c => /view\.log/.test(c)), "the viewer log is read for the reason");
  await new Promise((r) => setImmediate(r));
  assert.ok(sh.at(-1) === "stop" || sh.slice(-12).some(c => c.includes("analog_view") || c.includes("rk_analogd")), "a failed start is cleaned up");
  assert.ok(logs.length);
});

test("N3 refuses a build without a RAM-daemon descriptor", async () => {
  const { thrown } = await installN3Ram(true, { ram: null });
  assert.match(thrown.message, /no N3 RAM-daemon descriptor/);
});
