<script lang="ts">
  import { go } from "../lib/route.svelte.ts";
  import { isMobile, hasWebUsb } from "../lib/env.ts";

  const features = [
    { t: "No extra hardware", d: "RAVEN uses the 5.8 GHz radio already inside your Goggles 3. No module, no adapter, no soldering." },
    { t: "Picture on the goggles' screen", d: "Analog video at up to 60 fields a second, on the goggles' own displays. NTSC and PAL, in colour." },
    { t: "RAVEN menu", d: "Press the 5D button while flying: change channel and band, scan, pick the best signal, all over live video." },
    { t: "Band scan with video check", d: "Scans every channel, shows the spectrum and marks the channels that really carry analog video." },
    { t: "Top bar", d: "Channel, frequency, signal bars and video lock at the top of the picture. On, off, or only after a change." },
    { t: "Automatic gain", d: "Close to the quad or far away: the receiver keeps its level so the picture stays clean." },
    { t: "Back to digital any time", d: "One menu row takes you back to the goggles' normal digital link. Nothing stock is replaced." },
    { t: "Try it before you keep it", d: "Install a build into RAM first: a reboot brings back what you had. Keep it only when you like it." },
  ];
  const steps = [
    { t: "Plug in", d: "Connect the goggles to a computer with a USB-C cable and power them on." },
    { t: "Pick a build", d: "Open the flasher in Chrome or Edge, connect, and choose a stable, latest or test build." },
    { t: "Try or install", d: "Try it in RAM, or install it so it starts at every boot. Update later with one click." },
  ];
  const faq = [
    { q: "Which goggles and firmware?", a: "DJI Goggles 3 on firmware 01.00.1600. The flasher checks the firmware before it installs anything." },
    { q: "What do I need on the goggles first?", a: "A mod loader has to be installed already. The flasher checks for it and won't install RAVEN without it." },
    { q: "Does it change the goggles' system?", a: "No. RAVEN never writes the system partition. It installs next to the mod loader, and a failed start rolls back by itself." },
    { q: "Can I use my phone?", a: "Not for installing: the flasher needs WebUSB on a computer (Chrome or Edge on Windows, macOS, Linux or ChromeOS)." },
    { q: "Can I fly digital again?", a: "Yes. Exit to digital from the RAVEN menu, or remove RAVEN from the flasher." },
    { q: "Is it finished?", a: "It is young and under active development. Test builds are marked as such. Use it at your own risk." },
  ];
  const canFlash = !isMobile && hasWebUsb;
</script>

