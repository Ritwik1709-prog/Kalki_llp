import type {
  BoundaryHypothesisResponse,
  BoundaryTelemetry,
  CreateEngagementPayload,
  CreatedEngagementResponse,
  DecisionPayload,
  DecisionResponse,
  DetailResponse,
  EvalRunRecord,
  EvalsResponse,
  FirmMetricsResponse,
  HealthResponse,
  LoginPayload,
  LoginResponse,
  MonitorRecord,
  PartnerIdentity,
  PresetRecord,
  QueueResponse,
  RecheckPayload,
} from "../types/kalki";

export const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "");

function url(path: string): string {
  return `${API_URL}/${path.replace(/^\/+/, "")}`;
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.detail === "string" && data.detail.trim()) {
      return data.detail.trim();
    }
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      const messages = data.detail
        .map((item: { loc?: unknown[]; msg?: string }) => {
          const msg = typeof item?.msg === "string" ? item.msg : "";
          const field = Array.isArray(item?.loc)
            ? item.loc.filter((part) => part !== "body").join(".")
            : "";
          return field && msg ? `${field}: ${msg}` : msg;
        })
        .filter(Boolean);
      if (messages.length > 0) {
        return messages.join("; ");
      }
    }
  } catch {
    // Non-JSON error response; fall through to generic safe status message.
  }
  return `Backend returned HTTP ${response.status}`;
}

export interface ApiRequestInit extends RequestInit {
  token?: string | null;
}

export async function api<T>(path: string, init?: ApiRequestInit): Promise<T> {
  const { token, headers: rawHeaders, ...rest } = init ?? {};
  const headers = new Headers(rawHeaders);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (rest.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(url(path), { ...rest, headers });
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }
  return response.json() as Promise<T>;
}

export function events(path: string): EventSource {
  return new EventSource(url(path));
}

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return api<HealthResponse>("/health", { signal });
}

export function getFirmMetrics(signal?: AbortSignal): Promise<FirmMetricsResponse> {
  return api<FirmMetricsResponse>("/api/metrics/firm", { signal });
}

export function getPresets(signal?: AbortSignal): Promise<PresetRecord[]> {
  return api<PresetRecord[]>("/api/presets", { signal });
}

export function listEngagements(
  limit: number,
  offset: number,
  signal?: AbortSignal
): Promise<QueueResponse> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return api<QueueResponse>(`/api/engagements?${params.toString()}`, { signal });
}

export function createEngagement(body: CreateEngagementPayload): Promise<CreatedEngagementResponse> {
  return api<CreatedEngagementResponse>("/api/engagements", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function getEngagementDetail(id: string, signal?: AbortSignal): Promise<DetailResponse> {
  return api<DetailResponse>(`/api/engagements/${encodeURIComponent(id)}`, { signal });
}

export function loginPartner(payload: LoginPayload): Promise<LoginResponse> {
  return api<LoginResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getPartnerMe(token: string, signal?: AbortSignal): Promise<PartnerIdentity> {
  return api<PartnerIdentity>("/api/auth/me", { token, signal });
}

export function streamEngagement(id: string): EventSource {
  return events(`/api/engagements/${encodeURIComponent(id)}/stream`);
}

export function submitPartnerDecision(
  id: string,
  payload: DecisionPayload,
  token: string
): Promise<DecisionResponse> {
  return api<DecisionResponse>(`/api/engagements/${encodeURIComponent(id)}/decision`, {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function launchEngagementRecheck(
  id: string,
  payload: RecheckPayload,
  token: string
): Promise<CreatedEngagementResponse> {
  return api<CreatedEngagementResponse>(`/api/engagements/${encodeURIComponent(id)}/recheck`, {
    method: "POST",
    token,
    body: JSON.stringify(payload),
  });
}

export function getEvalRuns(limit = 10, signal?: AbortSignal): Promise<EvalsResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  return api<EvalsResponse>(`/api/evals?${params.toString()}`, { signal });
}

export function runEvalSuite(token: string): Promise<EvalRunRecord> {
  return api<EvalRunRecord>("/api/evals/run", {
    method: "POST",
    token,
  });
}

export function getBoundaryTelemetry(signal?: AbortSignal): Promise<BoundaryTelemetry> {
  return api<BoundaryTelemetry>("/api/boundary/telemetry", { signal });
}

export function generateBoundaryHypothesis(
  focusHypothesis?: string,
  signal?: AbortSignal
): Promise<BoundaryHypothesisResponse> {
  const trimmed = focusHypothesis?.trim();
  return api<BoundaryHypothesisResponse>("/api/boundary/hypothesis", {
    method: "POST",
    body: JSON.stringify(trimmed ? { focus_hypothesis: trimmed } : {}),
    signal,
  });
}

export function activateMonitors(
  id: string,
  token: string,
  frequency: "hourly" | "daily" | "weekly" = "daily"
): Promise<{ monitors: MonitorRecord[]; audit_head: string }> {
  return api<{ monitors: MonitorRecord[]; audit_head: string }>(
    `/api/engagements/${encodeURIComponent(id)}/monitors`,
    {
      method: "POST",
      token,
      body: JSON.stringify({ frequency }),
    }
  );
}

export function simulatePolicyDrift(
  id: string,
  monitorId: string,
  token: string,
  diffSummary?: string
): Promise<{
  status: string;
  engagement_id: string;
  monitor_id: string;
  engagement_status: string;
  version: number;
  auto_revoked: boolean;
  audit_head: string;
  diff_summary: string;
}> {
  return api(`/api/engagements/${encodeURIComponent(id)}/monitors/${encodeURIComponent(monitorId)}/simulate-drift`, {
    method: "POST",
    token,
    body: JSON.stringify(diffSummary ? { diff_summary: diffSummary } : {}),
  });
}

function parseFilename(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const quoted = /filename="([^"]+)"/i.exec(disposition);
  if (quoted?.[1]) return quoted[1];
  const bare = /filename=([^;\s]+)/i.exec(disposition);
  if (bare?.[1]) return bare[1];
  return fallback;
}

async function downloadProtectedFile(
  endpoint: string,
  token: string,
  fallbackFilename: string
): Promise<{ filename: string }> {
  const response = await fetch(url(endpoint), {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) {
    throw new ApiError(response.status, await parseErrorMessage(response));
  }
  const filename = parseFilename(response.headers.get("Content-Disposition"), fallbackFilename);
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
  return { filename };
}

export function downloadSignedDossierPdf(
  id: string,
  token: string
): Promise<{ filename: string }> {
  return downloadProtectedFile(
    `/api/engagements/${encodeURIComponent(id)}/dossier.pdf`,
    token,
    "kalki-dossier.pdf"
  );
}

export function downloadSignedDossierJson(
  id: string,
  token: string
): Promise<{ filename: string }> {
  return downloadProtectedFile(
    `/api/engagements/${encodeURIComponent(id)}/dossier.json`,
    token,
    "kalki-dossier-proof.json"
  );
}
