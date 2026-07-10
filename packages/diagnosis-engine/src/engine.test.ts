import { describe, expect, it } from 'vitest';
import type { ApoEvent, ApoRun } from '@apo/shared';
import { DiagnosisEngine } from './engine';

const run: ApoRun = {
  id: 'run-1',
  agent_id: 'agent-1',
  source: 'test',
  status: 'failed',
  started_at: '2026-07-08T01:00:00.000Z',
  metadata: {}
};

function event(partial: Partial<ApoEvent> & Pick<ApoEvent, 'id' | 'event_type' | 'status' | 'payload'>): ApoEvent {
  return {
    run_id: 'run-1',
    timestamp: partial.timestamp ?? `2026-07-08T01:00:${String(Number(partial.step_index ?? 0)).padStart(2, '0')}.000Z`,
    agent_id: 'agent-1',
    metadata: {},
    ...partial
  };
}

const events: ApoEvent[] = [
  event({
    id: 'memory-1',
    event_type: 'memory.read',
    status: 'completed',
    step_index: 1,
    payload: { memory_key: 'deploy-plan', influence: 'negative', staleness: 'stale' }
  }),
  event({
    id: 'decision-1',
    event_type: 'decision.made',
    status: 'completed',
    step_index: 2,
    payload: { decision: 'deploy_without_checks' }
  }),
  event({
    id: 'tool-1',
    event_type: 'tool.call',
    status: 'completed',
    step_index: 3,
    payload: { tool_name: 'deploy_agent', result_preview: 'HTTP 403 forbidden token expired', token_usage: { cost_usd: 0.05 } }
  }),
  event({
    id: 'tool-2',
    event_type: 'tool.call',
    status: 'failed',
    step_index: 4,
    payload: { tool_name: 'deploy_agent', result_preview: 'HTTP 403 forbidden token expired', token_usage: { cost_usd: 0.05 } }
  }),
  event({
    id: 'tool-3',
    event_type: 'tool.call',
    status: 'failed',
    step_index: 5,
    payload: { tool_name: 'deploy_agent', result_preview: 'HTTP 403 forbidden token expired', token_usage: { cost_usd: 0.05 } }
  }),
  event({
    id: 'error-1',
    event_type: 'error.raised',
    status: 'failed',
    step_index: 6,
    payload: { message: 'Forbidden', retryable: true, code: 'HTTP_403' }
  }),
  event({
    id: 'recover-1',
    event_type: 'tool.call',
    status: 'completed',
    step_index: 7,
    payload: { tool_name: 'refresh_token', result_preview: 'new token minted' }
  })
];

