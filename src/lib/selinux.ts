import type { Shell } from "./adb.ts";

export const SELINUX_QUERY = "getenforce 2>&1 || cat /sys/fs/selinux/enforce 2>&1";
export interface SelinuxCheck {
  mode: "Permissive" | "Enforcing" | "Disabled" | "unknown";
  code: number | null;
  out: string;
  error?: string;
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
  ].join("\n");
}
