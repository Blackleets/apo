import { describe, expect, it } from 'vitest';
import type { ApoDiagnosisReport, ApoEvent, ApoRun } from '@apo/shared';
import { compareBundles, diffEvidence } from './snapshot';

type RunBundle = {
  run: ApoRun;
  events: ApoEvent[];
  diagnosis: ApoDiagnosisReport | null;
};

const baseRun = (id: string): ApoRun => ({
  id,
  agent_id: 'agent',
  source: 'test',
  status: 'failed',
  started_at: '2026-07-08T01:00:00.000Z',
  metadata: {}
});

const diagnosis = (overrides: Partial<ApoDiagnosisReport> = {}): ApoDiagnosisReport => ({
  run_id: 'run',
  case_id: 'case',
  status: 'ready',
  verdict: 'failure',
  summary: 's',
  executive_summary: 'es',
  what_happened: 'wh',
  why_it_happened: 'why',
  deviation_point: null,
  failure_cause: 'fc',
  prevention_rule: 'pr',
  useless_tools: [],
  misleading_memories: [],
  recommendations: [],
  confidence: 0.8,
  generated_by: 'rules-only',
  root_cause: 'rc',
  contributing_factors: [],
  evidence_chain: [{ event_id: 'evt-1', role: 'failure', causal_weight: 0.9, explanation: 'shared' }],
  memory_toxicology: [],
  preventive_rules: [],
  risk_signals: [],
  trust_score: 50,
  risk_score: 50,
  risk_explanation: [],
  wasted_steps: [],
  recommended_rules: [],
  metadata: {},
  ...overrides
});

function bundle(runId: string, overrides: { diagnosis?: Partial<ApoDiagnosisReport>; events?: RunBundle['events'] } = {}): RunBundle {
  return {
    run: baseRun(runId),
    events: overrides.events ?? [
      { id: 'evt-1', run_id: runId, timestamp: '2026-07-08T01:00:01.000Z', agent_id: 'agent', event_type: 'error.raised', status: 'failed', payload: {}, metadata: {} }
    ],
    diagnosis: diagnosis(overrides.diagnosis)
  };
}

describe('compareBundles', () => {
  it('flags A as better when A has higher trust and lower risk', () => {
    const a = bundle('a', { diagnosis: { trust_score: 80, risk_score: 20 } });
    const b = bundle('b', { diagnosis: { trust_score: 40, risk_score: 60 } });
    const t = (key: string) => key;
    const result = compareBundles(a, b, t);
    expect(result.verdict).toBe('A');
    expect(result.metrics.find((m) => m.key === 'trust')?.direction).toBe('better');
    expect(result.metrics.find((m) => m.key === 'risk')?.direction).toBe('better');
  });

  it('flags B as the winner when B has fewer errors and lower cost', () => {
    const a = bundle('a', {
      events: [
        { id: 'e1', run_id: 'a', timestamp: '2026-07-08T01:00:01.000Z', agent_id: 'a', event_type: 'error.raised', status: 'failed', payload: {}, metadata: {} },
        { id: 'e2', run_id: 'a', timestamp: '2026-07-08T01:00:02.000Z', agent_id: 'a', event_type: 'tool.call', status: 'completed', payload: { token_usage: { cost_usd: 1 } }, metadata: {} }
      ]
    });
    const b = bundle('b', {
      events: [
        { id: 'e1', run_id: 'b', timestamp: '2026-07-08T01:00:01.000Z', agent_id: 'b', event_type: 'tool.call', status: 'completed', payload: { token_usage: { cost_usd: 0.1 } }, metadata: {} }
      ]
    });
    const t = (key: string) => key;
    const result = compareBundles(a, b, t);
    expect(['B', 'mixed']).toContain(result.verdict);
    // B is better (lower errors/cost), so from A's perspective direction is "worse"
    expect(result.metrics.find((m) => m.key === 'errors')?.direction).toBe('worse');
  });

  it('reports tie when both bundles are identical', () => {
    const a = bundle('a');
    const b = bundle('b');
    const t = (key: string) => key;
    const result = compareBundles(a, b, t);
    expect(result.verdict).toBe('tie');
  });
});

describe('diffEvidence', () => {
  it('detects added, removed and shared event ids', () => {
    const a = bundle('a', {
      diagnosis: { evidence_chain: [
        { event_id: 'e1', role: 'source', causal_weight: 0.5, explanation: '' },
        { event_id: 'e2', role: 'action', causal_weight: 0.5, explanation: '' }
      ] }
    });
    const b = bundle('b', {
      diagnosis: { evidence_chain: [
        { event_id: 'e2', role: 'action', causal_weight: 0.5, explanation: '' },
        { event_id: 'e3', role: 'failure', causal_weight: 0.9, explanation: '' }
      ] }
    });
    const diff = diffEvidence(a, b);
    expect(diff.shared).toEqual(['e2']);
    expect(diff.added).toEqual(['e3']);
    expect(diff.removed).toEqual(['e1']);
  });
});