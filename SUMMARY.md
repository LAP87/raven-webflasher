# Target selection for the RAVEN web flasher

Branch `target-selection` in `/tmp/opencode/flasher`. Local only: no push, no PR, no issue.

## What detection can and cannot read over WebUSB today

**Cannot:** the USB descriptor does not identify the model. In normal mode all three goggles
enumerate as DJI `2ca3:0020`; in the hook/diagnostic state the Sparrow2 AP (Goggles 3 and N3)
enumerates as `2ca3:1020`. A product string may be exposed by the browser, but it is not a reliable
model id, so it is recorded as evidence only.

**Can:** the flasher already opens an ADB shell after connecting. It used to read only
`ro.dji.build.version`; it now reads `ro.product.device; ro.dji.build.version` in the **same one
shell call** (no extra round trip):

| `ro.product.device` | `ro.dji.build.version` | model | firmware |
| --- | --- | --- | --- |
| `e3t_zv902` | `10.00.67.17` | Goggles 3 | `01.00.1600` |
| `e3t_zv300` | `10.00.59.41` | Goggles N3 | `01.00.0900` |
| `e3t_zv900` | (not sampled) | Goggles 2 | raw `build <value>` / `unknown` |
| empty | any known build | from the build string | from the build string |
| anything else | anything else | `unknown` | raw build / `unknown` |

The product property wins over the build string. If the two disagree, detection is marked as a
conflict and the flasher refuses to install. `detectDevice` / `parseIdentity` in
`src/lib/targets.ts` are pure functions; the evidence list is shown in a **Detection evidence**
`<details>` block on the pick screen and logged with `console.info("[raven] detection", …)`.

If ADB cannot be turned on, no model detection is possible. That is the same boundary the flasher
already has for installing: it needs the ADB shell for both. Note that the DUML ADB-enable frames in
`usb-enable.ts` were recorded on a Goggles 3; on an N3 or G2 with ADB off, that enable may not work,
and the flasher cannot identify the model until ADB is up. Detection itself makes no
model-specific writes.

## Exact diff stat

```
 README.md                |  30 ++++++--
 package.json             |   2 +-
 server.mjs               |   3 +
 src/lib/builds.ts        |   4 +
 src/lib/goggles.ts       |  36 ++++++---
 src/lib/targets.ts       | 196 +++++++++++++++++++++++++++++++++++++++++++++++
 src/pages/Flasher.svelte |  96 ++++++++++++++++++++---
 test/server.test.mjs     |   6 ++
 test/targets.test.mjs    | 107 ++++++++++++++++++++++++++
 9 files changed, 448 insertions(+), 32 deletions(-)
```

`src/lib/targets.ts` and `test/targets.test.mjs` are new. `SUMMARY.md` is this file and is not part
of the code diff.

## UI states

The pick screen now has a **Target** dropdown: `Auto · <detected>`, `Goggles 3`, `Goggles N3`,
`Goggles 2`. Default is Auto. The detected model and firmware appear in the top bar, the device
card and the right-hand status panel.

| state | what the page shows | install buttons |
| --- | --- | --- |
| Auto + Goggles 3 | the existing build list, unchanged | enabled (as before) |
| Auto + Goggles N3 | “No build for Goggles N3 yet” + why (CP half still being ported to `za530_lite`) | disabled |
| Auto + Goggles 2 | “No build for Goggles 2 yet” + why (radio die is `pigeon`, not Sparrow2) | disabled |
| Auto + unknown | “Could not identify the goggles” with the properties that were read | disabled |
| selected target ≠ detected | “That target does not match these goggles”, with `ro.product.device` / `ro.dji.build.version` evidence; if the selected target has no payload, its “no build” reason is shown too | disabled |
| selected N3 / G2 (no release) | “no build yet” card and/or warning; empty build list | disabled |

The refusal is enforced in three places, so a UI mistake cannot install the wrong payload:

