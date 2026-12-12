<script lang="ts">
  import { compareVersions } from "../lib/version.ts";
  import { fetchBuilds, loadBuild, selectionFor, RAVEN_MOD, type Build, type Bundle } from "../lib/builds.ts";
  import { makeGoggles, SUPPORTED_FIRMWARE, type GogState, type Step } from "../lib/goggles.ts";
  import { mockBuilds, mockLoad } from "../lib/mock.ts";

  const q = new URLSearchParams(location.search);
  const mock = q.has("mock");
  // ?mock=noloader / ?mock=broken: pretend goggles without a mod loader / with a damaged one
  const mk = q.get("mock");
  const gog = makeGoggles(mock, mk === "noloader" || mk === "broken" ? mk : "loader");

  type Screen = "connect" | "pick" | "install" | "done";
  let screen = $state<Screen>("connect");
  let busy = $state("");
  let error = $state("");
  let st = $state<GogState | null>(null);
  let builds = $state<Build[]>([]);
  let showTest = $state(false);
  let selId = $state<string | null>(null);
  let bootStart = $state(true);

  // the running (or last) install
  type Phase = "download" | "upload" | "start" | "finish";
  let run = $state<{ build: Build; target: "ram" | "vendor"; remove: boolean; route: "loader" | "standalone"; phase: Phase; pct: number;
    log: string[]; ok?: boolean; rolledBack?: boolean; error?: string } | null>(null);
  let bundles = new Map<string, Bundle>();

  const usb = typeof navigator !== "undefined" && "usb" in navigator;
  const route = $derived(st?.mode.route === "standalone" ? "standalone" : "loader");
  // standalone goggles only see builds that have a standalone package
  const visible = $derived(builds.filter((b) => (showTest || b.channel !== "test") && (route === "loader" || !!b.standalone)));
  const sel = $derived(builds.find((b) => b.id === selId) ?? null);
  const installedMods = $derived((st?.mods ?? []).filter((m) => m.kind === "mod").map((m) => m.id));
  const keeps = $derived(installedMods.filter((id) => id !== RAVEN_MOD));
  const blocked = $derived(!st ? "not connected"
    : st.mode.route === "blocked" ? st.mode.reason
    : !st.firmwareOk ? `firmware ${st.firmware}: RAVEN needs ${SUPPORTED_FIRMWARE.join(" or ")}`
    : !st.permissive ? "SELinux stayed enforcing: reconnect, or restart the goggles and connect again"
    : "");

  function isOn(b: Build) { return !!st?.raven && st.raven === b.mod_version; }
  function primaryLabel(b: Build | null): string {
    if (!b) return "Install";
    if (!st?.raven || st.ram) return `Install ${b.title}`;
    const c = compareVersions(b.mod_version, st.raven);
    return c > 0 ? `Update to ${b.title}` : c < 0 ? `Go back to ${b.title}` : "Reinstall";
  }
  function fmtDate(iso: string) {
    const h = (Date.now() - Date.parse(iso)) / 36e5;
    return h < 1 ? "just now" : h < 24 ? `${Math.round(h)} h ago` : new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }
  function pickDefault() {
    const stable = builds.filter((b) => b.channel === "stable");
    const newer = stable.find((b) => !st?.raven || compareVersions(b.mod_version, st.raven) > 0);
    selId = (newer ?? stable[0] ?? builds[0])?.id ?? null;
  }

  async function guard(label: string, f: () => Promise<void>) {
    busy = label; error = "";
    try { await f(); } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = ""; }
  }

  async function refresh() {
    st = await gog.state();
    builds = mock ? mockBuilds : await fetchBuilds();
    if (!selId || !builds.some((b) => b.id === selId)) pickDefault();
  }

  const connect = () => guard("Connecting…", async () => { await gog.connect(); await refresh(); screen = "pick"; });
  const enable = () => guard("Enabling ADB…", async () => {
    await gog.enableAdb((s) => (busy = s));
    await refresh(); screen = "pick";
  });

  async function start(target: "ram" | "vendor", remove = false) {
    const b = sel;
    if (!b || !st) return;
    // the checker decides the route; a blocked one installs nothing (buttons are off then too)
    if (st.mode.route === "blocked") { error = `${st.mode.reason} Nothing was installed.`; return; }
    const how = st.mode.route;
    run = { build: b, target, remove, route: how, phase: "download", pct: 0, log: [] };
    screen = "install";
    const log = (s: string) => { run!.log = [...run!.log.slice(-200), s]; };
    try {
      const key = `${b.id}/${how}`;
      let bundle = bundles.get(key);
      if (!bundle) {
        log(`downloading ${b.id} (${how === "loader" ? "for the mod loader" : "standalone"})…`);
        bundle = await (mock ? mockLoad : loadBuild)(b, how, (d, t) => (run!.pct = t ? d / t : 0));
        bundles.set(key, bundle);
        log("sha256 and file checks ok");
      }
      run.phase = "upload"; run.pct = 0;
      const mods = how === "loader" ? selectionFor(installedMods, !remove) : [];
      if (how === "loader") log(`mods: ${mods.join(", ")}`);
      const r = await gog.run(bundle, {
        route: how, target, mods, bootStart: target === "vendor" && bootStart && st.bootStartPossible, log,
        step: (s: Step) => {
          if (s === "start" || s === "health") { run!.phase = "start"; run!.pct = 0; }
          else if (s === "finish") run!.phase = "finish";
          else if (s === "commit") run!.pct = 1;
        },
        progress: (d, t) => (run!.pct = t ? d / t : 0),
      });
      run.ok = r.ok; run.rolledBack = r.rolledBack; run.error = r.error;
      if (r.ok) log(`running ${r.dir}`);
      else log(r.rolledBack ? `health check failed: rolled back (${r.error ?? ""})` : `failed: ${r.error ?? ""}`);
    } catch (e) {
      run.ok = false; run.error = e instanceof Error ? e.message : String(e); log(`error: ${run.error}`);
    }
    try { st = await gog.state(); } catch { /* reconnecting */ }
    screen = "done";
  }

  const leaveRam = () => guard("Ending the RAM try…", async () => { await gog.leaveRam(); await refresh(); });
  const copyLog = () => navigator.clipboard.writeText(run?.log.join("\n") ?? "");

  const PHASES: { id: Phase; label: (t: "ram" | "vendor") => string }[] = [
    { id: "download", label: () => "Download and check build" },
    { id: "upload", label: () => "Upload to the goggles" },
    { id: "start", label: () => "Start and health check" },
    { id: "finish", label: (t) => (t === "ram" ? "Running from RAM" : "Keep it, boot start") },
  ];
  const order: Phase[] = ["download", "upload", "start", "finish"];
  const stepNo = $derived(screen === "connect" ? 0 : screen === "pick" ? 1 : screen === "install" ? 2 : 3);
