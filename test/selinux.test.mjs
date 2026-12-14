import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareN3Selinux, readSelinux, SELINUX_QUERY, N3_SETENFORCE, selinuxDetails, selinuxSummary } from "../src/lib/selinux.ts";
import { RealGoggles } from "../src/lib/goggles.ts";
import { IDENTITY_QUERY } from "../src/lib/models.ts";

test("readback keeps output and exit code and recognizes successful fallback output", async () => {
  for (const [out, mode] of [
    ["Permissive\r\n", "Permissive"], ["Enforcing\n", "Enforcing"],
    ["0\n", "Permissive"], ["1\n", "Enforcing"], ["Disabled\n", "Disabled"],
    ["/system/bin/sh: getenforce: not found\r\n0\r\n", "Permissive"],
  ]) {
    const calls = [];
    const result = await readSelinux(async cmd => { calls.push(cmd); return { code: 0, out }; });
    assert.deepEqual(result, { mode, code: 0, out });
    assert.deepEqual(calls, [SELINUX_QUERY]);
  }
});

test("denied, failed, empty and ambiguous readbacks never claim a known mode", async () => {
  for (const [code, out] of [
    [1, "cat: /sys/fs/selinux/enforce: Permission denied\n"],
    [0, "Permission denied\n"], [1, "Permissive\n"], [-1, "Permissive\n"],
    [0, ""], [0, "not permissive\n"], [0, "unexpected output\n"],
  ]) {
    const result = await readSelinux(async () => ({ code, out }));
    assert.deepEqual(result, { mode: "unknown", code, out });
    assert.match(selinuxSummary(result), /could not determine/);
    assert.ok(selinuxDetails(result).includes(`Exit code: ${code}`));
    assert.ok(selinuxDetails(result).includes(out || "(empty)"));
  }
});

test("transport exceptions remain available as query errors", async () => {
  const result = await readSelinux(async () => { throw new Error("USB disconnected"); });
  assert.deepEqual(result, { mode: "unknown", code: null, out: "", error: "USB disconnected" });
  assert.match(selinuxDetails(result), /Exit code: unavailable/);
  assert.match(selinuxDetails(result), /Query error: USB disconnected/);
});

test("N3 blocked state exposes diagnostics; failed preflight stops before upload", async () => {
  for (const [code, out, mode] of [[0, "Enforcing\n", "Enforcing"], [1, "Permission denied\n", "unknown"]]) {
    const calls = [];
    const g = new RealGoggles();
    g.need = () => ({ sh: async cmd => {
      calls.push(cmd);
      if (cmd === IDENTITY_QUERY) return { code: 0, out: "e3t_zv300\ne3t\n29024\n\n" };
      if (cmd === SELINUX_QUERY) return { code, out };
      return { code: 0, out: "" };
    } });
    const state = await g.state();
    assert.equal(state.permissive, false);
    assert.deepEqual(state.selinux, { mode, code, out,
      ...(mode === "Enforcing" ? { preparation: { code: 0, out: "" } } : {}),
    });
    calls.length = 0;
    const steps = [];
    await assert.rejects(g.run({}, { step: s => steps.push(s) }), error => {
      assert.ok(error.message.includes(selinuxSummary(state.selinux)));
      assert.ok(error.message.includes(selinuxDetails(state.selinux)));
      return true;
    });
    assert.deepEqual(steps, ["check"]);
    assert.deepEqual(calls, [SELINUX_QUERY]);
  }
});

test("N3 with existing ADB prepares SELinux and verifies readback", async () => {
  const calls = [];
  let mode = "Enforcing";
  const g = new RealGoggles();
  g.need = () => ({ sh: async cmd => {
    calls.push(cmd);
    if (cmd === IDENTITY_QUERY) return { code: 0, out: "e3t_zv300\ne3t\n29024\n\n" };
    if (cmd === SELINUX_QUERY) return { code: 0, out: mode };
    if (cmd === N3_SETENFORCE) { mode = "Permissive"; return { code: 0, out: "" }; }
    return { code: 0, out: "" };
  } });
  g.enable = () => { throw new Error("must not need USB enable"); };
  const state = await g.state();
  assert.equal(state.permissive, true);
  assert.equal(state.selinux.mode, "Permissive");
  assert.deepEqual(calls.slice(0, 4), [IDENTITY_QUERY, SELINUX_QUERY, N3_SETENFORCE, SELINUX_QUERY]);
  assert.match(selinuxDetails(state.selinux), /before preparation: Enforcing/);
  calls.length = 0;
  await g.state();
  assert.ok(!calls.includes(N3_SETENFORCE), "already permissive needs no preparation");
});

test("N3 preparation needs confirmed Enforcing and never trusts command success alone", async () => {
  for (const out of ["Permissive", "Disabled", "Permission denied", ""]) {
    const calls = [];
    await prepareN3Selinux(async cmd => { calls.push(cmd); return { code: 0, out }; });
    assert.deepEqual(calls, [SELINUX_QUERY]);
  }
  for (const result of [{ code: 0, out: "" }, { code: 1, out: "Permission denied" }, new Error("USB disconnected")]) {
    const calls = [];
    const check = await prepareN3Selinux(async cmd => {
      calls.push(cmd);
      if (cmd === SELINUX_QUERY) return { code: 0, out: "Enforcing" };
      if (result instanceof Error) throw result;
      return result;
    });
    assert.equal(check.mode, "Enforcing");
    assert.deepEqual(calls, [SELINUX_QUERY, N3_SETENFORCE, SELINUX_QUERY]);
    assert.ok(selinuxDetails(check).includes(result instanceof Error ? result.message : result.out || "(empty)"));
  }
});

test("unsupported N3 firmware exits before SELinux preparation", async () => {
  const calls = [];
  const g = new RealGoggles();
  g.need = () => ({ sh: async cmd => {
    calls.push(cmd);
    return { code: 0, out: "e3t_zv300\ne3t\nunsupported\n\n" };
  } });
  assert.equal((await g.state()).permissive, false);
  assert.deepEqual(calls, [IDENTITY_QUERY]);
});