1. `resolveTarget` in `src/lib/targets.ts` (mismatch, unknown, conflict, no payload);
2. `start()` in `Flasher.svelte` re-resolves before doing anything;
3. `RealGoggles.run()` compares the payload's target (`buildTarget(bundle.build)`) with the detected
   model and throws `Nothing was installed` on a mismatch.

For demos: `?mock=n3`, `?mock=g2`, `?mock=unknown` (plus the existing `installed` / `tinkerglass`).

## Payload lookup keyed by target id

`TARGETS` in `src/lib/targets.ts` is the single table: product id, firmware, known build strings,
`payload` flag and the reason when there is no payload.

- `buildTarget(build)` returns `g3` / `n3` / `g2`. An explicit `target` field on a release wins;
  otherwise N3/G2 firmware is inferred (`01.00.0900` → N3, `01.00.0600`/`V01.05` → G2); everything
  else (legacy G3 releases with `01.00.1600` or no firmware list) stays `g3`.
- `buildsForTarget(builds, target)` filters the list.
- `server.mjs` now passes a whitelisted `target` through from a release's JSON, so a future N3
  release is data: publish it with `target: "n3"` or `firmware: ["01.00.0900"]`.
- `resolveTarget(..., hasBuild)` treats a published standalone build for a target as a payload. An
  N3 release therefore makes the target installable without a code change; no release keeps the
  “no build yet” state.

**Goggles 3 is unchanged.** The same builds are selected (legacy releases map to `g3`), the same
package is downloaded and checked, and the upload/commit/health/arm flow is untouched. The only
identity change is that the existing `getprop` call now also reads `ro.product.device`.

## Tests

- `test/targets.test.mjs` (new): product/build classification, USB id as evidence only, empty
  properties, product/build conflict, Auto resolution, mismatch refusal, unknown refusal, N3/G2
  no-payload reasons, legacy G3 mapping, and “a published N3 build makes the target ready”.
- `test/server.test.mjs`: a known `target` passes through, an unknown one is dropped.
- `package.json`: `test` is now `node --test`. The old `node --test test/` does not resolve the
  directory on the Node 22.22 here; `node --test` discovers the same files.
- `pnpm test` → 29 pass; `pnpm run check` → 0 errors, 0 warnings; `pnpm run build` → OK.
- Checked the mock UI in headless Chromium for `clean` (G3), `n3`, `g2`, `unknown` and
  `clean → select N3` (mismatch): the expected cards appear and the install buttons are disabled.

## What the maintainer still has to provide

1. **N3 payload.** A standalone package for `e3t_zv300` / firmware `01.00.0900` (radio `za530_lite`,
   CP half ported). Publish it as a release with `firmware: ["01.00.0900"]` and preferably
   `target: "n3"`. The dropdown, list and target gate already accept it; no flasher code change is
   needed for that step.
2. **N3 version gate.** The runtime must refuse to start on a firmware other than `01.00.0900`, and
   the flasher's `firmwareOk` is still `model === "g3" && 01.00.1600` in `goggles.ts`; it needs a
   per-target firmware gate before N3 installs are allowed. Confirm the N3 SELinux enforce
   addresses too: `SELINUX.addrs` in `goggles.ts` are the G3 values and must not be reused blindly.
3. **G2 payload (if ever).** The G2 is not Sparrow2, so it needs a separate runtime, not just a new
   build. Also sample `ro.dji.build.version` on a G2 to replace the raw `build <value>` display.
4. **Confirm the property values on real units.** The classifier uses the values from the task
   (`e3t_zv902` / `e3t_zv300` / `e3t_zv900`, `10.00.67.17` / `10.00.59.41`); the mocks use the same.
   If a unit reports something else, add it to `TARGETS` (data) rather than changing the classifier.
5. **Optional follow-up.** The `payload` flag is now only a default; the build list is the real
   signal. It can be removed once an N3 release exists, leaving `TARGETS` purely descriptive.
