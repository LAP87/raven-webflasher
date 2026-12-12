<script lang="ts">
  import { go } from "../lib/route.svelte.ts";
  let { mobile }: { mobile: boolean } = $props();
</script>

<section class="box">
  <div class="icon" aria-hidden="true">
    <svg viewBox="0 0 64 64" width="64" height="64"><rect x="6" y="12" width="52" height="32" rx="4" fill="none" stroke="currentColor" stroke-width="3"/><path d="M22 52h20M32 44v8" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>
  </div>
  <h1>{mobile ? "The flasher needs a computer" : "This browser can't reach the goggles"}</h1>
  <p>{mobile
    ? "Installing RAVEN talks to the goggles over USB from the browser (WebUSB). That only works on a computer: open this page in Chrome or Edge on Windows, macOS, Linux or ChromeOS."
    : "The flasher uses WebUSB, which only Chrome and Edge have. Open this page in one of them."}</p>
  <div class="addr">{location.host}/flasher</div>
  <a class="btn" href="/" onclick={(e) => go("/", e)}>See what RAVEN does</a>
</section>

<style>
  .box{width:min(560px,calc(100% - 40px));margin:64px auto;text-align:center;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:36px 26px}
  .icon{color:var(--red);display:flex;justify-content:center}
  h1{font-size:24px;margin-top:16px}
  p{color:var(--muted);font-size:16px;line-height:1.55;margin-top:12px}
  .addr{margin:22px auto 0;font:600 15px ui-monospace,Consolas,monospace;background:var(--cell);border-radius:10px;padding:12px;color:#fff;word-break:break-all}
  .btn{display:flex;align-items:center;justify-content:center;min-height:50px;margin-top:18px;border-radius:12px;font-weight:700;text-decoration:none;color:#fff;border:1px solid var(--line);background:var(--cell)}
</style>