<section class="hero">
  <div class="glow"></div>
  <div class="wrap">
    <p class="kicker">Analog FPV · DJI Goggles 3</p>
    <h1>Fly analog on your <span>Goggles 3</span>.</h1>
    <p class="lead">RAVEN turns the goggles' own radio into a 5.8 GHz analog receiver. Install it from your browser, try it in RAM, keep it when you like it.</p>
    <div class="ctas">
      {#if canFlash}
        <a class="btn red" href="/flasher" onclick={(e) => go("/flasher", e)}>Open the flasher</a>
      {:else}
        <span class="btn red off">Open the flasher on a computer</span>
      {/if}
      <a class="btn" href="/#features" onclick={(e) => go("/#features", e)}>What it does</a>
    </div>
    {#if !canFlash}<p class="note">The flasher needs Chrome or Edge on a computer. You can read everything here on your phone.</p>{/if}
    <div class="shot hero-shot"><img src="/screens/menu.webp" alt="RAVEN menu over live analog video in the goggles" width="1280" height="720" /></div>
  </div>
</section>

<section id="features" class="wrap sec">
  <h2>What RAVEN does</h2>
  <div class="grid">
    {#each features as f}
      <div class="card"><h3>{f.t}</h3><p>{f.d}</p></div>
    {/each}
  </div>
</section>

<section class="wrap sec shots">
  <figure class="shot"><img src="/screens/scan_result.webp" alt="Scan result: spectrum and the strongest channels" loading="lazy" width="1280" height="720" /><figcaption>Scan: the spectrum and the strongest channels, video marked</figcaption></figure>
  <figure class="shot"><img src="/screens/grid.webp" alt="Channel grid with all bands" loading="lazy" width="1280" height="720" /><figcaption>Every band and channel, tinted by the last scan</figcaption></figure>
  <figure class="shot"><img src="/screens/topbar.webp" alt="Top bar with channel and signal over the video" loading="lazy" width="1280" height="720" /><figcaption>Top bar: channel, signal and lock</figcaption></figure>
  <figure class="shot"><img src="/screens/receiver.webp" alt="Receiver settings" loading="lazy" width="1280" height="720" /><figcaption>Receiver settings and diagnostics</figcaption></figure>
</section>

<section id="how" class="wrap sec">
  <h2>How it works</h2>
  <ol class="steps">
    {#each steps as s, i}
      <li><b>{i + 1}</b><div><h3>{s.t}</h3><p>{s.d}</p></div></li>
    {/each}
  </ol>
  <div class="need card">
    <h3>You need</h3>
    <ul>
      <li>DJI Goggles 3, firmware 01.00.1600</li>
      <li>A mod loader on the goggles</li>
      <li>A computer with Chrome or Edge</li>
      <li>A USB-C cable</li>
    </ul>
  </div>
</section>

<section id="faq" class="wrap sec">
  <h2>Questions</h2>
  <div class="faq">
    {#each faq as f}
      <details><summary>{f.q}</summary><p>{f.a}</p></details>
    {/each}
  </div>
</section>

<section class="wrap sec end">
  <img src="/raven-dark.png" alt="" />
  {#if canFlash}
    <a class="btn red" href="/flasher" onclick={(e) => go("/flasher", e)}>Open the flasher</a>
  {:else}
    <p class="note">Open this page on a computer with Chrome or Edge to install RAVEN.</p>
  {/if}
</section>

<style>
  .wrap{width:min(1120px,calc(100% - 40px));margin:0 auto}
  .hero{position:relative;overflow:hidden;padding:72px 0 40px}
  .glow{position:absolute;inset:-200px -100px auto;height:640px;background:radial-gradient(600px 300px at 20% 30%,rgba(237,1,1,.22),transparent 70%),radial-gradient(500px 300px at 85% 10%,rgba(255,255,255,.05),transparent 70%);pointer-events:none}
  .hero .wrap{position:relative;text-align:center}
  .kicker{color:var(--red);font-weight:700;letter-spacing:.16em;text-transform:uppercase;font-size:13px}
  h1{font-size:clamp(36px,6vw,68px);line-height:1.04;letter-spacing:-.02em;margin-top:16px;font-weight:800}
  h1 span{color:var(--red)}
  .lead{color:var(--muted);font-size:clamp(17px,2vw,20px);line-height:1.55;max-width:680px;margin:20px auto 0}
  .ctas{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:32px}
  .btn{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:0 24px;border-radius:12px;font-weight:700;font-size:16px;text-decoration:none;color:#fff;border:1px solid var(--line);background:var(--cell)}
  .btn:hover{border-color:rgba(255,255,255,.25)}
  .btn.red{background:var(--red);border-color:var(--red)}
  .btn.red:hover{filter:brightness(1.1)}
  .btn.off{opacity:.55;cursor:default}
  .note{color:var(--faint);font-size:14px;margin-top:14px}
  .shot{border-radius:16px;overflow:hidden;border:1px solid var(--line);background:#000;box-shadow:0 30px 80px rgba(0,0,0,.5);margin:0}
  .shot img{display:block;width:100%;height:auto}
  .hero-shot{margin:48px auto 0;max-width:960px}
  .sec{padding:56px 0}
  h2{font-size:clamp(26px,3.4vw,36px);letter-spacing:-.01em;margin-bottom:26px}
  h2:before{content:"";display:block;width:36px;height:3px;background:var(--red);border-radius:2px;margin-bottom:14px}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
  @media (max-width:1000px){.grid{grid-template-columns:1fr 1fr}}
  @media (max-width:560px){.grid{grid-template-columns:1fr}}
  .card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px}
  .card h3{font-size:17px}
  .card p{color:var(--muted);font-size:15px;line-height:1.55;margin-top:8px}
  .shots{display:grid;grid-template-columns:1fr 1fr;gap:18px}
  figcaption{background:var(--card);color:var(--muted);font-size:14px;padding:12px 16px;border-top:1px solid var(--line)}
  .steps{list-style:none;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
  .steps li{display:flex;gap:16px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px}
  .steps b{flex:none;width:36px;height:36px;border-radius:50%;background:var(--red);display:grid;place-items:center;font-size:15px}
  .steps h3{font-size:17px}
  .steps p{color:var(--muted);font-size:15px;line-height:1.5;margin-top:6px}
  .need{margin-top:14px}
  .need ul{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:10px 28px;margin-top:12px;color:var(--muted);font-size:15px}
  .need li:before{content:"✓";color:var(--lock);font-weight:700;margin-right:8px}
  .faq{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  details{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 20px}
  summary{cursor:pointer;font-weight:600;font-size:16px;list-style:none;display:flex;justify-content:space-between;gap:12px}
  summary::-webkit-details-marker{display:none}
  summary:after{content:"+";color:var(--red);font-weight:800}
  details[open] summary:after{content:"–"}
  details p{color:var(--muted);font-size:15px;line-height:1.55;margin-top:10px}
  .end{text-align:center;display:flex;flex-direction:column;align-items:center;gap:26px;padding-bottom:80px}
  .end img{height:64px;max-width:80%}
  @media (max-width:860px){.shots,.faq{grid-template-columns:1fr}.steps{grid-template-columns:1fr}}
  @media (max-width:720px){.hero{padding:44px 0 24px}.hero-shot{margin-top:32px}.sec{padding:40px 0}.btn{width:100%}.ctas{flex-direction:column}}
</style>
