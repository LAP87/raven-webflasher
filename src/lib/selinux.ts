import type { Shell } from "./adb.ts";

export const SELINUX_QUERY = "getenforce 2>&1 || cat /sys/fs/selinux/enforce 2>&1";
export const N3_SETENFORCE = "setenforce 0 2>&1";
export interface SelinuxCheck {
  mode: "Permissive" | "Enforcing" | "Disabled" | "unknown";
  code: number | null;
  out: string;
  error?: string;
  preparation?: { code: number | null; out: string; error?: string };
}

/** Read-only observation. A denied or failed query cannot establish the mode. */
export async function readSelinux(sh: (cmd: string) => Promise<Shell>): Promise<SelinuxCheck> {
  try {
    const { code, out } = await sh(SELINUX_QUERY);
    // A successful fallback may follow an error from getenforce.
    const value = out.trim().split(/\r?\n/).pop()?.trim().toLowerCase();
    const mode = code !== 0 ? "unknown"
      : value === "permissive" || value === "0" ? "Permissive"
      : value === "enforcing" || value === "1" ? "Enforcing"
      : value === "disabled" ? "Disabled" : "unknown";
    return { mode, code, out };
  } catch (e) {
    return { mode: "unknown", code: null, out: "", error: e instanceof Error ? e.message : String(e) };
  }
}

/** Use the normal administrative command; only readback establishes success. */
export async function prepareN3Selinux(sh: (cmd: string) => Promise<Shell>): Promise<SelinuxCheck> {
  const before = await readSelinux(sh);
  if (before.mode !== "Enforcing") return before;
  let preparation: NonNullable<SelinuxCheck["preparation"]>;
  try {
    preparation = await sh(N3_SETENFORCE);
  } catch (e) {
    preparation = { code: null, out: "", error: e instanceof Error ? e.message : String(e) };
  }
  return { ...await readSelinux(sh), preparation };
}

export function selinuxSummary(check?: SelinuxCheck): string {
  return check?.mode === "Enforcing" ? "SELinux reports Enforcing. Installation is blocked."
    : check?.mode === "Disabled" ? "SELinux reports Disabled, which this installer does not support. Installation is blocked."
    : "The SELinux check could not determine the mode. Installation is blocked. See diagnostics below.";
}

export function selinuxDetails(check: SelinuxCheck): string {
  return [
    `SELinux: ${check.mode}`,
    `Command: ${SELINUX_QUERY}`,
    `Exit code: ${check.code ?? "unavailable"}`,
    `Output: ${check.out || "(empty)"}`,
    ...(check.error ? [`Query error: ${check.error}`] : []),
    ...(check.preparation ? [
      "N3 SELinux before preparation: Enforcing",
      `Preparation command: ${N3_SETENFORCE}`,
      `Preparation exit code: ${check.preparation.code ?? "unavailable"}`,
      `Preparation output: ${check.preparation.out || "(empty)"}`,
      ...(check.preparation.error ? [`Preparation error: ${check.preparation.error}`] : []),
    ] : []),
  ].join("\n");
}
