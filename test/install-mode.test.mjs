// The install-mode checker: standalone vs blocked, from the goggles' answers to PROBE.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProbe, classify } from "../src/lib/install-mode.ts";

const raven = '{"ok":true,"installed":true,"version":"0.1.00","dir":"v0.1.00-1805ada0","mods":[],"tree":null,"ram":false,"session":{"running":true,"info":"mode=boot","health":null}}';
const tg = '{"ok":true,"installed":true,"version":"0.3.0","session":{"running":false,"info":null,"health":null}}';
const out = ({ r = null, t = null, natDir = false, natRun = false } = {}) =>
  `${r === null ? "@@RAVEN_OFF" : `@@RAVEN_ON\n${r}`}\n${t === null ? "@@TG_OFF" : `@@TG_ON\n${t}`}\n` +
  `${natDir ? "@@NAT_DIR\n" : ""}${natRun ? "@@NAT_RUNNING\n" : ""}@@END\n`;
const run = (o) => classify(parseProbe(out(o)));

test("clean goggles: standalone", () => {
  assert.deepEqual(run(), { route: "standalone" });
});

test("RAVEN already there: standalone (install again, update, remove)", () => {
  assert.deepEqual(run({ r: raven }), { route: "standalone" });
  const p = parseProbe(out({ r: raven }));
  assert.equal(p.raven.status.version, "0.1.00");
  assert.equal(p.tinkerglass.present, false);
});

test("a RAVEN install that doesn't answer or is damaged: standalone with a note (installing repairs it)", () => {
  const a = run({ r: "Segmentation fault" });
  assert.equal(a.route, "standalone"); assert.match(a.note, /did not answer/);
  const b = run({ r: '{"ok":true,"installed":false,"index_error":"sdk 2"}' });
  assert.equal(b.route, "standalone"); assert.match(b.note, /damaged/);
});

test("tinkerglass installed: blocked, with its version", () => {
  const m = run({ t: tg });
  assert.equal(m.route, "blocked");
  assert.match(m.reason, /tinkerglass 0\.3\.0/);
  assert.equal(run({ t: tg, r: raven }).route, "blocked");
  assert.equal(run({ t: "garbage" }).route, "blocked");
});

test("natartos: blocked only while it runs; its files alone are a note", () => {
  assert.equal(run({ natDir: true, natRun: true }).route, "blocked");
  const m = run({ natDir: true });
  assert.equal(m.route, "standalone"); assert.match(m.note, /natartos/);
});

test("markers don't match each other", () => {
  const p = parseProbe(out());
  assert.equal(p.raven.present, false);
  assert.equal(p.tinkerglass.present, false);
  assert.equal(p.natartos.present, false);
});
