<script lang="ts">
  // The receive path as an animation: four antennas fused on the Sparrow2, the FM stream over USB,
  // the decoder on the goggles and the picture drawn line by line. Starts when it scrolls into view.
  import { reveal } from "../lib/motion.ts";

  // a noisy sine from (x0, y) to (x1, y): one input antenna
  function wave(x0: number, x1: number, y: number, amp: number, phase: number, seed: number) {
    let d = `M${x0} ${y}`;
    for (let x = x0; x <= x1; x += 4) {
      const n = Math.sin(x * 0.9 + seed) * Math.sin(x * 0.23 + seed * 3) * amp * 0.55;
      d += ` L${x} ${(y + Math.sin(x / 9 + phase) * amp + n).toFixed(1)}`;
    }
    return d;
  }
  const ys = [34, 92, 150, 208];
  const inputs = ys.map((y, k) => ({
    y,
    wave: wave(64, 168, y, 9, k * 1.3, k * 7 + 1),
    // from the end of the wave into the fusion node
    join: `M168 ${y} C214 ${y} 222 121 262 121`,
  }));
  const out = (() => {
    let d = "M300 121";
    for (let x = 300; x <= 480; x += 3) d += ` L${x} ${(121 + Math.sin(x / 9) * 17 * Math.min(1, (480 - x) / 36)).toFixed(1)}`;
    return d;
  })();
  const steps = [
    { t: "Sync", d: "finds every line + field" },
    { t: "CVBS decode", d: "luma, comb, burst colour" },
    { t: "NV12 frame", d: "written in place, no copies" },
  ];
</script>