</script>

<div class="flasher">
  <div class="status">
    {#if mock}<span class="mock">Demo mode</span>{/if}
    {#if st}<span><i class="dot"></i>Goggles 3 · {st.firmware}</span>{:else}<span><i class="dot off"></i>No goggles connected</span>{/if}
  </div>

  <nav class="steps">
    {#each ["Connect", "Pick a build", "Install"] as label, i}
      <div class="step" class:on={i === stepNo} class:done={i < stepNo}><b>{i < stepNo ? "✓" : i + 1}</b>{label}</div>
    {/each}
  </nav>

  <div>
    {#if screen === "connect"}
      <section class="hero">
        <img src="/raven-dark.png" alt="" />
        <p>Analog FPV on your DJI Goggles 3.<br />Plug the goggles in with USB-C, power them on, then connect.</p>
        {#if !usb}
          <div class="msg warn">This browser has no WebUSB. Open this page in Chrome or Edge on a computer.</div>
        {:else}
          <button class="btn red big" onclick={connect} disabled={!!busy}>{busy || "Connect goggles"}</button>
          <button class="link" onclick={enable} disabled={!!busy}>Goggles not in the list? Enable ADB first</button>
        {/if}
        <div class="check"><span>Goggles 3, firmware 01.00.1600</span><span>Try it in RAM first</span><span>Nothing is written until you choose</span></div>
      </section>

    {:else if screen === "pick" && st}
      <section class="col">
        <div class="card dev">
          <div><small>Firmware</small><b>{st.firmware}</b></div>
          <div><small>Mod loader</small><b>{st.loader ? `v${st.loader}` : "none"}{st.loader && st.bootStart ? " · boot start" : ""}</b></div>
          <div><small>RAVEN now</small><b>{st.raven ? `${st.raven}${st.ram ? " · RAM try" : ""}` : "—"}</b></div>
        </div>
        {#if st.mode.route === "blocked"}
          <div class="card noloader">
            <h3>Nothing can be installed right now</h3>
            <p>{st.mode.reason}</p>
            <button class="btn" onclick={() => guard("Checking…", refresh)} disabled={!!busy}>{busy || "Check again"}</button>
          </div>
        {:else}
          <div class="route" class:alone={st.mode.route === "standalone"}>
            <b>{st.mode.route === "loader" ? "Installs into your mod loader" : "Installs standalone"}</b>
            <span>{st.mode.route === "loader"
              ? `Mod loader ${st.mode.loaderVersion} found: RAVEN goes in as a mod, next to your other mods.`
              : "No mod loader on these goggles: RAVEN installs on its own. Nothing else is needed."}</span>
          </div>
          {#if blocked}<div class="msg warn">{blocked}</div>{/if}
        {/if}
        {#if st.ram}
          <div class="msg">A RAM try is running. A reboot ends it, or <button class="link inline" onclick={leaveRam} disabled={!!busy}>end it now</button>.</div>
        {/if}
        {#if st.mode.route !== "blocked"}
        <div class="card list">
          {#each visible as b (b.id)}
            <button class="row" class:sel={b.id === selId} onclick={() => (selId = b.id)}>
              <span class="name">{b.title}</span>
              <span class="pill {b.channel}">{b.channel}</span>
              {#if isOn(b)}<span class="pill inst">{st.ram ? "in RAM" : "installed"}</span>{/if}
              <span class="m">{fmtDate(b.date)} · {b.notes.split("\n")[0]}</span>
            </button>
          {:else}
            <div class="row empty">{route === "standalone" && builds.length ? "No standalone builds published yet." : "No builds published yet."}</div>
          {/each}
        </div>
        {#if sel}<p class="notes">{#each sel.notes.split("\n") as n}<span>{n}</span>{/each}</p>{/if}
        <div class="btns">
          <button class="btn" onclick={() => start("ram")} disabled={!sel || !!blocked || !!busy}>Try in RAM<small>gone after a reboot</small></button>
          <button class="btn red" onclick={() => start("vendor")} disabled={!sel || !!blocked || !!busy}>{primaryLabel(sel)}<small>stays after a reboot</small></button>
        </div>
        <div class="opts">
          {#if st.bootStartPossible}<label><input type="checkbox" bind:checked={bootStart} /> Start RAVEN at every boot</label>{/if}
          <label><input type="checkbox" bind:checked={showTest} /> Show test builds</label>
        </div>
        {#if route === "loader" && keeps.length}<p class="hint">Keeps your other mods: {keeps.join(", ")}.</p>{/if}
        {/if}
      </section>

    {:else if (screen === "install" || screen === "done") && run}
      <section class="col">
        {#if screen === "done"}
          <div class="result" class:bad={!run.ok}>
            <h1>{run.ok ? (run.remove ? "RAVEN removed" : run.target === "ram" ? `${run.build.title} runs from RAM` : `${run.build.title} is installed`)
              : run.rolledBack ? "Health check failed: your previous version is back" : "That did not work"}</h1>
            <p>{run.ok ? (run.target === "ram" ? "Try it now: Select Aircraft → ANALOG. A reboot brings back what you had."
              : `${st?.bootStart ? "Starts at every boot. " : ""}In the goggles: Select Aircraft → ANALOG.`)
              : run.error ?? ""}</p>
          </div>
        {/if}
        <div class="card">
          <h2>{run.remove ? "Removing RAVEN" : `${run.target === "ram" ? "Trying" : "Installing"} ${run.build.title}`}{screen === "install" ? " — keep the goggles plugged in" : ""}</h2>
          {#each PHASES as p}
            {@const i = order.indexOf(p.id)}
            {@const cur = order.indexOf(run.phase)}
            <div class="st" class:ok={i < cur || (screen === "done" && run.ok)} class:run={i === cur && screen === "install"} class:wait={i > cur}>
              <span class="i">{i < cur || (screen === "done" && run.ok) ? "✓" : i === cur && screen === "install" ? "●" : "○"}</span>{p.label(run.target)}
              {#if i === cur && screen === "install" && run.pct > 0 && run.pct < 1}<span class="m">{Math.round(run.pct * 100)} %</span>{/if}
            </div>
          {/each}
          <pre class="log">{run.log.slice(-6).join("\n")}</pre>
        </div>
        {#if screen === "done"}
          <div class="card manage">
            <h2>Next</h2>
            <button class="row" onclick={() => { screen = "pick"; }}>Back to builds<span class="chev">›</span></button>
            {#if st?.ram}<button class="row" onclick={leaveRam} disabled={!!busy}>End the RAM try now<span class="m">as a reboot would</span><span class="chev">›</span></button>{/if}
            {#if st?.raven && !st.ram}<button class="row" onclick={() => start("vendor", true)} disabled={!!busy}>Remove RAVEN<span class="m">keeps your other mods</span><span class="chev">›</span></button>{/if}
            <button class="row" onclick={copyLog}>Copy the log<span class="chev">›</span></button>
          </div>
        {/if}
      </section>
    {/if}
    {#if error}<div class="msg err col">{error}</div>{/if}
  </div>
</div>

<style>
  .flasher{padding-bottom:48px}
  .status{display:flex;justify-content:center;gap:16px;align-items:center;margin-top:22px;color:var(--muted);font-size:14px}
  .mock{background:rgba(255,176,32,.15);color:var(--warn);font-weight:700;font-size:12px;letter-spacing:.06em;text-transform:uppercase;padding:4px 10px;border-radius:99px}
  .dot{width:9px;height:9px;border-radius:50%;display:inline-block;background:var(--lock);margin-right:8px}
  .dot.off{background:var(--faint)}
  .noloader{padding:24px;border-color:rgba(255,176,32,.35)}
  .noloader h3{font-size:19px;color:var(--warn)}
  .noloader p{color:var(--muted);font-size:15px;line-height:1.55;margin:10px 0 18px}
  .noloader .btn{width:100%}
  .route{display:flex;flex-direction:column;gap:4px;background:var(--card);border:1px solid var(--line);border-left:4px solid var(--lock);border-radius:12px;padding:14px 18px;margin-bottom:16px}
  .route.alone{border-left-color:var(--red)}
  .route b{font-size:16px}
  .route span{color:var(--muted);font-size:14px;line-height:1.5}
  .steps{display:flex;justify-content:center;margin:30px 0 26px}
  .step{display:flex;align-items:center;gap:10px;color:var(--faint);font-size:15px;font-weight:600}
  .step b{width:28px;height:28px;border-radius:50%;border:2px solid var(--faint);display:grid;place-items:center;font-size:13px}
  .step.on{color:#fff}.step.on b{border-color:var(--red);background:var(--red)}
  .step.done{color:var(--muted)}.step.done b{border-color:var(--lock);color:var(--lock)}
  .step+.step:before{content:"";width:70px;height:2px;background:var(--line);margin:0 18px}
  .col{width:min(760px,calc(100% - 32px));margin:0 auto}
  .card{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden;margin-bottom:16px}
  .card h2{font-size:14px;font-weight:600;color:var(--muted);padding:18px 24px 10px;letter-spacing:.05em;text-transform:uppercase}
  .row{display:flex;align-items:center;width:100%;min-height:62px;padding:0 24px;position:relative;font-size:18px;text-align:left}
  .row+.row{border-top:1px solid var(--line)}
  .row:hover:not(:disabled){background:var(--sel)}
  .row.sel{background:var(--sel)}
  .row.sel:before{content:"";position:absolute;left:0;top:8px;bottom:8px;width:4px;background:var(--red);border-radius:2px}
  .row .m{margin-left:auto;color:var(--muted);font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:55%}
  .row.empty{color:var(--faint)}
  .chev{color:var(--faint);margin-left:14px}
  .manage .row .chev:first-child,.manage .row>.chev{margin-left:auto}
  .manage .row .m+.chev{margin-left:14px}
  .pill{font-size:11px;font-weight:700;letter-spacing:.07em;padding:4px 9px;border-radius:99px;margin-left:12px;text-transform:uppercase}
  .pill.stable{background:rgba(53,208,127,.14);color:var(--lock)}
  .pill.latest{background:rgba(255,255,255,.1);color:#fff}
  .pill.test{background:rgba(255,176,32,.15);color:var(--warn)}
  .pill.inst{background:rgba(237,1,1,.16);color:#ff5a5a}
  .dev{display:flex}
  .dev div{flex:1;padding:14px 20px}.dev div+div{border-left:1px solid var(--line)}
  .dev small{display:block;color:var(--faint);font-size:12px;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px}
  .dev b{font-size:16px}
  .notes{color:var(--muted);font-size:14px;line-height:1.6;margin:-4px 4px 0;display:flex;flex-wrap:wrap;gap:4px 18px}
  .notes span:before{content:"· ";color:var(--red)}
  .btns{display:flex;gap:14px;margin-top:20px}
  .btn{flex:1;min-height:58px;border-radius:12px;display:grid;place-items:center;font-weight:700;font-size:17px;border:1px solid var(--line);background:var(--cell);padding:8px}
  .btn:hover:not(:disabled){border-color:rgba(255,255,255,.25)}
  .btn.red{background:var(--red);border-color:var(--red)}
  .btn.red:hover:not(:disabled){filter:brightness(1.1)}
  .btn small{display:block;font-weight:500;font-size:12px;color:rgba(255,255,255,.7);margin-top:2px}
  .big{width:380px;max-width:90%;min-height:70px;margin:40px auto 0;font-size:20px}
  .opts{display:flex;gap:26px;justify-content:center;margin-top:16px;color:var(--muted);font-size:14px}
  .opts input{accent-color:var(--red);margin-right:6px}
  .hint{color:var(--faint);font-size:13px;text-align:center;margin-top:12px;line-height:1.5}
  .hero{text-align:center;margin-top:56px;display:flex;flex-direction:column;align-items:center}
  .hero img{height:92px}
  .hero p{color:var(--muted);font-size:19px;margin-top:22px;line-height:1.5}
  .link{color:var(--muted);font-size:14px;margin-top:18px;text-decoration:underline;text-underline-offset:3px}
  .link.inline{margin:0;font-size:inherit}
  .check{display:flex;flex-wrap:wrap;gap:12px 26px;justify-content:center;margin-top:46px;color:var(--muted);font-size:15px}
  .check span:before{content:"✓";color:var(--lock);margin-right:8px;font-weight:700}
  .msg{border:1px solid var(--line);background:var(--card);border-radius:12px;padding:12px 16px;color:var(--muted);font-size:14px;margin-bottom:16px}
  .msg.warn{border-color:rgba(255,176,32,.4);color:var(--warn)}
  .msg.err{border-color:rgba(237,1,1,.5);color:#ff6b6b;margin-top:16px;white-space:pre-wrap}
  .hero .msg{margin-top:36px}
  .st{display:flex;align-items:center;height:52px;padding:0 24px;font-size:16px}
  .st+.st{border-top:1px solid var(--line)}
  .st .i{width:26px;font-weight:700}
  .st.ok .i{color:var(--lock)}.st.run .i{color:var(--red)}.st.wait{color:var(--faint)}
  .st .m{margin-left:auto;color:var(--muted);font-size:14px}
  .log{font:12.5px/1.6 ui-monospace,Consolas,monospace;color:var(--faint);padding:14px 24px;border-top:1px solid var(--line);min-height:96px;white-space:pre-wrap;margin:0}
  .result{text-align:center;margin:10px 0 28px}
  .result h1{font-size:28px}
  .result p{color:var(--muted);font-size:17px;margin-top:12px}
  .result.bad h1{color:#ff6b6b}
  @media (max-width:720px){
    .steps{margin:20px 0 18px}
    .step{font-size:13px;gap:6px}
    .step+.step:before{width:18px;margin:0 8px}
    .dev{flex-direction:column}
    .dev div+div{border-left:0;border-top:1px solid var(--line)}
    .row{flex-wrap:wrap;padding:12px 18px;font-size:16px;gap:6px 0}
    .row .m{margin-left:0;max-width:100%;width:100%;font-size:13px}
    .btns{flex-direction:column}
    .opts{flex-direction:column;align-items:center;gap:10px}
    .hero{margin-top:28px}
    .hero img{height:56px;max-width:80%}
    .hero p{font-size:16px;padding:0 16px}
    .check{flex-direction:column;align-items:center;gap:8px;margin-top:30px}
    .result h1{font-size:22px}
    .manage .row .m{width:auto}
  }
</style>
