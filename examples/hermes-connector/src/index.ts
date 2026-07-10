import { ApoClient } from '@apo/sdk-js';
import { mapHermesEvents, mapHermesRun, type HermesSessionSnapshot } from '@apo/hermes-adapter';

const BASE_URL = process.env.APO_API_BASE ?? 'http://127.0.0.1:4000';
const CREDENTIAL = process.env.APO_BOOTSTRAP_API_KEY ?? 'apo-dev-key';

const session: HermesSessionSnapshot = {
  session_id: `hermes-${Date.now()}`,
  title: 'Deploy a staging build',
  agent_id: 'hermes-runtime',
  profile: 'developer',
  started_at: '2026-07-08T03:00:00.000Z',
  ended_at: '2026-07-08T03:00:18.000Z',
  steps: [
    {
      id: 'step-1',
      kind: 'memory',
      status: 'completed',
      summary: 'Read deploy/runbook',
      timestamp: '2026-07-08T03:00:02.000Z',
      payload: { memory_key: 'deploy/runbook', staleness: 'fresh' }
    },
    {
      id: 'step-2',
      parent_id: 'step-1',
      kind: 'decision',
      status: 'completed',
      summary: 'Choose canary strategy',
      timestamp: '2026-07-08T03:00:05.000Z',
      payload: { selected_option: 'canary_5pct', confidence: 0.78 }
    },
    {
      id: 'step-3',
      parent_id: 'step-2',
      kind: 'tool',
      status: 'failed',
      summary: 'Trigger deploy_canary',
      timestamp: '2026-07-08T03:00:14.000Z',
      payload: { tool_name: 'deploy_canary', result_preview: 'HTTP 502 from upstream' }
    },
    {
      id: 'step-4',
      parent_id: 'step-3',
      kind: 'error',
      status: 'failed',
      summary: 'Canary deploy failed',
      timestamp: '2026-07-08T03:00:17.000Z',
      payload: { message: 'Bad gateway', code: 'HTTP_502' }
    }
  ]
};

async function main() {
  const client = new ApoClient({
    baseUrl: BASE_URL,
    credential: CREDENTIAL,
    agentId: 'hermes-runtime',
    agentName: 'Hermes Canary Deploy',
    source: 'hermes-adapter'
  });

  const run = mapHermesRun(session);
  const events = mapHermesEvents(session);

  await client.startRun(run);
  await client.sendEvents(events, run);

  console.log(`Hermes session ingested as APO run: ${run.id}`);
}

void main();