<script lang="ts">
  import { models } from "../lib/models.ts";
</script>

<section class="alpha" aria-label="N3 early alpha">
  <h3>Goggles N3 <span>{models.N3.stage}</span></h3>
  <p><strong>RAM trial is working on firmware {models.N3.firmware}.</strong> Connect your N3 over USB-C and click <em>Start analog (RAM)</em> in the flasher — it turns on ADB over USB, hides the stock UI, and starts RAVEN directly on the screen.</p>
  <p>N3 runs in RAM only (no boot hook / start-at-power-on yet). Powering off or restarting the goggles ends the session and returns them to stock.</p>
  <p>Testing an N3? Tell us your firmware, whether you used PAL or NTSC, and what you saw. A short video helps.</p>
  <a href="https://github.com/raven-analog/raven/issues/new?title=N3%20video%20feedback" target="_blank" rel="noreferrer">Help us improve N3 ↗</a>
</section>

<style>
  .alpha{border:1px solid #ffb02042;border-radius:16px;background:#ffb02008;padding:clamp(18px,3vw,26px)}
  h3{display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:20px}
  span{font-size:13px;font-weight:700;color:var(--warn);padding:4px 10px;border-radius:99px;background:#ffb02018}
  p{color:var(--muted);max-width:70ch;line-height:1.55;margin-top:10px;font-size:15px}
  p strong{color:var(--text)}
  a{display:inline-block;margin-top:16px;font-weight:700;color:var(--text);text-decoration:underline;text-underline-offset:4px}
</style>
