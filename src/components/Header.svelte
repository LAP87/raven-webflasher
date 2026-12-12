<script lang="ts">
  import { go } from "../lib/route.svelte.ts";
  let { flasher }: { flasher: boolean } = $props();
</script>

<header class="top">
  <a class="brand" href="/" onclick={(e) => go("/", e)}><img src="/raven-dark.png" alt="RAVEN — Analog G3" /></a>
  {#if flasher}<span class="tag">Flasher</span>{/if}
  <nav>
    {#if !flasher}
      <a class="hide-s" href="/#features" onclick={(e) => go("/#features", e)}>Features</a>
      <a class="hide-s" href="/#how" onclick={(e) => go("/#how", e)}>How it works</a>
      <a class="hide-s" href="/#faq" onclick={(e) => go("/#faq", e)}>FAQ</a>
      <a class="cta" href="/flasher" onclick={(e) => go("/flasher", e)}>Open the flasher</a>
    {:else}
      <a href="/" onclick={(e) => go("/", e)}>About RAVEN</a>
    {/if}
  </nav>
</header>

<style>
  .top{position:sticky;top:0;z-index:10;height:64px;display:flex;align-items:center;gap:12px;padding:0 max(20px,env(safe-area-inset-left));
    background:rgba(7,9,12,.82);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
  .top:after{content:"";position:absolute;left:0;bottom:-1px;width:180px;height:2px;background:linear-gradient(90deg,var(--red),transparent)}
  .brand{display:flex}.brand img{height:28px}
  .tag{color:var(--faint);font-size:12px;letter-spacing:.14em;text-transform:uppercase}
  nav{margin-left:auto;display:flex;align-items:center;gap:22px;font-size:14px}
  nav a{color:var(--muted);text-decoration:none;font-weight:600}
  nav a:hover{color:#fff}
  .cta{background:var(--red);color:#fff !important;padding:9px 16px;border-radius:10px}
  .cta:hover{filter:brightness(1.1)}
  @media (max-width:720px){.hide-s{display:none}.top{height:58px}.brand img{height:24px}nav{gap:12px}.cta{padding:8px 12px;font-size:13px}}
</style>
