// Model detection and target selection: the classifier, the mismatch rule, and payload lookup.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectDevice, parseIdentity, resolveTarget, payloadFor, buildsForTarget, buildTarget, targetLabel, TARGETS,
} from "../src/lib/targets.ts";

const id = (product, build, usb = "2ca3:0020") => parseIdentity(`${product}\n${build}`, usb);

test("classifies from ro.product.device", () => {
  assert.equal(detectDevice(id("e3t_zv902", "10.00.67.17")).model, "g3");
  assert.equal(detectDevice(id("e3t_zv300", "10.00.59.41")).model, "n3");
  assert.equal(detectDevice(id("e3t_zv900", "")).model, "g2");
  assert.equal(targetLabel("n3"), "Goggles N3");
});

test("firmware comes from the build string, per model", () => {
  assert.equal(detectDevice(id("e3t_zv902", "10.00.67.17")).firmware, "01.00.1600");
  assert.equal(detectDevice(id("e3t_zv300", "10.00.59.41")).firmware, "01.00.0900");
  assert.equal(detectDevice(id("e3t_zv900", "weird")).firmware, "build weird");
  assert.equal(detectDevice(id("e3t_zv900", "V01.05")).firmware, "V01.05");
});

test("the build string is the fallback when the product property is empty", () => {
  const d = detectDevice(id("", "10.00.59.41"));
  assert.equal(d.model, "n3");
  assert.equal(d.how, "build");
  assert.equal(d.firmware, "01.00.0900");
});

test("USB id is evidence only: 0020 and 1020 do not identify the model", () => {
  assert.equal(detectDevice(id("e3t_zv902", "10.00.67.17", "2ca3:1020")).model, "g3");
  assert.equal(detectDevice(id("e3t_zv300", "10.00.59.41", "2ca3:1020")).model, "n3");
  assert.match(detectDevice(id("e3t_zv300", "10.00.59.41", "2ca3:1020")).evidence.join("\n"), /does not identify the model/);
});

test("nothing readable: unknown, with evidence", () => {
  const d = detectDevice(id("", ""));
  assert.equal(d.model, "unknown");
  assert.equal(d.how, "none");
  assert.match(d.evidence.join("\n"), /ro\.product\.device: empty/);
  assert.match(d.evidence.join("\n"), /ro\.dji\.build\.version: empty/);
});

test("product and build disagree: conflict, refused", () => {
  const d = detectDevice(id("e3t_zv902", "10.00.59.41"));
  assert.equal(d.model, "g3"); // the product property wins for display
  assert.ok(d.conflict);
  assert.equal(resolveTarget("auto", d).kind, "unknown");
  assert.match(resolveTarget("auto", d).message, /Cannot identify/);
});

test("auto resolves to the detected model", () => {
  assert.deepEqual(resolveTarget("auto", detectDevice(id("e3t_zv902", "10.00.67.17"))),
    { kind: "ready", target: "g3", label: "Goggles 3" });
  assert.equal(resolveTarget("auto", detectDevice(id("e3t_zv300", "10.00.59.41"))).kind, "unsupported");
  assert.equal(resolveTarget("auto", detectDevice(id("e3t_zv900", ""))).kind, "unsupported");
});

test("a selected target that differs from the device is refused", () => {
  const d = detectDevice(id("e3t_zv902", "10.00.67.17"));
  const m = resolveTarget("n3", d);
  assert.equal(m.kind, "mismatch");
  assert.match(m.message, /Selected Goggles N3/);
  assert.match(m.message, /connected goggles are Goggles 3/);
  assert.match(m.message, /Nothing will be installed for the wrong model/);
});

test("an unknown device refuses even an explicit target", () => {
  const d = detectDevice(id("", ""));
  assert.equal(resolveTarget("g3", d).kind, "unknown");
});

test("N3 and G2 have no payload, with a reason", () => {
  const n3 = payloadFor("n3");
  assert.equal(n3.ok, false);
  assert.match(n3.reason, /being ported/);
  const g2 = payloadFor("g2");
  assert.equal(g2.ok, false);
  assert.match(g2.reason, /pigeon/);
  assert.deepEqual(payloadFor("g3"), { ok: true });
  assert.deepEqual(payloadFor("n3", true), { ok: true });
});

test("a published build makes an unsupported target installable (data change)", () => {
  const n3 = detectDevice(id("e3t_zv300", "10.00.59.41"));
  assert.equal(resolveTarget("auto", n3).kind, "unsupported");
  assert.deepEqual(resolveTarget("auto", n3, (t) => t === "n3"), { kind: "ready", target: "n3", label: "Goggles N3" });
  assert.equal(resolveTarget("n3", n3, (t) => t === "n3").kind, "ready");
});

test("the payload lookup is keyed by target; legacy G3 releases stay on G3", () => {
  const builds = [
    { id: "g3-fw", firmware: ["01.00.1600"] },
    { id: "g3-no-fw", firmware: [] },
    { id: "n3-fw", firmware: ["01.00.0900"] },
    { id: "n3-target", target: "n3", firmware: [] },
    { id: "g2-target", target: "g2", firmware: [] },
  ];
  assert.deepEqual(buildsForTarget(builds, "g3").map((b) => b.id), ["g3-fw", "g3-no-fw"]);
  assert.deepEqual(buildsForTarget(builds, "n3").map((b) => b.id), ["n3-fw", "n3-target"]);
  assert.deepEqual(buildsForTarget(builds, "g2").map((b) => b.id), ["g2-target"]);
  assert.equal(buildTarget({ firmware: ["01.00.1600"] }), "g3");
  assert.equal(buildTarget({}), "g3");
  assert.equal(TARGETS.g3.payload, true);
  assert.equal(TARGETS.n3.payload, false);
});
