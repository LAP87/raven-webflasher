// Which goggles are connected, and which RAVEN payload (if any) this flasher can install.
//
// WebUSB alone cannot tell the three models apart: in normal mode all of them enumerate as DJI
// 2ca3:0020, and in the hook/diagnostic state the Sparrow2 AP (Goggles 3 and Goggles N3) enumerates
// as 2ca3:1020. The model comes from the goggles' own properties, read over the ADB shell the
// flasher already opens:
//   ro.product.device       e3t_zv902 (G3) / e3t_zv300 (N3) / e3t_zv900 (G2)
//   ro.dji.build.version    10.00.67.17 (G3, fw 01.00.1600) / 10.00.59.41 (N3, fw 01.00.0900)
// The build string is the fallback when the product property is unreadable. USB descriptors are
// kept as evidence only: they never decide the model.
//
// The payload lookup is keyed by target id (`TARGETS`), so adding an N3 build is a data change
// (publish a build with firmware 01.00.0900 or target "n3") rather than a code change.

export type TargetId = "g3" | "n3" | "g2";
export type ModelId = TargetId | "unknown";
/** What the dropdown holds: Auto follows the detected model. */
export type Selection = "auto" | TargetId;

export interface Target {
  id: TargetId;
  label: string;
  /** ro.product.device on this model */
  product: string;
  /** stock firmware this target's payload is built for (display and build matching) */
  firmware: string[];
  /** ro.dji.build.version values seen on this model (evidence; not required to classify) */
  builds: string[];
  /** this flasher ships a payload for it today; a published build for the target also counts */
  payload: boolean;
  /** why there is no payload (only when payload is false) */
  reason?: string;
}

export const TARGETS: Record<TargetId, Target> = {
  g3: {
    id: "g3", label: "Goggles 3", product: "e3t_zv902",
    firmware: ["01.00.1600"], builds: ["10.00.67.17"], payload: true,
  },
  n3: {
    id: "n3", label: "Goggles N3", product: "e3t_zv300",
    firmware: ["01.00.0900"], builds: ["10.00.59.41"], payload: false,
    reason: "RAVEN's CP half is still being ported to the N3's radio (za530_lite), so this flasher has no N3 payload yet.",
  },
  g2: {
    id: "g2", label: "Goggles 2", product: "e3t_zv900",
    firmware: ["V01.05", "01.00.0600"], builds: [], payload: false,
    reason: "The Goggles 2 radio die is pigeon, not Sparrow2, so RAVEN has no runtime for it and this flasher has no G2 payload yet.",
  },
};

export const TARGET_IDS: TargetId[] = ["g3", "n3", "g2"];

export function isTargetId(v: string | null | undefined): v is TargetId {
  return v === "g3" || v === "n3" || v === "g2";
}

export function targetLabel(m: ModelId): string {
  return m === "unknown" ? "Unknown device" : TARGETS[m].label;
}

/** One ADB shell round trip: the two properties detection uses. */
export const IDENTITY_CMD = "getprop ro.product.device; getprop ro.dji.build.version";

export interface DeviceIdentity {
  product: string;
  build: string;
  /** WebUSB id, e.g. 2ca3:0020 (context only: all three models share it) */
  usb?: string;
  /** WebUSB product string, when the browser exposes one */
  productName?: string;
}

/** Parse the two lines of IDENTITY_CMD. Blank properties stay in place: line 1 is product, line 2 build. */
export function parseIdentity(out: string, usb?: string, productName?: string): DeviceIdentity {
  const lines = out.split(/\r?\n/).map((l) => l.trim());
  const id: DeviceIdentity = { product: lines[0] ?? "", build: lines[1] ?? "" };
  if (usb) id.usb = usb;
  if (productName) id.productName = productName;
  return id;
}

export interface Detection {
  model: ModelId;
  /** the firmware DJI shows, or "build <value>" / "unknown" */
  firmware: string;
  product: string;
  build: string;
  usb: string | null;
  productName: string | null;
  /** how the model was decided */
  how: "product" | "build" | "none";
  /** product and build disagree: the flasher refuses to install */
  conflict: string | null;
  /** the fields the decision used, for the UI and the console */
  evidence: string[];
}

function firmwareFor(model: TargetId, build: string): string {
  const t = TARGETS[model];
  if (build && t.firmware.includes(build)) return build;   // a unit that reports the firmware directly
  if (build && t.builds.includes(build)) return t.firmware[0];
  return build ? `build ${build}` : "unknown";
}

