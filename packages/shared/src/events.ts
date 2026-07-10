import { z } from 'zod';

export const APO_EVENT_TYPES = [
  'run.start',
  'run.end',
  'step.start',
  'step.end',
  'tool.call',
  'memory.read',
  'decision.made',
  'error.raised',
  'cost.updated',
  'message',
  'subagent.spawned',
  'subagent.completed'
] as const;

export const APO_EVENT_STATUS = ['pending', 'running', 'completed', 'failed', 'cancelled', 'warning'] as const;

export const apoEventTypeSchema = z.enum(APO_EVENT_TYPES);
export const apoEventStatusSchema = z.enum(APO_EVENT_STATUS);

export type ApoEventType = (typeof APO_EVENT_TYPES)[number];
export type ApoEventStatus = (typeof APO_EVENT_STATUS)[number];

const recordSchema = z.record(z.string(), z.unknown());

export const runSchema = z.object({
  id: z.string().min(1),
  trace_id: z.string().optional(),
  parent_run_id: z.string().optional(),
  root_run_id: z.string().optional(),
  agent_id: z.string().min(1),
  agent_name: z.string().optional(),
  source: z.string().default('sdk-js'),
  status: apoEventStatusSchema.default('pending'),
  started_at: z.string().datetime().optional(),
  ended_at: z.string().datetime().optional(),
  metadata: recordSchema.default({})
});

export type ApoRun = z.infer<typeof runSchema>;

export const tokenUsageSchema = z.object({
  input_tokens: z.number().int().nonnegative().optional(),
  output_tokens: z.number().int().nonnegative().optional(),
  total_tokens: z.number().int().nonnegative().optional(),
  cost_usd: z.number().nonnegative().optional(),
  model: z.string().optional(),
  provider: z.string().optional()
});

export const toolCallPayloadSchema = z.object({
  tool_name: z.string(),
  arguments: recordSchema.optional(),
  result_preview: z.string().optional(),
  latency_ms: z.number().nonnegative().optional(),
  useful: z.boolean().optional(),
  token_usage: tokenUsageSchema.optional()
});

export const memoryReadPayloadSchema = z.object({
  memory_key: z.string(),
  memory_scope: z.string().optional(),
  excerpt: z.string().optional(),
  relevance_score: z.number().min(0).max(1).optional(),
  influence: z.enum(['positive', 'negative', 'neutral']).optional(),
  staleness: z.enum(['fresh', 'unknown', 'stale']).optional()
});

export const decisionPayloadSchema = z.object({
  reasoning_summary: z.string().min(1),
  selected_option: z.string(),
  rejected_options: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).optional(),
  based_on_event_ids: z.array(z.string()).default([]),
  policy_hint: z.string().optional()
});

export const errorPayloadSchema = z.object({
  message: z.string(),
  code: z.string().optional(),
  retryable: z.boolean().optional(),
  category: z.enum(['tool', 'llm', 'memory', 'network', 'policy', 'runtime', 'unknown']).optional(),
  root_cause_hint: z.string().optional()
});

export const costPayloadSchema = tokenUsageSchema.extend({
  unit: z.string().default('usd')
});

export const apoEventSchema = z.object({
  id: z.string().min(1).optional(),
  run_id: z.string().min(1),
  parent_event_id: z.string().min(1).optional(),
  root_event_id: z.string().min(1).optional(),
  timestamp: z.string().datetime(),
  agent_id: z.string().min(1),
  event_type: apoEventTypeSchema,
  name: z.string().optional(),
  status: apoEventStatusSchema,
  step_index: z.number().int().nonnegative().optional(),
  reasoning_summary: z.string().optional(),
  payload: recordSchema,
  metadata: recordSchema.default({})
});

export type ApoEvent = z.infer<typeof apoEventSchema>;

export const ingestBatchSchema = z.object({
  run: runSchema.optional(),
  events: z.array(apoEventSchema).min(1)
});

export type ApoIngestBatch = z.infer<typeof ingestBatchSchema>;

export const evidenceLinkSchema = z.object({
  event_id: z.string(),
  role: z.enum(['source', 'influence', 'decision', 'action', 'failure', 'recovery']),
  causal_weight: z.number().min(0).max(1),
  explanation: z.string()
});

export const memoryToxicologyFindingSchema = z.object({
  memory_event_id: z.string(),
  toxicity_type: z.enum(['stale', 'contradictory', 'irrelevant', 'unused', 'overweighted']),
  toxicity_score: z.number().int().min(0).max(100),
  contaminated_decision_event_id: z.string().optional(),
  explanation: z.string()
});

export const preventiveRuleSchema = z.object({
  rule_id: z.string(),
  title: z.string(),
  rule: z.string(),
  trigger: z.string(),
  required_action: z.string(),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  export_format: z.enum(['json', 'yaml', 'text'])
});

export const riskSignalSchema = z.object({
  signal_id: z.string(),
  label: z.string(),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  evidence_event_ids: z.array(z.string()),
  explanation: z.string()
});

export const diagnosisReportSchema = z.object({
  run_id: z.string(),
  case_id: z.string(),
  status: z.enum(['ready', 'partial', 'failed']),
  verdict: z.enum(['success', 'failure', 'partial', 'unknown']),
  summary: z.string(),
  executive_summary: z.string(),
  what_happened: z.string(),
  why_it_happened: z.string(),
  deviation_point: z.string().nullable(),
  failure_cause: z.string().nullable(),
  prevention_rule: z.string().nullable(),
  useless_tools: z.array(z.object({ tool_name: z.string(), reason: z.string() })),
  misleading_memories: z.array(z.object({ memory_key: z.string(), reason: z.string() })),
  recommendations: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  generated_by: z.string(),
  root_cause: z.string(),
  first_anomaly_event_id: z.string().optional(),
  fatal_decision_event_id: z.string().optional(),
  contributing_factors: z.array(z.string()),
  evidence_chain: z.array(evidenceLinkSchema),
  memory_toxicology: z.array(memoryToxicologyFindingSchema),
  preventive_rules: z.array(preventiveRuleSchema),
  risk_signals: z.array(riskSignalSchema),
  trust_score: z.number().int().min(0).max(100),
  risk_score: z.number().int().min(0).max(100),
  risk_explanation: z.array(z.string()).default([]),
  wasted_steps: z.array(z.object({ event_id: z.string(), event_type: z.string(), reason: z.string() })).default([]),
  recommended_rules: z.array(z.string()).default([]),
  metadata: recordSchema.default({})
});

export type EvidenceLink = z.infer<typeof evidenceLinkSchema>;
export type MemoryToxicologyFinding = z.infer<typeof memoryToxicologyFindingSchema>;
export type PreventiveRule = z.infer<typeof preventiveRuleSchema>;
export type RiskSignal = z.infer<typeof riskSignalSchema>;

export type ApoDiagnosisReport = z.infer<typeof diagnosisReportSchema>;
