type EventItem = {
  id?: string;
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

type EvidenceLink = {
  event_id: string;
  role: string;
  causal_weight: number;
  explanation: string;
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
  evidence_chain?: EvidenceLink[];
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
  trust_score?: number;
  risk_score?: number;
};

type RunRecord = {
  id: string;
  agent_id: string;
  agent_name?: string;
  status: string;
  source: string;
  started_at?: string;
  ended_at?: string;
  metadata: Record<string, unknown>;
};

export type RunBundle = {
  run: RunRecord;
  events: EventItem[];
  diagnosis: DiagnosisReport | null;
};

export type MetricDiff = {
  key: string;
  label: string;
  aValue: number | string | null;
  bValue: number | string | null;
  delta: number | null;
  direction: 'better' | 'worse' | 'same' | 'unknown';
};

export type SnapshotComparison = {
  a: RunBundle;
  b: RunBundle;
  metrics: MetricDiff[];
  verdict: 'A' | 'B' | 'tie' | 'mixed';
};

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function compareNumeric(higherIsBetter: boolean): (a: number | null, b: number | null) => MetricDiff['direction'] {
  return (a, b) => {
    if (a === null || b === null) return 'unknown';
    if (a === b) return 'same';
    const better = higherIsBetter ? a > b : a < b;
    return better ? 'better' : 'worse';
  };
}

export function compareBundles(a: RunBundle, b: RunBundle, t: (key: string) => string): SnapshotComparison {
  const eventsA = a.events;
  const eventsB = b.events;
  const memoryA = eventsA.filter((event) => event.event_type === 'memory.read').length;
  const memoryB = eventsB.filter((event) => event.event_type === 'memory.read').length;
  const toolsA = eventsA.filter((event) => event.event_type === 'tool.call').length;
  const toolsB = eventsB.filter((event) => event.event_type === 'tool.call').length;
  const errorsA = eventsA.filter((event) => event.event_type === 'error.raised' || event.status === 'failed').length;
  const errorsB = eventsB.filter((event) => event.event_type === 'error.raised' || event.status === 'failed').length;
  const costA = eventsA.reduce((sum, event) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.cost_usd === 'number' ? usage.cost_usd : 0);
  }, 0);
  const costB = eventsB.reduce((sum, event) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.cost_usd === 'number' ? usage.cost_usd : 0);
  }, 0);
  const tokensInA = eventsA.reduce((sum, event) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.input_tokens === 'number' ? usage.input_tokens : 0);
  }, 0);
  const tokensInB = eventsB.reduce((sum, event) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.input_tokens === 'number' ? usage.input_tokens : 0);
  }, 0);
  const tokensOutA = eventsA.reduce((sum, event) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.output_tokens === 'number' ? usage.output_tokens : 0);
  }, 0);
  const tokensOutB = eventsB.reduce((sum, event) => {
    const usage = (event.payload.token_usage ?? event.payload) as Record<string, unknown>;
    return sum + (typeof usage.output_tokens === 'number' ? usage.output_tokens : 0);
  }, 0);
  const trustA = num(a.diagnosis?.trust_score);
  const trustB = num(b.diagnosis?.trust_score);
  const riskA = num(a.diagnosis?.risk_score);
  const riskB = num(b.diagnosis?.risk_score);
  const confidenceA = a.diagnosis ? Math.round(num(a.diagnosis.confidence)! * 100) : null;
  const confidenceB = b.diagnosis ? Math.round(num(b.diagnosis.confidence)! * 100) : null;
  const rulesA = a.diagnosis?.preventive_rules?.length ?? 0;
  const rulesB = b.diagnosis?.preventive_rules?.length ?? 0;
  const toxicologyA = a.diagnosis?.memory_toxicology?.length ?? 0;
  const toxicologyB = b.diagnosis?.memory_toxicology?.length ?? 0;

  const betterHigher = compareNumeric(true);
  const betterLower = compareNumeric(false);

  const metrics: MetricDiff[] = [
    {
      key: 'trust',
      label: t('compare.trust'),
      aValue: trustA,
      bValue: trustB,
      delta: trustA !== null && trustB !== null ? trustB - trustA : null,
      direction: betterHigher(trustA, trustB)
          },
          {
            key: 'risk',
            label: t('compare.risk'),
            aValue: riskA,
            bValue: riskB,
            delta: riskA !== null && riskB !== null ? riskB - riskA : null,
            direction: betterLower(riskA, riskB)
          },
          {
            key: 'confidence',
            label: t('compare.confidence'),
            aValue: confidenceA !== null ? `${confidenceA}%` : null,
            bValue: confidenceB !== null ? `${confidenceB}%` : null,
            delta: confidenceA !== null && confidenceB !== null ? confidenceB - confidenceA : null,
            direction: betterHigher(confidenceA, confidenceB)
    },
    {
      key: 'events',
      label: t('compare.events'),
      aValue: eventsA.length,
      bValue: eventsB.length,
      delta: eventsB.length - eventsA.length,
      direction: eventsA.length === eventsB.length ? 'same' : 'unknown'
    },
    {
      key: 'tools',
      label: t('compare.tools'),
      aValue: toolsA,
      bValue: toolsB,
      delta: toolsB - toolsA,
      direction: toolsA === toolsB ? 'same' : 'unknown'
    },
    {
      key: 'memory',
      label: t('compare.memory'),
      aValue: memoryA,
      bValue: memoryB,
      delta: memoryB - memoryA,
      direction: memoryA === memoryB ? 'same' : 'unknown'
    },
    {
      key: 'errors',
      label: t('compare.errors'),
      aValue: errorsA,
      bValue: errorsB,
      delta: errorsB - errorsA,
      direction: betterLower(errorsA, errorsB)
    },
    {
      key: 'cost',
      label: t('compare.cost'),
      aValue: `$${costA.toFixed(4)}`,
      bValue: `$${costB.toFixed(4)}`,
      delta: costB - costA,
      direction: betterLower(costA, costB)
    },
    {
      key: 'tokensIn',
      label: t('compare.tokensIn'),
      aValue: tokensInA,
      bValue: tokensInB,
      delta: tokensInB - tokensInA,
      direction: betterLower(tokensInA, tokensInB)
    },
    {
      key: 'tokensOut',
      label: t('compare.tokensOut'),
      aValue: tokensOutA,
      bValue: tokensOutB,
      delta: tokensOutB - tokensOutA,
      direction: betterLower(tokensOutA, tokensOutB)
    },
    {
      key: 'rules',
      label: t('compare.rules'),
      aValue: rulesA,
      bValue: rulesB,
      delta: rulesB - rulesA,
      direction: rulesA === rulesB ? 'same' : 'unknown'
    },
    {
      key: 'toxicology',
      label: t('compare.toxicology'),
      aValue: toxicologyA,
      bValue: toxicologyB,
      delta: toxicologyB - toxicologyA,
      direction: betterLower(toxicologyA, toxicologyB)
    }
  ];

  const decisive = metrics.filter((metric) => metric.direction === 'better' || metric.direction === 'worse');
  const aWins = decisive.filter((metric) => metric.direction === 'better').length;
  const bWins = decisive.filter((metric) => metric.direction === 'worse').length;
  const verdict: SnapshotComparison['verdict'] = aWins > bWins ? 'A' : bWins > aWins ? 'B' : decisive.length === 0 ? 'tie' : 'mixed';

  return { a, b, metrics, verdict };
}

export function diffEvidence(a: RunBundle, b: RunBundle): { added: string[]; removed: string[]; shared: string[] } {
  const idsA = new Set(a.diagnosis?.evidence_chain?.map((link) => link.event_id) ?? []);
  const idsB = new Set(b.diagnosis?.evidence_chain?.map((link) => link.event_id) ?? []);
  const shared: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const id of Array.from(idsB)) {
    if (idsA.has(id)) shared.push(id);
    else added.push(id);
  }
  for (const id of Array.from(idsA)) {
    if (!idsB.has(id)) removed.push(id);
  }
  return { added, removed, shared };
}