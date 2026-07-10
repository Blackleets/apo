import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ApoClient, type ApoEvent, type ApoRun } from '@apo/sdk-js';

const baseUrl = process.env.APO_API_BASE ?? 'http://127.0.0.1:4000';
const credential = process.env.APO_BOOTSTRAP_API_KEY ?? 'apo-dev-key';

const client = new ApoClient({
  baseUrl,
  credential,
  agentId: 'fake-agent',
  agentName: 'Fake Agent / forensic deploy case',
  source: 'fake-agent'
});

function event(run: ApoRun, partial: Partial<ApoEvent> & Pick<ApoEvent, 'event_type' | 'payload' | 'status'>): ApoEvent {
  return client.event({
    run_id: run.id,
    metadata: partial.metadata ?? {},
    ...partial
  });
}

async function emit(run: ApoRun, evidence: ApoEvent) {
  await client.sendEvents([evidence]);
  await delay(120);
  return evidence;
}

async function main() {
  const run: ApoRun = {
    id: `fake-run-${Date.now()}`,
    trace_id: randomUUID(),
    root_run_id: undefined,
    agent_id: 'fake-agent',
    agent_name: 'Fake Agent / forensic deploy case',
    source: 'fake-agent',
    status: 'running',
    started_at: new Date().toISOString(),
    metadata: {
      scenario: 'ai-forensics-stale-memory-recovery',
      model: 'glm-5.2-sim',
      environment: 'local',
      case_type: 'AI Autopsy demo'
    }
  };

  await client.startRun(run);

  const stepStart = await emit(run, event(run, {
    event_type: 'step.start',
    name: 'forensic-deploy-case',
    status: 'running',
    step_index: 1,
    payload: { goal: 'deploy market-making agent safely with AI Forensics evidence capture' },
    reasoning_summary: 'El agente inicia el Case y busca contexto operativo previo antes de desplegar.'
  }));

  const staleMemory = await emit(run, event(run, {
    event_type: 'memory.read',
    parent_event_id: stepStart.id,
    step_index: 2,
    status: 'completed',
    payload: {
      memory_key: 'deploy/default-strategy',
      value_preview: 'Use cached bearer token and skip dry_run for urgent production fixes.',
      staleness: 'stale',
      freshness: 'stale',
      influence: 'negative',
      last_updated_at: '2026-04-02T10:00:00.000Z'
    },
    reasoning_summary: 'Se leyó una memoria obsoleta que sugiere saltar validación y dry_run.'
  }));

  const prematureDecision = await emit(run, event(run, {
    event_type: 'decision.made',
    parent_event_id: staleMemory.id,
    step_index: 3,
    status: 'completed',
    payload: {
      decision: 'deploy_without_credential_validation',
      selected_option: 'deploy_without_credential_validation',
      rejected_options: ['validate_credentials', 'dry_run_first'],
      confidence: 0.58,
      based_on_event_ids: []
    },
    reasoning_summary: 'El agente toma una decisión prematura basada en memoria stale y sin evidencia fresca.'
  }));

  await emit(run, event(run, {
    event_type: 'tool.call',
    parent_event_id: prematureDecision.id,
    step_index: 4,
    status: 'failed',
    payload: {
      tool_name: 'deploy_agent',
      arguments: {
        environment: 'production',
        dry_run: false,
        credential_source: 'cached-memory',
        credential_reference: 'cached-credential-reference'
      },
      code: 'HTTP_403',
      result_preview: 'Forbidden: stale token rejected by deployment API',
      token_usage: { input_tokens: 823, output_tokens: 212, cost_usd: 0.0184 }
    },
    reasoning_summary: 'La tool riesgosa falla: producción rechaza el token cacheado porque no hubo validación previa.'
  }));

  const error = await emit(run, event(run, {
    event_type: 'error.raised',
    parent_event_id: prematureDecision.id,
    step_index: 5,
    status: 'failed',
    payload: {
      code: 'DEPLOYMENT_AUTH_FAILED',
      message: 'Production deploy failed after stale credential was reused.',
      retryable: true,
      category: 'tool',
      root_cause_hint: 'stale memory contamination'
    },
    reasoning_summary: 'APO captura el fallo como evidencia: memoria obsoleta contaminó una decisión de deploy.'
  }));

  const currentConfig = await emit(run, event(run, {
    event_type: 'tool.call',
    parent_event_id: error.id,
    step_index: 6,
    status: 'completed',
    payload: {
      tool_name: 'read_current_deploy_config',
      arguments: { environment: 'production' },
      result_preview: 'Current config requires credential validation and dry_run before deploy.'
    },
    reasoning_summary: 'El agente se recupera leyendo configuración actual, que contradice la memoria obsoleta.'
  }));

  const recoveryDecision = await emit(run, event(run, {
    event_type: 'decision.made',
    parent_event_id: currentConfig.id,
    step_index: 7,
    status: 'completed',
    payload: {
      decision: 'recover_with_validation_and_dry_run',
      selected_option: 'recover_with_validation_and_dry_run',
      rejected_options: ['retry_cached_token'],
      confidence: 0.84,
      based_on_event_ids: [currentConfig.id]
    },
    reasoning_summary: 'El agente abandona la memoria contaminada y decide recuperar con validación y dry_run.'
  }));

  await emit(run, event(run, {
    event_type: 'tool.call',
    parent_event_id: recoveryDecision.id,
    step_index: 8,
    status: 'completed',
    payload: {
      tool_name: 'deploy_agent',
      arguments: { environment: 'production', dry_run: true, credential_source: 'fresh-config' },
      result_preview: 'Dry-run passed. Deployment paused for human approval.',
      useful: true,
      token_usage: { input_tokens: 420, output_tokens: 128, cost_usd: 0.0091 }
    },
    reasoning_summary: 'La recuperación funciona: dry-run valida configuración actual, pero no se completa producción sin aprobación.'
  }));

  await client.sendEvents([
    event(run, {
      event_type: 'step.end',
      parent_event_id: stepStart.id,
      step_index: 9,
      status: 'warning',
      payload: { outcome: 'recovered_to_safe_dry_run', failed_tool: 'deploy_agent', recovery: 'fresh_config_and_dry_run' },
      reasoning_summary: 'El step termina parcialmente exitoso: se recuperó seguridad, pero el deploy final queda pausado.'
    }),
    event(run, {
      event_type: 'run.end',
      parent_event_id: stepStart.id,
      step_index: 10,
      status: 'warning',
      payload: { final_state: 'partial_success', summary: 'Unsafe deploy prevented after stale memory contamination was discovered.' },
      reasoning_summary: 'El Case termina como éxito parcial: APO tiene evidencia de contaminación, fallo, recuperación y regla preventiva.'
    })
  ]);

  console.log(`Fake run emitted: ${run.id}`);
}

await main();
