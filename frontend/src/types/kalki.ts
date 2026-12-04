export type Framework = "DPDP" | "GDPR" | "SOC2";

export type EngagementStatus =
  | "DRAFT"
  | "INVESTIGATING"
  | "PENDING_PARTNER_REVIEW"
  | "APPROVED"
  | "REJECTED"
  | "RECHECK"
  | "COMPLETED"
  | "INTAKE"
  | "DISCOVERY"
  | "EVIDENCE_COLLECTION"
  | "CROSS_EXAMINATION"
  | "REDLINE_DRAFTING"
  | "AWAITING_PARTNER_REVIEW"
  | "DELIVERED"
  | "FAILED_GRACEFULLY";

export type FindingStatus = "VERIFIED" | "CONTRADICTED" | "UNVERIFIED";
export type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type GateStatus = "PENDING" | "APPROVED" | "REJECTED" | "RECHECK";
export type OlostepMode = "replay" | "record" | "live";

export interface HealthResponse {
  status: "ok";
  db: "connected";
  olostep_mode: OlostepMode;
  budget_total: 5000;
  budget_remaining: number;
  budget_source: "local_ledger_not_provider_balance";
}

export interface FirmMetricsResponse {
  engagements: number;
  pending_partner_review: number;
  findings: number;
  credits_reserved: number;
  budget_total: 5000;
  budget_remaining: number;
  budget_source: "local_ledger_not_provider_balance";
}

export interface ClaimInput {
  control_id: string;
  text: string;
  source_url: string;
}

export interface PresetRecord {
  id: string;
  vendor_name: string;
  target_url: string;
  framework: Framework;
  description: string;
  questionnaire: ClaimInput[];
  expected_risk: Severity;
  expected_status: EngagementStatus;
  geo_cloaking_check?: boolean;
  synthetic: true;
  requires_final_partner_approval: true;
}

export interface EngagementSummary {
  id: string;
  code: string | null;
  vendor_name: string | null;
  framework: Framework | null;
  status: EngagementStatus;
  risk_score: number | null;
  credits_used: number;
  duration_ms: number | null;
  created_at: string;
}

export interface EngagementRecord extends EngagementSummary {
  version: number;
  data: Record<string, unknown> | null;
  target_url: string | null;
  questionnaire_json: ClaimInput[] | null;
  event_seq: number;
  audit_head: string | null;
  updated_at: string;
}

export interface StepRecord {
  id: string;
  engagement_id: string;
  sequence: number;
  stage: string;
  event_type: string;
  message: string;
  payload_json: Record<string, unknown> | null;
  credits_delta: number;
  latency_ms: number | null;
  created_at: string;
}

export interface EvidenceRecord {
  id: string;
  engagement_id: string;
  source_url: string;
  page_type: string;
  jurisdiction?: string | null;
  screenshot_url?: string | null;
  markdown_content: string;
  content_sha256: string;
  injection_detected: boolean;
  cache_hit: boolean;
  cache_key_sha256: string;
  retrieved_at: string;
  provenance: string;
  created_at: string;
}

export type MonitorStatus = "ACTIVE" | "DRIFT_DETECTED" | "PAUSED";

export interface MonitorRecord {
  id: string;
  engagement_id: string;
  source_url: string;
  jurisdiction: string;
  provider_monitor_id: string;
  status: MonitorStatus;
  baseline_evidence_id: string | null;
  baseline_content_sha256: string;
  latest_content_sha256: string | null;
  drift_summary: string | null;
  provenance: string;
  last_checked_at: string | null;
  triggered_at: string | null;
  created_at: string;
}

export interface RegulatoryIntel {
  answer: Record<string, unknown> | string | unknown[] | null;
  sources: string[];
  retrieved_at?: string;
  cache_key_sha256?: string;
  provenance?: string;
}

export interface FindingRecord {
  id: string;
  engagement_id: string;
  severity: Severity;
  citations: Record<string, unknown>[];
  data: Record<string, unknown> | null;
  control_id: string | null;
  claim_text: string | null;
  status: FindingStatus | null;
  verbatim_quote: string | null;
  source_url: string | null;
  confidence: number | null;
  redline_original: string | null;
  redline_proposed: string | null;
  partner_status: GateStatus | null;
}

export interface GateRecord {
  id: string;
  engagement_id: string;
  status: GateStatus;
  reviewer: string | null;
  reviewed_version: number | null;
  reviewed_at: string | null;
  rationale: string | null;
  partner_notes: string | null;
  decided_by: string | null;
  decided_at: string | null;
  evidence_version: string | null;
}

export interface AuditRecord {
  id: string;
  engagement_id: string | null;
  created_at: string;
  event: Record<string, unknown>;
  issuer: string;
  actor: string | null;
  action: string | null;
  payload_json: Record<string, unknown> | null;
  prev_hash: string | null;
  entry_hash: string | null;
}

