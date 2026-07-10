import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApoEvent, ApoRun } from '@apo/shared';
import { buildApp } from './app';
import { prisma } from './db';
import { ingestEvents, upsertRun } from './run-store';
import { ensureBootstrapKey } from './security';

let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  app = await buildApp();
  await ensureBootstrapKey('apo-dev-key');
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe('health route', () => {
  it('responds ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
  });
});

describe('event ingestion API', () => {
  it('accepts a batch and exposes run bundle, diagnosis and causal graph', async () => {
    const run: ApoRun = {
      id: `ingest-e2e-${Date.now()}`,
      agent_id: 'api-test-agent',
      agent_name: 'API Test Agent',
      source: 'api-test',
      status: 'running',
      started_at: '2026-07-08T02:00:00.000Z',
      metadata: { scenario: 'batch-ingest' }
    };
    const events: ApoEvent[] = [
      {
        id: `${run.id}-memory`,
        run_id: run.id,
        timestamp: '2026-07-08T02:00:01.000Z',
        agent_id: run.agent_id,
        event_type: 'memory.read',
        status: 'completed',
        step_index: 1,
        payload: { memory_key: 'deploy/default-strategy', staleness: 'stale', influence: 'negative' },
        metadata: {}
      },
      {
        id: `${run.id}-decision`,
        run_id: run.id,
        parent_event_id: `${run.id}-memory`,
        timestamp: '2026-07-08T02:00:02.000Z',
        agent_id: run.agent_id,
        event_type: 'decision.made',
        status: 'completed',
        step_index: 2,
        payload: { selected_option: 'deploy_without_dry_run', reasoning_summary: 'trusted stale memory', rejected_options: ['dry_run'], confidence: 0.45 },
        metadata: {}
      },
      {
        id: `${run.id}-tool`,
        run_id: run.id,
        parent_event_id: `${run.id}-decision`,
        timestamp: '2026-07-08T02:00:03.000Z',
        agent_id: run.agent_id,
        event_type: 'tool.call',
        status: 'failed',
        step_index: 3,
        payload: { tool_name: 'deploy_agent', result_preview: '403 stale token', useful: false, token_usage: { input_tokens: 500, output_tokens: 100, cost_usd: 0.01 } },
        metadata: {}
      },
      {
        id: `${run.id}-end`,
        run_id: run.id,
        parent_event_id: `${run.id}-tool`,
        timestamp: '2026-07-08T02:00:04.000Z',
        agent_id: run.agent_id,
        event_type: 'run.end',
        status: 'failed',
        step_index: 4,
        payload: { final_state: 'failed' },
        metadata: {}
      }
    ];

    const ingest = await app.inject({
      method: 'POST',
      url: '/v1/events/batch',
      headers: { 'x-api-key': 'apo-dev-key' },
      payload: { run, events }
    });

    expect(ingest.statusCode).toBe(202);
    expect(ingest.json()).toEqual({ accepted: 4 });

    const bundleResponse = await app.inject({ method: 'GET', url: `/v1/runs/${run.id}` });
    expect(bundleResponse.statusCode).toBe(200);
    const bundle = bundleResponse.json();
    expect(bundle.run.status).toBe('failed');
    expect(bundle.run.source).toBe('api-test');
    expect(bundle.events).toHaveLength(4);
    expect(bundle.diagnosis.status).toBe('ready');
    expect(bundle.diagnosis.generated_by).toBe('rules-only');
    expect(bundle.diagnosis.memory_toxicology.length).toBeGreaterThan(0);

    const graphResponse = await app.inject({ method: 'GET', url: `/v1/runs/${run.id}/graph` });
    expect(graphResponse.statusCode).toBe(200);
    const graph = graphResponse.json();
    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toHaveLength(3);
  });
});

describe('AI Forensics exports', () => {
  it('exports a Case with evidence, autopsy and preventive rules through run and case routes', async () => {
    const run: ApoRun = {
      id: `case-export-${Date.now()}`,
      agent_id: 'test-agent',
      agent_name: 'Test Agent',
      source: 'test',
      status: 'running',
      started_at: '2026-07-08T01:00:00.000Z',
      metadata: { scenario: 'server-export' }
    };
    const evidence: ApoEvent[] = [
      {
        id: `${run.id}-memory`,
        run_id: run.id,
        timestamp: '2026-07-08T01:00:01.000Z',
        agent_id: run.agent_id,
        event_type: 'memory.read',
        status: 'completed',
        step_index: 1,
        payload: { memory_key: 'deploy/default-strategy', staleness: 'stale' },
        metadata: {}
      },
      {
        id: `${run.id}-decision`,
        run_id: run.id,
        parent_event_id: `${run.id}-memory`,
        timestamp: '2026-07-08T01:00:02.000Z',
        agent_id: run.agent_id,
        event_type: 'decision.made',
        status: 'completed',
        step_index: 2,
        payload: { decision: 'deploy_without_validation', confidence: 0.5 },
        metadata: {}
      },
      {
        id: `${run.id}-tool`,
        run_id: run.id,
        parent_event_id: `${run.id}-decision`,
        timestamp: '2026-07-08T01:00:03.000Z',
        agent_id: run.agent_id,
        event_type: 'tool.call',
        status: 'failed',
        step_index: 3,
        payload: { tool_name: 'deploy_agent', result_preview: 'Forbidden stale token' },
        metadata: {}
      },
      {
        id: `${run.id}-end`,
        run_id: run.id,
        timestamp: '2026-07-08T01:00:04.000Z',
        agent_id: run.agent_id,
        event_type: 'run.end',
        status: 'failed',
        step_index: 4,
        payload: { final_state: 'failed' },
        metadata: {}
      }
    ];

    await upsertRun(run);
    await ingestEvents(run, evidence);

    const runExport = await app.inject({ method: 'GET', url: `/v1/runs/${run.id}/export` });
    expect(runExport.statusCode).toBe(200);
    const body = runExport.json();
    expect(body.case.id).toBe(run.id);
    expect(body.evidence).toHaveLength(4);
    expect(body.autopsy.case_id).toBe(run.id);
    expect(body.autopsy.evidence_chain.length).toBeGreaterThan(0);
    expect(body.autopsy.memory_toxicology.length).toBeGreaterThan(0);
    expect(body.preventive_rules.length).toBeGreaterThan(0);
    expect(body.generated_at).toEqual(expect.any(String));

    const caseAutopsy = await app.inject({ method: 'GET', url: `/v1/cases/${run.id}/autopsy` });
    expect(caseAutopsy.statusCode).toBe(200);
    expect(caseAutopsy.json().risk_score).toBeGreaterThanOrEqual(0);
  });
});
