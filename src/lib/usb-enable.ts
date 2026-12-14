// Turn on the goggles' ADB over their USB service lane (DUML), from the browser.
// After the enable command the goggles re-enumerate with an ADB interface.
//
// The enable command id is not statically isolable: it moves between builds and between boots
// (one Goggles 3 answered 0x64 on 01.00.1600, another answered 0x65 on 32055). A single hardcoded
// id therefore works on exactly one build, which is why the Goggles N3 (01.00.0900) never turned
// ADB on. The enabler sweeps the ids toolya sweeps and treats a USB disconnect as the success
// signal, so it no longer depends on the model or the build.
import { enableCandidates, enablePlan, parseAll } from "./duml.ts";

export const DJI_VID = 0x2ca3;

/** The goggles' DUML service lane: vendor-specific ff/43/01, bulk OUT 0x04 / IN 0x85. */
const SERVICE_CLASS = 0xff, SERVICE_SUBCLASS = 0x43, SERVICE_PROTOCOL = 0x01;
const EP_OUT = 4, EP_IN = 5;
/** How long to wait, after each candidate, for the goggles to drop off the bus. */
const DROP_WINDOW_MS = 300;
/** Budget for the whole sweep, then a short grace period for a late re-enumeration. */
const SWEEP_BUDGET_MS = 8000;
const SETTLE_MS = 2000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function findLane(d: USBDevice): { iface: number; out: number; in: number } | null {
  const hasPair = (i: USBInterface) => {
    const eps = i.alternate.endpoints;
    return eps.some((e) => e.direction === "out" && e.type === "bulk" && e.endpointNumber === EP_OUT)
      && eps.some((e) => e.direction === "in" && e.type === "bulk" && e.endpointNumber === EP_IN);
  };
  const ifaces = d.configuration?.interfaces ?? [];
  // Prefer the declared service interface so a composite device cannot send us to a different
  // pair of endpoints; fall back to the endpoint pair itself on older/odd descriptors.
  const service = ifaces.find((i) => i.alternates.some((a) =>
    a.interfaceClass === SERVICE_CLASS && a.interfaceSubclass === SERVICE_SUBCLASS &&
    a.interfaceProtocol === SERVICE_PROTOCOL) && hasPair(i));
  const lane = service ?? ifaces.find(hasPair);
  return lane ? { iface: lane.interfaceNumber, out: EP_OUT, in: EP_IN } : null;
}

export const hasAdbInterface = (d: USBDevice) =>
  (d.configuration?.interfaces ?? []).some((i) => i.alternates.some((a) => a.interfaceClass === 0xff && a.interfaceSubclass === 0x42 && a.interfaceProtocol === 1));

async function drain(d: USBDevice, ep: number, ms: number, log: (s: string) => void) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await Promise.race([d.transferIn(ep, 4096), sleep(Math.max(1, end - Date.now())).then(() => null)]);
    if (!r || r.status !== "ok" || !r.data) break;
    for (const f of parseAll(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength)))
      if (f.cmdset === 0 && f.cmd === 1 && f.payload.length > 4) log(`goggles answered (module ${f.sender.toString(16)})`);
  }
}

/** Listens for this device leaving the bus; `wait(ms)` resolves early when it does. */
function watchDisconnect(d: USBDevice) {
  const state = { gone: false };
  const waiters: (() => void)[] = [];
  const handler = (ev: USBConnectionEvent) => {
    if (ev.device !== d) return;
    state.gone = true;
    navigator.usb.removeEventListener("disconnect", handler);
    for (const w of waiters.splice(0)) w();
  };
  navigator.usb.addEventListener("disconnect", handler);
  return {
    state,
    stop: () => navigator.usb.removeEventListener("disconnect", handler),
    wait: (ms: number) => Promise.race([new Promise<void>((r) => waiters.push(r)), sleep(ms)]),
  };
}

/** Returns "already" when ADB is on, "enabled" when the goggles went away to come back with ADB. */
export async function enableAdb(log: (s: string) => void): Promise<"already" | "enabled"> {
  log("ADB is off: turning it on…");
  if (!navigator.usb) throw new Error("WebUSB is not available in this browser (use Chrome or Edge)");
  const d = await navigator.usb.requestDevice({ filters: [{ vendorId: DJI_VID }] });
  await d.open();
  if (!d.configuration) await d.selectConfiguration(1);
  if (hasAdbInterface(d)) { await d.close().catch(() => {}); log("ADB is already on"); return "already"; }
  const lane = findLane(d);
  if (!lane) { await d.close().catch(() => {}); throw new Error("The goggles' service interface was not found: power them on fully, then try again."); }
  try { await d.claimInterface(lane.iface); } catch (e) {
    await d.close().catch(() => {});
    const win = /Windows/i.test(navigator.userAgent);
    throw new Error(`ADB is off and the flasher could not turn it on: the goggles' service interface did not open (${e instanceof Error ? e.message : e}). ` + (win
      ? `Zadig is not set correctly: on Windows this interface must use the WinUSB driver (DJI Assistant or earlier Zadig use leave libusb-win32 on it). In Zadig choose Options → List All Devices, pick "BULK Interface (Interface 4)" (USB ID 2CA3 0020 04), select WinUSB and click Replace Driver. Then unplug the goggles, plug them in and connect again.`
      : `Close DJI Assistant and other programs using the goggles, then try again.`));
  }

  const bus = watchDisconnect(d);
  const started = Date.now();
  try {
    log("talking to the goggles…");
    // Best-effort: a build that ignores a setup frame still accepts the enable.
    for (const f of enablePlan().handshake) {
      if (bus.state.gone) break;
      try { await d.transferOut(lane.out, f as BufferSource); } catch { break; }
      await drain(d, lane.in, 80, log);
    }

    // Sweep the candidate ids; the first one that makes the goggles drop off the bus wins.
    for (const { cmd, frame } of enableCandidates()) {
      if (bus.state.gone || Date.now() - started > SWEEP_BUDGET_MS) break;
      log(`sending the ADB enable (cmd 0x${cmd.toString(16)})…`);
      try { await d.transferOut(lane.out, frame as BufferSource); }
      catch { break; }                      // dropped mid-transfer: that is the enable taking effect
      await Promise.race([bus.wait(DROP_WINDOW_MS), drain(d, lane.in, DROP_WINDOW_MS, () => {})]);
    }
    if (!bus.state.gone) await bus.wait(SETTLE_MS);
  } finally {
    bus.stop();
  }

  if (!bus.state.gone) {
    await d.close().catch(() => {});
    throw new Error("The goggles did not restart their USB on any known ADB command id. Restart the goggles and try again; if it keeps failing, note the model and firmware shown on the page.");
  }
  log("goggles restarting their USB with ADB…");
  return "enabled";
}
