# RAVEN Web Flasher

Web page for DJI Goggles 3: pick a RAVEN build, try it in RAM, install it so it starts at every
boot, update to a newer one. Runs in Chrome or Edge over WebUSB, nothing to install on the PC.

Status: first concept. The whole flow runs with pretend goggles (`/?mock`); the real USB side
comes next.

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
  `?mock=noloader` pretends the goggles have no mod loader (the flasher then refuses to install).
- `LOCAL_BUILDS=<folder>` serves `builds.json` + `raven-*.zip` from a folder instead of GitHub.

## Server

`server.mjs` (Node 22+, no dependencies) serves the page and:

- `GET /api/builds`: the build list, read from the GitHub Releases of `GITHUB_REPO`. Each release
  carries pairs of assets: `raven-<...>.zip` and `raven-<...>.json` (id, channel, title, notes,
  date, git, mod_version, core, firmware, size, sha256).
- `GET /api/bundle/<id>`: that build's zip from our own origin (GitHub's downloads can't be
  fetched by a web page), cached and checked against its sha256. The page checks it again.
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

Not affiliated with DJI. DJI is a trademark of SZ DJI Technology Co., Ltd.
