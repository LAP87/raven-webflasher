// Turn on the goggles' ADB over their USB service lane (DUML), from the browser.
// After the enable command the goggles re-enumerate with an ADB interface.
import { enablePlan, parseAll } from "./duml.ts";

export const DJI_VID = 0x2ca3;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The service lane: a vendor interface with bulk OUT 0x04 and bulk IN 0x85. */
function findLane(d: USBDevice): { iface: number; out: number; in: number } | null {
  for (const i of d.configuration?.interfaces ?? []) {
    const eps = i.alternate.endpoints;
    const o = eps.find((e) => e.direction === "out" && e.type === "bulk" && e.endpointNumber === 4);
    const n = eps.find((e) => e.direction === "in" && e.type === "bulk" && e.endpointNumber === 5);
    if (o && n) return { iface: i.interfaceNumber, out: 4, in: 5 };
  }
  return null;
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
  const gone = new Promise<void>((res) => {
    const h = (ev: USBConnectionEvent) => { if (ev.device === d) { navigator.usb.removeEventListener("disconnect", h); res(); } };
    navigator.usb.addEventListener("disconnect", h);
  });
  const plan = enablePlan();
  log("talking to the goggles…");
  try {
    for (const f of plan.handshake) {
      await d.transferOut(lane.out, f as BufferSource);
      await drain(d, lane.in, 80, log);
    }
    log("sending the ADB enable…");
    await d.transferOut(lane.out, plan.enable as BufferSource);
    await drain(d, lane.in, 250, () => {});
  } catch { /* the goggles may drop off the bus mid-transfer: that is the enable taking effect */ }
  const ok = await Promise.race([gone.then(() => true), sleep(8000).then(() => false)]);
  if (!ok) { await d.close().catch(() => {}); throw new Error("The goggles did not restart their USB. Restart the goggles and try again."); }
  log("goggles restarting their USB with ADB…");
  return "enabled";
}
