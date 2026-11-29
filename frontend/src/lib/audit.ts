import type { AuditRecord } from "../types/kalki";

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

function escapeNonAscii(text: string): string {
  return text.replace(/[\u007f-\uffff]/g, (ch) => {
    return "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0");
  });
}

/**
 * Mirrors Python's `json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)`.
 */
export function canonicalPythonJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    return escapeNonAscii(JSON.stringify(value));
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalPythonJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts = keys.map((key) => `${canonicalPythonJson(key)}:${canonicalPythonJson(record[key])}`);
    return `{${parts.join(",")}}`;
  }
  return "null";
}

async function sha256Hex(input: string): Promise<string | null> {
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    return null;
  }
  const encoded = new TextEncoder().encode(input);
  const digest = await window.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface AuditChainVerification {
  status: "empty" | "verified" | "mismatch";
  reason?: string;
}

export async function verifyAuditChain(
  logs: AuditRecord[],
  auditHead: string | null
): Promise<AuditChainVerification> {
  if (logs.length === 0) {
    return { status: "empty" };
  }

  const ordered = [...logs].sort((a, b) => {
    const timeCmp = a.created_at.localeCompare(b.created_at);
    return timeCmp !== 0 ? timeCmp : a.id.localeCompare(b.id);
  });

  let expectedPrev = "0".repeat(64);
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    if (entry.prev_hash !== expectedPrev) {
      return { status: "mismatch", reason: `Entry #${i + 1} prev_hash does not match chain.` };
    }
    if (!entry.entry_hash || entry.entry_hash.length !== 64) {
      return { status: "mismatch", reason: `Entry #${i + 1} is missing a valid SHA-256 entry_hash.` };
    }
    const payload = expectedPrev + canonicalPythonJson(entry.event);
    const computed = await sha256Hex(payload);
    if (computed !== null && computed !== entry.entry_hash) {
      return { status: "mismatch", reason: `Entry #${i + 1} digest verification failed.` };
    }
    expectedPrev = entry.entry_hash;
  }

  if (auditHead && expectedPrev !== auditHead) {
    return { status: "mismatch", reason: "Final entry_hash does not match engagement audit_head." };
  }

  return { status: "verified" };
}