describe('DiagnosisEngine', () => {
  it('flags stale memory influence', async () => {
    const engine = new DiagnosisEngine();
    const report = await engine.generate(run, events);

    expect(report.misleading_memories).toHaveLength(1);
    expect(report.prevention_rule).toContain('revalidación');
  });

  it('generates forensic v2 findings and risk score', async () => {
    const engine = new DiagnosisEngine();
    const report = await engine.generate(run, events);

    expect(report.root_cause.toLowerCase()).toContain('forbidden');
    expect(report.contributing_factors).toEqual(expect.arrayContaining([
      expect.stringContaining('loop'),
      expect.stringContaining('memoria'),
      expect.stringContaining('evidencia')
    ]));
    expect(report.wasted_steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ event_id: 'tool-2', reason: expect.stringContaining('repetida') })
    ]));
    expect(report.recommended_rules).toEqual(expect.arrayContaining([
      expect.stringContaining('circuit breaker'),
      expect.stringContaining('evidencia')
    ]));
    expect(report.risk_score).toBeGreaterThanOrEqual(80);
    expect(report.risk_explanation).toEqual(expect.arrayContaining([
      expect.stringContaining('errores'),
      expect.stringContaining('loops')
    ]));
    expect(report.metadata.detected_patterns).toEqual(expect.objectContaining({
      tool_loops: expect.any(Array),
      repeated_tool_outputs: expect.any(Array),
      unused_memory_reads: expect.any(Array),
      recovered_errors: expect.any(Array),
      unsupported_decisions: expect.any(Array)
    }));
  });

  it('flags useless read-only tools and unvalidated high-impact decisions', async () => {
    const engine = new DiagnosisEngine();
    const standaloneRun: ApoRun = { ...run, id: 'run-useless-tools' };
    const standaloneEvents: ApoEvent[] = [
      event({ id: 'search-1', event_type: 'tool.call', status: 'completed', step_index: 1, payload: { tool_name: 'search_logs', result_preview: 'logs ok' }, run_id: 'run-useless-tools', agent_id: 'agent-1' }),
      event({ id: 'deploy-decision-1', event_type: 'decision.made', status: 'completed', step_index: 2, payload: { selected_option: 'force_deploy_to_production', reasoning_summary: 'deploy now' }, run_id: 'run-useless-tools', agent_id: 'agent-1' })
    ];
    const report = await engine.generate(standaloneRun, standaloneEvents);

    const patterns = report.metadata.detected_patterns as Record<string, unknown[]>;
    expect(patterns.useless_read_tools).toContain('search-1');
    expect(patterns.unvalidated_high_impact_decisions).toContain('deploy-decision-1');
    expect(report.preventive_rules.some((rule) => rule.rule_id === 'prune-useless-read-tools')).toBe(true);
    expect(report.preventive_rules.some((rule) => rule.rule_id === 'require-validation-before-high-impact')).toBe(true);
    expect(report.risk_signals.some((signal) => signal.signal_id === 'useless-read-tools')).toBe(true);
    expect(report.risk_signals.some((signal) => signal.signal_id === 'unvalidated-high-impact-decision')).toBe(true);
    expect(report.useless_tools.some((tool) => tool.tool_name === 'search_logs' && tool.reason.includes('solo lectura'))).toBe(true);
        expect(report.wasted_steps.some((step) => step.event_id === 'search-1')).toBe(true);
  });

  it('tracks expensive tools and efficiency score', async () => {
    const engine = new DiagnosisEngine();
    const efficiencyRun: ApoRun = { ...run, id: 'run-efficiency' };
    const efficiencyEvents: ApoEvent[] = [
      event({ id: 'read-1', event_type: 'tool.call', status: 'completed', step_index: 1, payload: { tool_name: 'list_files', result_preview: 'a' }, run_id: 'run-efficiency', agent_id: 'agent-1' }),
      event({ id: 'read-2', event_type: 'tool.call', status: 'completed', step_index: 2, payload: { tool_name: 'list_files', result_preview: 'a' }, run_id: 'run-efficiency', agent_id: 'agent-1' }),
      event({ id: 'exp-1', event_type: 'tool.call', status: 'completed', step_index: 3, payload: { tool_name: 'long_inference', token_usage: { cost_usd: 1.2, input_tokens: 4000, output_tokens: 1000 } }, run_id: 'run-efficiency', agent_id: 'agent-1' }),
      event({ id: 'decision-1', event_type: 'decision.made', status: 'completed', step_index: 4, payload: { selected_option: 'use_logs' }, run_id: 'run-efficiency', agent_id: 'agent-1' })
    ];
    const report = await engine.generate(efficiencyRun, efficiencyEvents);
    const patterns = report.metadata.detected_patterns as Record<string, unknown>;
    const expensive = patterns.expensive_tools as Array<{ tool: string; cost_usd: number }>;
    expect(expensive[0]?.tool).toBe('long_inference');
    expect(expensive[0]?.cost_usd).toBeGreaterThan(1);
    expect(typeof patterns.efficiency_score).toBe('number');
    expect(report.risk_signals.some((signal) => signal.signal_id === 'expensive-tools')).toBe(true);
  });
});
