# Third-party notices

The flasher page bundles ya-webadb (https://github.com/yume-chan/ya-webadb): @yume-chan/adb,
@yume-chan/adb-daemon-webusb, @yume-chan/adb-credential-web, @yume-chan/stream-extra and their
dependencies, under the MIT License:

```
MIT License

Copyright (c) 2020-2025 Simon Chan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Screenshots background photo

The interface pictures in `public/screens/` are drawn over a photo by michasager on Pixabay,
free for use under the Pixabay Content License (https://pixabay.com/service/license-summary/).
The menus are rendered with RAVEN's own UI code (raven-analog/raven, `docs/readme/render.py`).

## tinkerglass (install flow and the runtime it installs)

The standalone install (`src/lib/goggles.ts`: stage upload, `tgd commit`, the session start in the
stock UI's domain, the health check, finalize and rollback, start at power-on; the detection in
`src/lib/install-mode.ts`) follows tinkerglass' `host/core/src/install.ts`, `tgd.ts`, `session.ts`
and `legacy.ts` (https://github.com/tinkerglass-org/tinkerglass, commit 8c953eb), and the package
it installs carries RAVEN's cut-down copy of tinkerglass' runtime (raven-analog/raven
`standalone/`, with its full notice in `standalone/NOTICE`).

tinkerglass — mod platform for DJI Goggles 3, Copyright (c) 2026 Zuim, AGPL-3.0-or-later. It is
based on toolya — https://toolya.dev (Copyright (c) 2026 grom-labs) and natartos (Copyright (c)
2026 grom-labs), whose section 7(b) terms ask to preserve the attribution
"toolya — https://toolya.dev"; the page footer carries it. Not endorsed by the tinkerglass project.
