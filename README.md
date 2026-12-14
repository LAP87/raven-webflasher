# RAVEN Web Flasher

Web page for DJI Goggles 3: pick a RAVEN build, try it in RAM, install it so it starts at every
boot, update to a newer one. Runs in Chrome or Edge over WebUSB, nothing to install on the PC.

RAVEN installs **standalone**: with its own small runtime (raven-analog/raven `standalone/`,
derived from tinkerglass), no mod loader needed. The only change in the goggles' menus is ANALOG in
Select Aircraft. The page does ADB enable (DUML), detection, install (RAM try or permanent),
start at power-on, update and uninstall.

Status: connecting and checking work on real goggles. The standalone install is host-tested (the
package is read and verified, the server lists real release entries) but **not yet verified on
real goggles**.

Close any `adb` server on the PC first (`adb kill-server`): it holds the goggles' ADB interface.

```sh
pnpm install
pnpm run build          # the page into dist/
pnpm start              # server on :8080 (PORT)
pnpm test               # server tests
pnpm run check          # type check
```

- `/` is the landing page, `/flasher` the flasher. On a phone, or in a browser without WebUSB,
  `/flasher` says it needs Chrome or Edge on a computer.
- `http://localhost:8080/flasher?mock` runs the flow with pretend goggles and builds;
  `?mock=installed` pretends RAVEN is on them already, `?mock=tinkerglass` that tinkerglass is
  (nothing can be installed), `?mock=n3` / `?mock=g2` / `?mock=unknown` the other detection states.

## Supported setups

For now RAVEN supports **fully stock** DJI Goggles 3 on firmware 01.00.1600 only: this flasher
installs RAVEN standalone. The Goggles N3 and Goggles 2 are detected and refused (“no build yet”):
N3 support is being ported, and G2 uses a different radio die. **tinkerglass is not supported yet**;
adding RAVEN to an installed tinkerglass from this site is planned. Until then the flasher detects
tinkerglass and asks to remove it first. Other mods, mod loaders or modified firmware are not
supported; the flasher detects them and installs nothing.

## Turning ADB on (any model, any build)

The enable goes over the goggles' DUML service interface (**Interface 4**, USB ID `2CA3 0020 04`).
The command id is not fixed: it moves between builds and between boots (`0x64` on a Goggles 3
running `01.00.1600`, `0x65` on another unit on `32055`). A hardcoded id therefore only works on
one build, so the flasher sends the recorded id first and then sweeps `0x60–0x6f`, treating a USB
disconnect as the success signal. That is model- and build-independent, so the Goggles N3 and
Goggles 2 turn ADB on the same way the Goggles 3 does, without a per-model payload.

### Windows: "Unable to claim interface"

On Windows, Chrome and Edge can only open that interface with the **WinUSB** driver; DJI Assistant
(its `device_bulk.inf`) and earlier Zadig use put **libusb-win32** on it, and connecting then fails
with `claimInterface ... Unable to claim interface`. Fix once with
[Zadig](https://zadig.akeo.ie/): Options → List All Devices → *BULK Interface (Interface 4)* →
WinUSB → Replace Driver, then replug.
The flasher says this in its error on Windows, and the landing page FAQ explains it. Only needed when
ADB is still off (once ADB is on, the flasher uses the ADB interface).

## Removing RAVEN

Open the flasher, connect, **Remove RAVEN** (`tgd uninstall`; saved channels are kept), then
restart the goggles once: that also returns the radio fully to stock. For one flight without
RAVEN: exit to digital in the RAVEN menu, or hold BACK while powering on.

**Don't upgrade or downgrade the DJI firmware** while RAVEN is on the goggles: RAVEN only works on
01.00.1600. After a firmware change the runtime skips its boot start (the goggles start stock);
remove RAVEN first if the firmware must change.

## Detection (`src/lib/targets.ts`, `src/lib/install-mode.ts`)

WebUSB alone cannot tell the models apart: all three enumerate as `2ca3:0020` in normal mode, and
in the hook/diagnostic state the Sparrow2 AP is `2ca3:1020` for both the Goggles 3 and the N3.
After connecting, one shell call reads the goggles' own properties:

- **model:** `ro.product.device` (`e3t_zv902` Goggles 3, `e3t_zv300` Goggles N3, `e3t_zv900`
  Goggles 2), with `ro.dji.build.version` as the fallback (`10.00.67.17` = G3 01.00.1600,
  `10.00.59.41` = N3 01.00.0900);
- **firmware:** `ro.dji.build.version`; RAVEN's receiver is built for Goggles 3 01.00.1600 only;

The **Target** dropdown defaults to Auto (the detected model). A selection that does not match the
connected goggles is refused with the evidence, and N3/G2 show “no build yet” with install off:
only Goggles 3 has a payload in this repo today. Builds are looked up by target id, so an N3
release becomes a data change.

The rest of the check is in `src/lib/install-mode.ts`, one shell round trip:

- **tinkerglass** (`/vendor/tinkerglass/current/bin/tgd`, installed or as a RAM try): blocked, not
  supported yet (planned). RAVEN never installs next to another mod platform (one boot hook, one
  UI);
- **natartos:** blocked while it runs; its files alone are inactive and left alone;
- **any other mod:** blocked when the running stock UI preloads a library that isn't RAVEN's, a
  program runs from writable storage (`/data`, `/cache`, `/tmp`, …), or DJI's saved boot command
  slot holds a command that isn't RAVEN's (the runtime itself never overwrites such a command);
- **RAVEN** (`/vendor/raven/current/bin/tgd status`): version, RAM try, start at power-on.

## Install (`src/lib/goggles.ts`, `src/lib/package.ts`)

The package is `index` + `files/<path>` (read and checked file by file in the browser), uploaded to
`/data/raven/stage`; the uploaded `tgd commit` writes it to `/vendor/raven` (or a RAM tmpfs) with an
atomic swap; the session starts in the stock UI's domain; after tgd's health check (35 s) the
previous version goes (`finalize`), or comes back (`rollback`); then start at power-on is armed or
not. Remove is `tgd uninstall` (saved channels are kept). The flow follows tinkerglass'
`host/core/src/install.ts` (AGPL-3.0-or-later).

- `LOCAL_BUILDS=<folder>` serves `builds.json` + `raven-*-standalone.zip` from a folder instead of
  GitHub.

## Server

`server.mjs` (Node 22+, no dependencies) serves the page and:

- `GET /api/builds`: the build list, read from the GitHub Releases of `GITHUB_REPO`. Each release
  carries `raven-<...>.json` (id, channel, title, notes, date, git, mod_version, core, firmware,
  `standalone: {size, sha256}`) and `raven-<...>-standalone.zip`; raven's `release.yml` attaches
  both when a release is published. A pre-release is the test channel, a `v*` tag stable.
- `GET /api/bundle/<id>/standalone`: that build's package from our own origin (GitHub's downloads
  can't be fetched by a web page), cached and checked against its sha256. The page checks it again.
- `GET /healthz`.

No accounts, no uploads, nothing stored about visitors.

## Railway

- Build: `pnpm install && pnpm run build`
- Start: `node server.mjs`
- Variables: `GITHUB_REPO` (default `raven-analog/raven`, where the RAVEN builds are released),
  `GITHUB_TOKEN`: needed while that repository is private (a fine-grained token with read-only
  access to its Contents, which covers releases); for a public repository it only raises the
  GitHub API limit. Railway sets `PORT`.

Keep one fixed domain: the browser remembers the goggles permission per domain.

Uses ya-webadb (MIT): see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Not affiliated with DJI. DJI is a trademark of SZ DJI Technology Co., Ltd.
