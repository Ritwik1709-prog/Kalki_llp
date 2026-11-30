import type { AuditRecord } from "../types/kalki";
import { verifyAuditChainCrypto } from "./cryptoVerify";

export { canonicalJsonPythonCompat as canonicalPythonJson } from "./cryptoVerify";

export function safeExternalHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

export interface AuditChainVerification {
  status: "empty" | "verified" | "mismatch";
  checkedCount?: number;
  mode?: "webcrypto-sha256" | "linkage-only";
  reason?: string;
}

export async function verifyAuditChain(
  logs: AuditRecord[],
  auditHead: string | null
): Promise<AuditChainVerification> {
  if (logs.length === 0) {
    return { status: "empty", checkedCount: 0 };
  }
  const result = await verifyAuditChainCrypto(logs, auditHead);
  if (!result.valid) {
    return {
      status: "mismatch",
      checkedCount: result.checkedCount,
      mode: result.mode,
      reason: result.failureReason,
    };
  }
  return {
    status: "verified",
    checkedCount: result.checkedCount,
    mode: result.mode,
  };
}
