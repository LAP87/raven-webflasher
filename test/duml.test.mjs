// The DUML packer against frames recorded from a working ADB enable on our own goggles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pack, parseAll, enablePlan, enableFrame, enableCandidates, ADB_CMD_ID, ADB_CMD_SWEEP } from "../src/lib/duml.ts";

const hex = (b) => Buffer.from(b).toString("hex");

test("packs the recorded frames byte for byte", () => {
  const p = enablePlan();
  assert.equal(hex(p.handshake[0]), "550d04332a1f1027400001c24a");
  assert.equal(hex(p.handshake[1]), "550e04662a5c112740005104988e");
  assert.equal(hex(p.handshake[3]), "551204c72a9c132742003231310000005f9f");
  assert.equal(hex(p.handshake[4]), "551604fc2abc142740004f0100000000e80300005a6f");
  assert.equal(hex(p.handshake[27]), "551604fc2abc2b2740004f0100170000e803000007f1");
  assert.equal(p.handshake.length, 28);
  assert.equal(hex(p.enable), "550e04662a1b112740076401349d");
});

test("parses what it packs, skips noise and bad CRCs", () => {
  const a = pack({ sender: 1, receiver: 2, seq: 7, flags: 0x80, cmdset: 0, cmd: 1, payload: new Uint8Array([9, 8]) });
  const bad = Uint8Array.from(a); bad[bad.length - 1] ^= 1;
  const buf = new Uint8Array([0, 0x55, 3, ...a, ...bad, 0x55]);
  const got = parseAll(buf);
  assert.equal(got.length, 1);
  assert.deepEqual([got[0].sender, got[0].receiver, got[0].seq, got[0].cmd, [...got[0].payload]], [1, 2, 7, 1, [9, 8]]);
});

test("the recorded Goggles 3 enable frame is unchanged", () => {
  // Guards the fast path: the byte-for-byte vector above must stay byte-for-byte.
  assert.equal(hex(enableFrame(ADB_CMD_ID)), "550e04662a1b112740076401349d");
  assert.equal(hex(enablePlan().enable), hex(enableFrame(ADB_CMD_ID)));
});

test("the sweep starts with the recorded id, covers 0x60..0x6f once, and is model independent", () => {
  const c = enableCandidates();
  assert.equal(c[0].cmd, ADB_CMD_ID, "the recorded id is tried first (one frame on a G3 01.00.1600)");
  assert.equal(c.length, ADB_CMD_SWEEP[1] - ADB_CMD_SWEEP[0] + 1);
  assert.equal(new Set(c.map((x) => x.cmd)).size, c.length, "no id is tried twice");
  assert.deepEqual(c.map((x) => x.cmd).sort((a, b) => a - b),
    Array.from({ length: c.length }, (_, i) => ADB_CMD_SWEEP[0] + i));

  // Every candidate is a well-formed enable frame for its own id: cmdset 7, receiver 0x1b, payload 01.
  // This is what a build other than 01.00.1600 (for example the N3 on 01.00.0900) receives.
  for (const { cmd, frame } of c) {
    const frames = parseAll(frame);
    assert.equal(frames.length, 1);
    const f = frames[0];
    assert.deepEqual([f.cmdset, f.cmd, f.receiver, [...f.payload]], [0x07, cmd, 0x1b, [0x01]]);
    assert.equal(frame.length, 14, "payload stayed at one byte");
  }
});

test("a narrow sweep stays bounded and keeps the fast path when it is in range", () => {
  const two = enableCandidates(0x64, 0x65);
  assert.deepEqual(two.map((x) => x.cmd), [0x64, 0x65]);
  const outside = enableCandidates(0x60, 0x62);
  assert.deepEqual(outside.map((x) => x.cmd), [0x60, 0x61, 0x62], "an out-of-range id is not prepended");
  assert.deepEqual(enableCandidates(0x70, 0x6f), [], "an inverted range yields no candidates");
});
