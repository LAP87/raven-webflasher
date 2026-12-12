// The DUML packer against frames recorded from a working ADB enable on our own goggles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pack, parseAll, enablePlan } from "../src/lib/duml.ts";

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
