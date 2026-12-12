<script lang="ts">
  // A walk through the RAVEN menu that plays by itself while it is in view. The frames are rendered on a PC
  // with RAVEN's own UI code (raven-analog/raven, docs/readme/ui_render.c) over a photo: the real screens.
  import frames from "../lib/demo-frames.json";

  type Frame = { src: string; ms: number };
  const F = frames as Frame[];

  let i = $state(0);
  let root: HTMLElement;

  $effect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loaded = false;
    const next = () => { i = (i + 1) % F.length; timer = setTimeout(next, F[i].ms); };
    const io = new IntersectionObserver(([e]) => {
      clearTimeout(timer);
      if (!e.isIntersecting) return;
      if (!loaded) { loaded = true; for (const f of F) { const im = new Image(); im.src = f.src; } }
      timer = setTimeout(next, F[i].ms);
    }, { threshold: 0.3 });
    io.observe(root);
    return () => { io.disconnect(); clearTimeout(timer); };
  });
</script>

<div class="stage" bind:this={root}>
  <div class="goggle">
    {#each F as f, k (k)}
      {#if k === i || k === (i + F.length - 1) % F.length}
        <img src={f.src} alt={k === 0 ? "The RAVEN menu in the goggles, step by step" : ""} class:on={k === i} width="960" height="540" />
      {/if}
    {/each}
    <div class="glare"></div>
  </div>
</div>

<style>
  .stage{perspective:1600px;max-width:980px;margin:0 auto}
  .goggle{position:relative;aspect-ratio:16/9;border-radius:22px;overflow:hidden;background:#000;
    box-shadow:0 40px 90px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.18),0 0 0 9px #05070a,0 0 0 10px rgba(255,255,255,.1)}
  .goggle img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .16s linear}
  .goggle img.on{opacity:1;z-index:1}
  .glare{position:absolute;inset:0;z-index:2;pointer-events:none;background:linear-gradient(115deg,rgba(255,255,255,.12),rgba(255,255,255,0) 38%)}
  @media (prefers-reduced-motion:reduce){.goggle img{transition:none}}
</style>
