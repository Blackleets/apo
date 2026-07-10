type EventItem = {
  id: string;
  run_id: string;
  parent_event_id?: string;
  timestamp: string;
  agent_id: string;
  event_type: string;
  name?: string;
  status: string;
  step_index?: number;
  reasoning_summary?: string;
  payload: Record<string, unknown>;
  metadata: Record<string, unknown>;
};

type DiagnosisReport = {
  case_id?: string;
  verdict?: 'success' | 'failure' | 'partial' | 'unknown';
  summary: string;
  executive_summary?: string;
  what_happened?: string;
  why_it_happened?: string;
  deviation_point?: string | null;
  failure_cause?: string | null;
  prevention_rule?: string | null;
  root_cause?: string;
  first_anomaly_event_id?: string;
  fatal_decision_event_id?: string;
  contributing_factors?: string[];
  evidence_chain?: Array<{
    event_id: string;
    role: string;
    causal_weight: number;
    explanation: string;
  }>;
  memory_toxicology?: Array<{
    memory_event_id: string;
    toxicity_type: string;
    toxicity_score: number;
    contaminated_decision_event_id?: string;
    explanation: string;
  }>;
  preventive_rules?: Array<{
    rule_id: string;
    title: string;
    rule: string;
    trigger: string;
    required_action: string;
    severity: string;
    export_format?: string;
  }>;
  risk_signals?: Array<{
    signal_id: string;
    label: string;
    severity: string;
    evidence_event_ids: string[];
    explanation: string;
  }>;
  useless_tools?: Array<{ tool_name: string; reason: string }>;
  misleading_memories?: Array<{ memory_key: string; reason: string }>;
  recommendations?: string[];
  generated_by: string;
  confidence: number;
};

type RunRecord = {
  id: string;
  agent_id: string;
  agent_name?: string;
  status: string;
  source: string;
  started_at: string;
  ended_at?: string;
  metadata: Record<string, unknown>;
};

export type RunBundle = {
  run: RunRecord;
  events: EventItem[];
  diagnosis: DiagnosisReport | null;
};

export function buildMarkdownReport(bundle: RunBundle): string {
  const { run, events, diagnosis } = bundle;
  const lines: string[] = [];
  lines.push(`# APO Forensics Report — ${run.id}`);
  lines.push('');
  lines.push(`- **Status:** ${run.status}`);
  lines.push(`- **Source:** ${run.source}`);
  lines.push(`- **Agent:** ${run.agent_name ?? run.agent_id}`);
  lines.push(`- **Started:** ${run.started_at}`);
  if (run.ended_at) lines.push(`- **Ended:** ${run.ended_at}`);
  lines.push('');

  if (diagnosis) {
    lines.push('## Executive Summary');
    lines.push('');
    lines.push(diagnosis.executive_summary ?? diagnosis.summary ?? '_No summary available._');
    lines.push('');
    if (diagnosis.root_cause) {
      lines.push('## Root Cause');
      lines.push('');
      lines.push(diagnosis.root_cause);
      lines.push('');
    }
    if (diagnosis.contributing_factors?.length) {
      lines.push('## Contributing Factors');
      lines.push('');
      for (const factor of diagnosis.contributing_factors) lines.push(`- ${factor}`);
      lines.push('');
    }
    if (diagnosis.evidence_chain?.length) {
      lines.push('## Evidence Chain');
      lines.push('');
      diagnosis.evidence_chain.forEach((link, index) => {
        lines.push(`${index + 1}. **${link.role}** · \`${link.event_id}\` _(weight ${Math.round(link.causal_weight * 100)}%)_`);
        lines.push(`   ${link.explanation}`);
      });
      lines.push('');
    }
    if (diagnosis.memory_toxicology?.length) {
      lines.push('## Memory Toxicology');
      lines.push('');
      lines.push('| Memory | Type | Score | Contaminated decision | Explanation |');
      lines.push('| --- | --- | --- | --- | --- |');
      for (const finding of diagnosis.memory_toxicology) {
        lines.push(`| \`${finding.memory_event_id}\` | ${finding.toxicity_type} | ${finding.toxicity_score}/100 | ${finding.contaminated_decision_event_id ?? 'N/D'} | ${finding.explanation.replace(/\|/g, '\\|')} |`);
      }
      lines.push('');
    }
    if (diagnosis.preventive_rules?.length) {
      lines.push('## Preventive Rules');
      lines.push('');
      lines.push('| Rule | Severity | Trigger | Required action |');
      lines.push('| --- | --- | --- | --- |');
      for (const rule of diagnosis.preventive_rules) {
        lines.push(`| **${rule.title}** — ${rule.rule.replace(/\|/g, '\\|')} | ${rule.severity} | ${rule.trigger.replace(/\|/g, '\\|')} | ${rule.required_action.replace(/\|/g, '\\|')} |`);
      }
      lines.push('');
    }
    if (diagnosis.risk_signals?.length) {
      lines.push('## Risk Signals');
      lines.push('');
      lines.push('| Signal | Severity | Explanation |');
      lines.push('| --- | --- | --- |');
      for (const signal of diagnosis.risk_signals) {
        lines.push(`| ${signal.label} | ${signal.severity} | ${signal.explanation.replace(/\|/g, '\\|')} |`);
      }
      lines.push('');
    }
  }

  const totalCost = events.reduce((sum: number, event: EventItem) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.cost_usd === 'number' ? usage.cost_usd : 0);
  }, 0);
  const totalInput = events.reduce((sum: number, event: EventItem) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.input_tokens === 'number' ? usage.input_tokens : 0);
  }, 0);
  const totalOutput = events.reduce((sum: number, event: EventItem) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.output_tokens === 'number' ? usage.output_tokens : 0);
  }, 0);
  const toolCalls = events.filter((event: EventItem) => event.event_type === 'tool.call').length;
  const memoryReads = events.filter((event: EventItem) => event.event_type === 'memory.read').length;
  const errors = events.filter((event: EventItem) => event.event_type === 'error.raised' || event.status === 'failed').length;

  lines.push('## Stats');
  lines.push('');
  lines.push(`- Events: ${events.length}`);
  lines.push(`- Tool calls: ${toolCalls}`);
  lines.push(`- Memory reads: ${memoryReads}`);
  lines.push(`- Errors: ${errors}`);
  lines.push(`- Cost: $${totalCost.toFixed(4)}`);
  lines.push(`- Tokens: ${totalInput} in / ${totalOutput} out`);
  lines.push('');
  lines.push('_Generated by APO AI Forensics Lab._');
  return lines.join('\n');
}