/** Classify the connected device from its own properties (never from the USB id alone). */
export function detectDevice(id: DeviceIdentity): Detection {
  const product = id.product.trim();
  const build = id.build.trim();
  const byProduct = TARGET_IDS.find((t) => TARGETS[t].product === product);
  const byBuild = TARGET_IDS.find((t) => TARGETS[t].builds.includes(build));
  const model: ModelId = byProduct ?? byBuild ?? "unknown";
  const conflict = byProduct && byBuild && byProduct !== byBuild
    ? `ro.product.device says ${TARGETS[byProduct].label}, but ro.dji.build.version says ${TARGETS[byBuild].label}.`
    : null;

  const evidence = [
    product ? `ro.product.device=${product}${byProduct ? ` → ${TARGETS[byProduct].label}` : " (not a known model)"}`
      : "ro.product.device: empty",
    build ? `ro.dji.build.version=${build}${byBuild ? ` → ${TARGETS[byBuild].label} ${TARGETS[byBuild].firmware[0]}` : " (not a known build)"}`
      : "ro.dji.build.version: empty",
    id.usb ? `USB ${id.usb}${id.productName ? ` (${id.productName})` : ""}: the USB id alone does not identify the model ` +
      "(2ca3:0020 is all three; 2ca3:1020 is the Sparrow2 AP on the G3 and N3)"
      : "USB descriptor: not read",
  ];
  if (conflict) evidence.push(`conflict: ${conflict}`);

  return {
    model,
    firmware: model === "unknown" ? (build ? `build ${build}` : "unknown") : firmwareFor(model, build),
    product, build, usb: id.usb ?? null, productName: id.productName ?? null,
    how: byProduct ? "product" : byBuild ? "build" : "none",
    conflict, evidence,
  };
}

/** The target state the UI shows: ready, refused (mismatch/unknown), or unsupported (no payload). */
export type TargetState =
  | { kind: "ready"; target: TargetId; label: string }
  | { kind: "mismatch"; target: TargetId; detected: TargetId; message: string }
  | { kind: "unknown"; message: string }
  | { kind: "unsupported"; target: TargetId; label: string; reason: string; message: string };

/** Resolve the dropdown against the detected device. Mismatches and unknowns never install.
 *  `hasBuild` lets a published build for a target count as a payload, so adding an N3 release is a
 *  data change (default: the static payload flag, which is what the tests use). */
export function resolveTarget(sel: Selection, d: Detection, hasBuild: (t: TargetId) => boolean = (t) => TARGETS[t].payload): TargetState {
  if (d.conflict) {
    return { kind: "unknown", message: `Cannot identify the goggles safely: ${d.conflict} Nothing will be installed.` };
  }
  if (d.model === "unknown") {
    return { kind: "unknown", message:
      `Could not identify the connected goggles (ro.product.device=${d.product || "empty"}, ` +
      `ro.dji.build.version=${d.build || "empty"}). RAVEN will not install a payload it cannot match to a model.` };
  }
  if (sel !== "auto" && sel !== d.model) {
    return { kind: "mismatch", target: sel, detected: d.model, message:
      `Selected ${TARGETS[sel].label}, but the connected goggles are ${TARGETS[d.model].label} ` +
      `(ro.product.device=${d.product || "empty"}, ro.dji.build.version=${d.build || "empty"}). ` +
      "Nothing will be installed for the wrong model." };
  }
  const target = sel === "auto" ? d.model : sel;
  const t = TARGETS[target];
  if (!t.payload && !hasBuild(target)) {
    const reason = t.reason ?? `This flasher has no ${t.label} payload yet.`;
    return { kind: "unsupported", target, label: t.label, reason,
      message: `No build for ${t.label} yet. ${reason} Install stays off until one is published.` };
  }
  return { kind: "ready", target, label: t.label };
}

/** The payload entry for a target id. `hasBuild` counts a published build as a payload. */
export function payloadFor(target: TargetId, hasBuild = TARGETS[target].payload): { ok: true } | { ok: false; reason: string } {
  const t = TARGETS[target];
  return t.payload || hasBuild ? { ok: true } : { ok: false, reason: t.reason ?? `No build for ${t.label} yet.` };
}

export interface BuildLike {
  target?: string;
  firmware?: string[];
}

/** The target a build belongs to. New releases carry `target`; older G3 releases only list firmware
 *  01.00.1600 (or no firmware list) and stay on G3, so the G3 list is unchanged. */
export function buildTarget(b: BuildLike): TargetId {
  if (isTargetId(b.target)) return b.target;
  const fw = b.firmware ?? [];
  if (fw.includes(TARGETS.n3.firmware[0])) return "n3";
  if (fw.some((f) => TARGETS.g2.firmware.includes(f))) return "g2";
  return "g3";
}

/** The builds that belong to one target. Adding an N3 release is data: target "n3" or fw 01.00.0900. */
export function buildsForTarget<T extends BuildLike>(builds: T[], target: TargetId): T[] {
  return builds.filter((b) => buildTarget(b) === target);
}
