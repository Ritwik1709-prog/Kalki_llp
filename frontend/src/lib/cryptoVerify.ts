import type { AuditRecord } from "../types/kalki";

function escapeNonAscii(text: string): string {
  return text.replace(/[\u0080-\uffff]/g, (ch) => {
    return "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0");
  });
}

/**
 * Deterministic JSON serializer matching Python's `json.dumps(obj, sort_keys=True, separators=(",", ":"))`
 * with non-ASCII (> 0x7f) code units escaped as lowercase `\uXXXX`.
 */
export function canonicalJsonPythonCompat(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    return escapeNonAscii(JSON.stringify(value));
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonPythonCompat(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts = keys
      .filter((key) => record[key] !== undefined)
      .map((key) => `${canonicalJsonPythonCompat(key)}:${canonicalJsonPythonCompat(record[key])}`);
    return `{${parts.join(",")}}`;
  }
  return "null";
}

async function digestSha256Hex(input: string): Promise<string | null> {
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    return null;
  }
  const encoded = new TextEncoder().encode(input);
  const digest = await window.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface CryptoAuditVerification {
  valid: boolean;
  checkedCount: number;
  mode: "webcrypto-sha256" | "linkage-only";
  failureReason?: string;
}

export async function verifyAuditChainCrypto(
  auditLogs: AuditRecord[],
  auditHead: string | null
): Promise<CryptoAuditVerification> {
  if (auditLogs.length === 0) {
    return {
      valid: false,
      checkedCount: 0,
      mode: typeof window !== "undefined" && Boolean(window.crypto?.subtle) ? "webcrypto-sha256" : "linkage-only",
      failureReason: "No audit entries recorded.",
    };
  }

  const ordered = [...auditLogs].sort((a, b) => {
    const timeCmp = a.created_at.localeCompare(b.created_at);
    if (timeCmp !== 0) return timeCmp;
    const seqA = typeof a.event?.sequence === "number" ? a.event.sequence : Number.MAX_SAFE_INTEGER;
    const seqB = typeof b.event?.sequence === "number" ? b.event.sequence : Number.MAX_SAFE_INTEGER;
    if (seqA !== seqB) return seqA - seqB;
    return a.id.localeCompare(b.id);
  });

  const hasSubtle = typeof window !== "undefined" && Boolean(window.crypto?.subtle);
  const mode: "webcrypto-sha256" | "linkage-only" = hasSubtle ? "webcrypto-sha256" : "linkage-only";
  let expectedPrev = "0".repeat(64);

  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    if (entry.prev_hash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: i,
        mode,
        failureReason: `Entry #${i + 1} prev_hash does not match chain.`,
      };
    }
    if (!entry.entry_hash || entry.entry_hash.length !== 64) {
      return {
        valid: false,
        checkedCount: i,
        mode,
        failureReason: `Entry #${i + 1} is missing a valid SHA-256 entry_hash.`,
      };
    }
    if (hasSubtle) {
      const payload = expectedPrev + canonicalJsonPythonCompat(entry.event);
      const computed = await digestSha256Hex(payload);
      if (computed !== null && computed !== entry.entry_hash) {
        return {
          valid: false,
          checkedCount: i,
          mode,
          failureReason: `Entry #${i + 1} SHA-256 digest mismatch.`,
        };
      }
    }
    expectedPrev = entry.entry_hash;
  }

  if (auditHead && expectedPrev !== auditHead) {
    return {
      valid: false,
      checkedCount: ordered.length,
      mode,
      failureReason: "Final entry_hash does not match engagement audit_head.",
    };
  }

  return {
    valid: true,
    checkedCount: ordered.length,
    mode,
  };
}