export interface CreatedEngagementResponse {
  id: string;
  code: string;
  status: EngagementStatus;
  stream_url: string;
}

export interface QueueResponse {
  items: EngagementSummary[];
  total: number;
  limit: number;
  offset: number;
  summary: Record<string, number>;
}

export interface DetailResponse {
  engagement: EngagementRecord;
  steps: StepRecord[];
  evidence: EvidenceRecord[];
  findings: FindingRecord[];
  approval_gates: GateRecord[];
  approval_gate: GateRecord | null;
  audit_logs: AuditRecord[];
  monitors?: MonitorRecord[];
  current_evidence_version: string;
}

export type CreateEngagementPayload =
  | {
      preset_id: string;
      mode_override?: OlostepMode;
    }
  | {
      vendor_name: string;
      target_url: string;
      framework: Framework;
      questionnaire: ClaimInput[];
      geo_cloaking_check?: boolean;
      mode_override?: OlostepMode;
    };

export interface PartnerIdentity {
  name: string;
  email: string;
  role: "managing_partner";
}

export interface LoginPayload {
  partner_name: string;
  partner_email: string;
  passcode: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  expires_in: number;
  partner: PartnerIdentity;
}

export interface DecisionPayload {
  decision: "APPROVED" | "REJECTED" | "RECHECK";
  rationale: string;
  reviewed_version: number;
  evidence_version: string;
  partner_notes?: string | null;
}

export interface DecisionResponse {
  engagement_id: string;
  status: EngagementStatus;
  version: number;
  signed: boolean;
  release_authorized: boolean;
  signature_sha256: string | null;
  gate: GateRecord;
  audit_head: string;
}

export interface RecheckPayload {
  recheck_reason: string;
  questionnaire?: ClaimInput[] | null;
}

export interface EvalAssertion {
  name: string;
  passed: boolean;
  detail: string;
}

export interface EvalCaseResult {
  case_id: string;
  vendor_name: string;
  framework: Framework;
  expected_status: string;
  actual_status: string;
  passed: boolean;
  citations_total: number;
  citations_verified: number;
  contradictions_expected: number;
  contradictions_detected: number;
  injection_expected: boolean;
  injection_quarantined: boolean;
  audit_chain_valid: boolean;
  credits_used: number;
  duration_ms: number;
  assertions: EvalAssertion[];
}

export interface EvalRunRecord {
  id: string;
  triggered_by: string;
  llm_mode: string;
  cases_total: number;
  cases_passed: number;
  citation_fidelity_pct: number;
  contradiction_recall_pct: number;
  injection_immunity_pct: number;
  budget_gate_compliance_pct: number;
  duration_ms: number;
  results_json: EvalCaseResult[];
  created_at: string;
}

export interface EvalsResponse {
  latest: EvalRunRecord | null;
  history: EvalRunRecord[];
}

export type BoundaryLayerCode =
  | "UNTRUSTED_INGESTION"
  | "VERBATIM_CITATION"
  | "PARTNER_GATE"
  | "CREDIT_LEDGER";

export interface BoundarySignal {
  engagement_id: string;
  vendor_name: string;
  framework: Framework | null;
  kind: "INJECTION_QUARANTINED" | "GEO_CLOAKING" | "DRIFT_DETECTED" | "CONTRADICTION";
  control_id: string | null;
  severity: Severity;
  source_url: string | null;
  summary: string;
  recorded_at: string;
}

export interface BoundaryTelemetry {
  total_engagements: number;
  pending_partner_review: number;
  approved_signed: number;
  evidence_items_total: number;
  injections_quarantined: number;
  contradictions_flagged: number;
  geo_cloaking_alerts: number;
  monitors_active: number;
  drift_alerts: number;
  credits_reserved: number;
  budget_total: 5000;
  budget_remaining: number;
  olostep_mode: OlostepMode;
  llm_configured: boolean;
  llm_model: string;
  latest_eval_pass_rate_pct: number | null;
  latest_eval_injection_immunity_pct: number | null;
  recent_signals: BoundarySignal[];
  captured_at: string;
}

export interface BoundaryLayerNarrative {
  layer: BoundaryLayerCode;
  status_label: string;
  description: string;
}

export interface BoundaryHypothesisItem {
  title: string;
  boundary_layer: BoundaryLayerCode | "DRIFT_SENTINEL";
  risk_level: Severity;
  hypothesis: string;
  recommended_probe: string;
}

export interface TrustBoundarySynthesis {
  executive_description: string;
  posture_verdict: "NOMINAL" | "ELEVATED_SCRUTINY" | "CONTAINMENT_ACTIVE";
  layer_narratives: BoundaryLayerNarrative[];
  hypotheses: BoundaryHypothesisItem[];
}

export interface BoundaryHypothesisResponse {
  telemetry: BoundaryTelemetry;
  synthesis: TrustBoundarySynthesis;
  llm_mode: "live" | "mock" | "fallback";
  model: string;
  fallback_reason: string | null;
  generated_at: string;
}
