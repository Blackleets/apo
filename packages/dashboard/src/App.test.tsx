import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

vi.mock('reactflow', () => ({
  default: ({ nodes, edges }: { nodes: Array<{ id: string }>; edges: Array<{ id: string }> }) => (
    <div data-testid="causality-map">{nodes.length} nodes / {edges.length} edges</div>
  ),
  Background: () => <div data-testid="graph-background" />,
  Controls: () => <div data-testid="graph-controls" />
}));

const runList = {
  items: [
    {
      run: {
        id: 'fake-run-ui-test',
        agent_id: 'fake-agent',
        agent_name: 'Fake Agent / deploy-sim',
        status: 'failed',
        source: 'fake-agent',
        started_at: '2026-07-08T01:00:00.000Z',
        metadata: {}
      },
      stats: {
        event_count: 3,
        tool_calls: 1,
        memory_reads: 1,
        errors: 1,
        total_cost_usd: 0.0184,
        total_input_tokens: 823,
        total_output_tokens: 212
      },
      diagnosis_summary: 'AI Autopsy detected stale memory contamination.'
    }
  ]
};

const bundle = {
  run: runList.items[0].run,
  events: [
    {
      id: 'memory-1',
      run_id: 'fake-run-ui-test',
      timestamp: '2026-07-08T01:00:01.000Z',
      agent_id: 'fake-agent',
      event_type: 'memory.read',
      status: 'completed',
      step_index: 1,
      reasoning_summary: 'Se leyó una memoria obsoleta.',
      payload: { memory_key: 'deploy/default-strategy', staleness: 'stale' },
      metadata: {}
    },
    {
      id: 'decision-1',
      run_id: 'fake-run-ui-test',
      parent_event_id: 'memory-1',
      timestamp: '2026-07-08T01:00:02.000Z',
      agent_id: 'fake-agent',
      event_type: 'decision.made',
      status: 'completed',
      step_index: 2,
      reasoning_summary: 'Decidió saltar dry_run.',
      payload: { decision: 'deploy_without_dry_run', confidence: 0.5 },
      metadata: {}
    },
    {
      id: 'tool-1',
      run_id: 'fake-run-ui-test',
      parent_event_id: 'decision-1',
      timestamp: '2026-07-08T01:00:03.000Z',
      agent_id: 'fake-agent',
      event_type: 'tool.call',
      status: 'failed',
      step_index: 3,
      reasoning_summary: 'Deploy falló por token obsoleto.',
      payload: {
        tool_name: 'deploy_agent',
        result_preview: 'Forbidden stale token',
        token_usage: { input_tokens: 823, output_tokens: 212, cost_usd: 0.0184 }
      },
      metadata: {}
    }
  ],
  diagnosis: {
    case_id: 'fake-run-ui-test',
    verdict: 'failure',
    summary: 'AI Autopsy detectó un incidente causado por evidencia contaminada.',
    executive_summary: 'El Case falló porque una memoria obsoleta contaminó una decisión de deploy.',
    what_happened: 'Falló un deploy.',
    why_it_happened: 'Memoria stale condicionó la decisión.',
    deviation_point: 'decision-1',
    failure_cause: 'HTTP_403',
    prevention_rule: 'Require fresh revalidación before deploy.',
    root_cause: 'Stale memory caused an unsafe deploy decision.',
    first_anomaly_event_id: 'memory-1',
    fatal_decision_event_id: 'decision-1',
    contributing_factors: ['memoria contaminada/stale influyó el Case', 'decisión sin evidencia previa suficiente'],
    evidence_chain: [
      { event_id: 'memory-1', role: 'influence', causal_weight: 0.78, explanation: 'Stale memory influenced the decision.' },
      { event_id: 'decision-1', role: 'decision', causal_weight: 0.82, explanation: 'Decision skipped validation.' },
      { event_id: 'tool-1', role: 'failure', causal_weight: 0.95, explanation: 'Tool failed with stale token.' }
    ],
    memory_toxicology: [
      { memory_event_id: 'memory-1', toxicity_type: 'stale', toxicity_score: 88, contaminated_decision_event_id: 'decision-1', explanation: 'Memory was stale and influenced the fatal decision.' }
    ],
    preventive_rules: [
      { rule_id: 'require-validation', title: 'Require validation before deploy', rule: 'IF memory is stale THEN require dry_run.', trigger: 'stale memory + deploy', required_action: 'Run credential validation and dry_run.', severity: 'critical', export_format: 'json' }
    ],
    risk_signals: [
      { signal_id: 'memory-contamination', label: 'Memory contamination suspected', severity: 'critical', evidence_event_ids: ['memory-1'], explanation: 'Stale memory preceded failure.' }
    ],
    trust_score: 22,
    risk_score: 91,
    useless_tools: [],
    misleading_memories: [{ memory_key: 'deploy/default-strategy', reason: 'stale' }],
    recommendations: ['Agregar TTL a memorias.'],
    generated_by: 'rules-only',
    confidence: 0.86
  }
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/v1/runs')) return Response.json(runList);
    if (url.endsWith('/v1/runs/fake-run-ui-test')) return Response.json(bundle);
    return new Response('not found', { status: 404 });
  }));
  if (!navigator.clipboard) {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn() }, configurable: true });
  } else {
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('APO AI Forensics dashboard', () => {
  it('renders Autopsy, Evidence Chain, Replay Lab and Preventive Rules for the selected Case', async () => {
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'AI Forensics Lab' })).toBeInTheDocument();
    expect(await screen.findByText('Case fake-run-ui-test')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'fake-run-ui-test' })).toBeInTheDocument());

    expect(screen.getByRole('heading', { name: 'AI Autopsy' })).toBeInTheDocument();
    expect(screen.getByText('El Case falló porque una memoria obsoleta contaminó una decisión de deploy.')).toBeInTheDocument();
    expect(screen.getByText('Risk')).toBeInTheDocument();
    expect(screen.getByText('91')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Evidence Chain' }));
    expect(screen.getByRole('heading', { name: 'Evidence Chain' })).toBeInTheDocument();
    expect(screen.getByText(/Stale memory influenced/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Replay Lab' }));
    expect(screen.getByRole('heading', { name: 'Replay Laboratory' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/Current risk:/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Causality Map' }));
    expect(screen.getByTestId('causality-map')).toHaveTextContent('3 nodes / 2 edges');

    fireEvent.click(screen.getByRole('button', { name: 'Memory Toxicology' }));
    expect(screen.getByText('stale')).toBeInTheDocument();
    expect(screen.getByText('88/100')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Preventive Rules' }));
    expect(screen.getByRole('heading', { name: 'Preventive Rules' })).toBeInTheDocument();
    expect(screen.getByText('Require validation before deploy')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByRole('link', { name: 'Export Autopsy JSON' })).toHaveAttribute('href', 'http://127.0.0.1:4000/v1/cases/fake-run-ui-test/export');
  });

  it('copies the Case as Markdown when Copy as Markdown is clicked', async () => {
    const writeText = vi.mocked(navigator.clipboard.writeText);
    render(<App />);

    await waitFor(() => expect(screen.getByRole('heading', { name: 'fake-run-ui-test' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy as Markdown' }));

    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const markdown = writeText.mock.calls.at(-1)?.[0] ?? '';
    expect(markdown).toContain('# APO Forensics Report — fake-run-ui-test');
    expect(markdown).toContain('## Executive Summary');
    expect(markdown).toContain('## Preventive Rules');
    expect(screen.getByText('Markdown copied to clipboard')).toBeInTheDocument();
  });

  it('shows an actionable API offline state when cases cannot load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    }));

    render(<App />);

    expect(await screen.findByText('Could not connect to APO API.')).toBeInTheDocument();
    expect(screen.getByText('Make sure the server is running at http://127.0.0.1:4000.')).toBeInTheDocument();
  });
});
