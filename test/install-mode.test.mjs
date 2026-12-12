// The install-mode checker: loader vs standalone vs blocked, from the goggles' answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProbe, classify } from "../src/lib/install-mode.ts";

const ok = '{"ok":true,"installed":true,"version":"0.3.0","dir":"v0.3.0-d6e7c46d","mods":[],"tree":null,"ram":false}';
const run = (out) => classify(parseProbe(out));

test("a healthy loader: install as a mod", () => {
  assert.deepEqual(run(`@@LOADER\n${ok}\n@@STAGE\n`), { route: "loader", loaderVersion: "0.3.0" });
});

test("no loader: standalone", () => {
  assert.deepEqual(run("@@NO_LOADER\n@@STAGE\n"), { route: "standalone" });
});

test("a loader that doesn't answer, or a damaged one: blocked", () => {
  assert.equal(run("@@LOADER\nSegmentation fault\n@@STAGE\n").route, "blocked");
  assert.equal(run('@@LOADER\n{"ok":true,"installed":true,"index_error":"sdk 2"}\n@@STAGE\n').route, "blocked");
  assert.equal(run('@@LOADER\n{"ok":true,"installed":true,"tree":"missing lib/loader.so"}\n@@STAGE\n').route, "blocked");
  assert.equal(run('@@LOADER\n{"ok":true,"installed":false}\n@@STAGE\n').route, "blocked");
});

test("a standalone test session in RAM blocks both routes", () => {
  assert.equal(run("@@NO_LOADER\n@@STAGE\n3f9a21c0\n").route, "blocked");
  assert.equal(run(`@@LOADER\n${ok}\n@@STAGE\n3f9a21c0deadbeef\n`).route, "blocked");
  // stray names in the stage folder are not sessions
  assert.equal(run("@@NO_LOADER\n@@STAGE\nlost+found\n").route, "standalone");
});