<div class="pipe" use:reveal>
  <div class="node rf">
    <div class="head"><span class="tag">Sparrow2</span>
    <span class="role">the goggles' radio chip</span>
    <span class="spec">2× Cortex-M7 · 4 RX chains · 15.36 MS/s</span></div>
    <svg class="vis" viewBox="0 0 480 242" aria-hidden="true">
      <defs>
        <radialGradient id="core"><stop offset="0" stop-color="#ff4d4d" /><stop offset=".55" stop-color="#ed0101" /><stop offset="1" stop-color="#ed0101" stop-opacity="0" /></radialGradient>
        <linearGradient id="outg" x1="0" x2="1"><stop offset="0" stop-color="#ff3b3b" /><stop offset="1" stop-color="#ffffff" /></linearGradient>
      </defs>
      {#each inputs as a, k}
        <g class="ant" style="--k:{k}">
          <text x="0" y={a.y + 5}>ANT {k + 1}</text>
          <path class="w" d={a.wave} />
          <path class="j" d={a.join} />
          <path class="flow" d={a.join} />
        </g>
      {/each}
      <circle class="halo" cx="281" cy="121" r="44" fill="url(#core)" />
      <circle class="core" cx="281" cy="121" r="17" />
      <path class="out" d={out} stroke="url(#outg)" />
      <path class="out-flow" d={out} />
      <text class="num" x="281" y="176" text-anchor="middle">1 · CP CORE</text>
      <text class="lbl" x="281" y="198" text-anchor="middle">QuadFusion</text>
      <text class="sub" x="281" y="216" text-anchor="middle">4× IQ, weighted sum</text>
      <text class="num" x="420" y="176" text-anchor="middle">2 · AP CORE</text>
      <text class="lbl" x="420" y="198" text-anchor="middle">FM demod</text>
      <text class="sub" x="420" y="216" text-anchor="middle">phase step → video</text>
    </svg>
    <p class="desc">Hears all four antennas at once and turns them into one clean video signal.</p>
  </div>

  <div class="link"><span class="bits">USB<br /><em>FM_S8</em></span></div>

  <div class="node cpu">
    <div class="head"><span class="tag">E3T</span>
    <span class="role">the goggles' processor</span>
    <span class="spec">Cortex-A53 · NEON · fixed point</span></div>
    <div class="chip vis">
      {#each steps as s, k}<div class="st" style="--k:{k}"><i>{k + 3}</i><b>{s.t}</b><small>{s.d}</small></div>{/each}
    </div>
    <p class="desc">Rebuilds the analog picture from the signal.</p>
  </div>

  <div class="link"><span class="bits">VIDEO0<br /><em>plane</em></span></div>

  <div class="node disp">
    <div class="head"><span class="tag">OLED</span>
    <span class="role">your screen</span>
    <span class="spec">60 fields/s · Auto, 4:3, 16:9</span></div>
    <div class="screen vis"><div class="img"></div><div class="beam"></div></div>
    <p class="desc">Scaled onto the video layer, under DJI's own OSD.</p>
  </div>
</div>

<style>
  .pipe{display:grid;grid-template-columns:minmax(0,2.3fr) 64px minmax(0,1fr) 64px minmax(0,1.15fr);grid-template-rows:auto auto auto;gap:0;
    padding:34px;border-radius:24px;background:linear-gradient(180deg,rgba(16,20,25,.9),rgba(10,13,17,.9));border:1px solid var(--line);
    box-shadow:0 40px 90px rgba(0,0,0,.45);position:relative;overflow:hidden}
  .pipe:before{content:"";position:absolute;inset:0;background:radial-gradient(500px 260px at 30% 50%,rgba(237,1,1,.10),transparent 70%);pointer-events:none}
  /* desktop: every node spans the three rows, so heads, visuals and texts share a line */
  .node{display:contents;text-align:center}
  .head{grid-row:1;display:flex;flex-direction:column;align-items:center;text-align:center;align-self:end}
  .vis{grid-row:2;align-self:center;justify-self:center}
  .desc{grid-row:3;justify-self:center;text-align:center}
  .rf>*{grid-column:1}.cpu>*{grid-column:3}.disp>*{grid-column:5}
  .link{grid-row:2}
  .chip.vis,.screen.vis{justify-self:stretch;max-width:none}
  svg.vis{justify-self:stretch}
  .tag{font-size:20px;font-weight:800;letter-spacing:-.01em;color:#fff}
  .role{font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#ff5a5a;margin-top:4px}
  .spec{font:500 11.5px/1.4 ui-monospace,Consolas,monospace;color:var(--faint);margin:6px 0 18px}
  .desc{max-width:300px;line-height:1.5}
  .num{font-size:10px;font-weight:800;fill:#ff5a5a;letter-spacing:.12em}
  .node p{color:var(--muted);font-size:14px;margin-top:12px}
  svg{width:100%;height:auto;overflow:visible}
  text{font:700 11px Inter,"Segoe UI",sans-serif;fill:#9aa3ab;letter-spacing:.08em}
  .lbl{font-size:16px;fill:#fff;letter-spacing:0}
  .sub{font:500 10.5px ui-monospace,Consolas,monospace;fill:#7d8792;letter-spacing:0}
  .w{fill:none;stroke:rgba(255,255,255,.55);stroke-width:1.6;stroke-linejoin:round}
  .j{fill:none;stroke:rgba(255,255,255,.12);stroke-width:1.6}
  .flow{fill:none;stroke:#ff5a5a;stroke-width:2.4;stroke-linecap:round;stroke-dasharray:6 22}
  .out{fill:none;stroke-width:3.2;stroke-linejoin:round;filter:drop-shadow(0 0 6px rgba(237,1,1,.6))}
  .out-flow{fill:none;stroke:#fff;stroke-width:3.4;stroke-linecap:round;stroke-dasharray:2 30;opacity:.9}
  .core{fill:#ed0101;stroke:#fff;stroke-width:2}
  .halo{transform-origin:281px 121px;opacity:.7}

  .link{position:relative;height:3px;background:rgba(255,255,255,.08);border-radius:2px;margin:0;overflow:visible;align-self:center}
  /* ports where the line plugs into a block */
  .link:before{content:"";position:absolute;left:-4px;right:-4px;top:-3px;height:9px;z-index:1;pointer-events:none;
    background:radial-gradient(circle 4.5px at 4.5px 50%,#ff3b3b 98%,transparent),radial-gradient(circle 4.5px at calc(100% - 4.5px) 50%,#ff3b3b 98%,transparent)}
  .link:after{content:"";position:absolute;inset:0;border-radius:2px;
    background:repeating-linear-gradient(90deg,#ff3b3b 0 8px,transparent 8px 20px);background-size:20px 3px;opacity:.9}
  .bits{position:absolute;left:50%;top:14px;transform:translateX(-50%);white-space:nowrap;font-size:10px;font-weight:800;letter-spacing:.1em;color:var(--faint);text-align:center;line-height:1.5}
  .bits em{font:500 10px ui-monospace,Consolas,monospace;font-style:normal;letter-spacing:0}

  .chip{display:flex;flex-direction:column;gap:8px;width:100%;max-width:220px;padding:14px;border-radius:16px;
    background:repeating-linear-gradient(0deg,rgba(255,255,255,.02) 0 2px,transparent 2px 6px),#11161c;border:1px solid rgba(255,255,255,.12)}
  .st i{font-style:normal;font-size:11px;font-weight:800;color:#ff5a5a;margin-right:8px}
  .st b{font-size:14px}
  .st small{display:block;font:500 11px/1.4 ui-monospace,Consolas,monospace;color:var(--faint);margin-top:2px}
  .st{padding:9px 10px;border-radius:10px;font-size:14px;font-weight:700;color:var(--muted);border:1px solid var(--line);background:rgba(255,255,255,.03)}

  .screen{position:relative;width:100%;max-width:230px;aspect-ratio:16/10;border-radius:14px;overflow:hidden;background:#000;
    box-shadow:0 0 0 1px rgba(255,255,255,.16),0 0 0 6px #05070a,0 0 0 7px rgba(255,255,255,.08),0 20px 50px rgba(0,0,0,.6)}
  .img{position:absolute;inset:0;background:url(/feed.webp) center/cover;clip-path:inset(0 0 100% 0)}
  .beam{position:absolute;left:0;right:0;height:2px;top:0;background:#fff;box-shadow:0 0 12px 2px rgba(255,255,255,.7);opacity:0}

  /* ---- animation: runs once the block is in view (motion.ts adds .in) ---- */
  .ant{opacity:0}
  :global(.in) .ant{animation:fade .6s ease calc(var(--k) * .12s) both}
  :global(.in) .w{stroke-dasharray:4 0;animation:jitter .35s steps(2) infinite}
  :global(.in) .flow{animation:dash 1.2s linear infinite;animation-delay:calc(var(--k) * -.3s)}
  :global(.in) .halo{animation:pulse 1.6s ease-in-out .6s infinite}
  :global(.in) .out{stroke-dasharray:420;stroke-dashoffset:420;animation:draw 1s cubic-bezier(.2,.8,.2,1) .7s forwards}
  :global(.in) .out-flow{animation:dash2 .9s linear infinite,fade .3s ease 1.4s both}
  :global(.in) .link:after{animation:bits .6s linear infinite}
  :global(.in) .st{animation:step 2.4s ease-in-out infinite;animation-delay:calc(1.6s + var(--k) * .8s)}
  :global(.in) .img{animation:scan 2.6s linear 2s infinite}
  :global(.in) .beam{animation:beam 2.6s linear 2s infinite}
  @keyframes fade{from{opacity:0}to{opacity:1}}
  @keyframes jitter{50%{transform:translateY(.8px)}}
  @keyframes dash{to{stroke-dashoffset:-28}}
  @keyframes dash2{to{stroke-dashoffset:-32}}
  @keyframes draw{to{stroke-dashoffset:0}}
  @keyframes pulse{50%{transform:scale(1.25);opacity:1}}
  @keyframes bits{to{background-position:20px 0}}
  @keyframes step{0%,30%{color:#fff;border-color:rgba(237,1,1,.7);background:rgba(237,1,1,.18);box-shadow:0 0 18px rgba(237,1,1,.25)}40%,100%{color:var(--muted)}}
  @keyframes scan{0%{clip-path:inset(0 0 100% 0)}70%{clip-path:inset(0 0 0 0)}100%{clip-path:inset(0 0 0 0)}}
  @keyframes beam{0%{top:0;opacity:1}70%{top:100%;opacity:1}71%,100%{opacity:0}}

  @media (max-width:900px){
    .pipe{grid-template-columns:minmax(0,1fr);grid-template-rows:none;padding:26px 18px;gap:0}
    .node{display:flex;flex-direction:column;align-items:center}
    .head,.vis,.desc,.link{grid-row:auto}
    .head{align-self:center;margin-top:6px}
    .rf>*,.cpu>*,.disp>*{grid-column:auto}
    .chip.vis{max-width:240px;justify-self:auto}.screen.vis{max-width:260px;justify-self:auto}
    .link:before{left:-3px;right:auto;top:-4px;bottom:-4px;width:9px;height:auto;
      background:radial-gradient(circle 4.5px at 50% 4.5px,#ff3b3b 98%,transparent),radial-gradient(circle 4.5px at 50% calc(100% - 4.5px),#ff3b3b 98%,transparent)}
    .link{width:3px;height:56px;margin:8px auto}
    .link:after{background:repeating-linear-gradient(180deg,#ff3b3b 0 8px,transparent 8px 20px);background-size:3px 20px}
    :global(.in) .link:after{animation:bitsv .6s linear infinite}
    .bits{left:14px;top:50%;transform:translateY(-50%)}
    @keyframes bitsv{to{background-position:0 20px}}
  }
  @media (prefers-reduced-motion:reduce){
    .ant{opacity:1}
    :global(.in) .ant,:global(.in) .w,:global(.in) .flow,:global(.in) .halo,:global(.in) .link:after,:global(.in) .st,:global(.in) .img,:global(.in) .beam,:global(.in) .out-flow{animation:none}
    :global(.in) .out{animation:none;stroke-dashoffset:0}
    .img{clip-path:none}
  }
</style>
