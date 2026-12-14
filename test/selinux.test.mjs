import { test } from "node:test";
import assert from "node:assert/strict";
import { readSelinux, SELINUX_QUERY, selinuxDetails, selinuxSummary } from "../src/lib/selinux.ts";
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
    assert.deepEqual(state.selinux, { mode, code, out });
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
