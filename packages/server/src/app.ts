import Fastify from 'fastify';
import cors from '@fastify/cors';
import { ingestBatchSchema, runSchema } from '@apo/shared';
import { env } from './env';
import { generateDiagnosis, getRunBundle, getForensicsExport, ingestEvents, listRuns, upsertRun } from './run-store';
import { validateCredential } from './security';

export async function buildApp() {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });

  app.get('/health', async () => ({
    ok: true,
    diagnosis_llm_enabled: Boolean(env.diagnosisBaseUrl && env.diagnosisModel && env.diagnosisCredential)
  }));

  app.addHook('preHandler', async (request, reply) => {
    if (request.url === '/health') return;
    if ((request.method === 'GET' || request.method === 'HEAD') && env.allowAnonReads) return;
    const credential = request.headers['x-api-key'];
    const valid = await validateCredential(Array.isArray(credential) ? credential[0] : credential);
    if (!valid) {
      reply.code(401);
      throw new Error('Unauthorized');
    }
  });

  app.post('/v1/runs', async (request) => {
    const run = runSchema.parse(request.body);
    return upsertRun(run);
  });

  app.post('/v1/events/batch', async (request, reply) => {
    const payload = ingestBatchSchema.parse(request.body);
    await ingestEvents(payload.run, payload.events);
    reply.code(202);
    return { accepted: payload.events.length };
  });

  app.get('/v1/runs', async () => ({ items: await listRuns() }));

  app.get('/v1/runs/:runId', async (request) => {
    const params = request.params as { runId: string };
    return getRunBundle(params.runId);
  });

  app.get('/v1/runs/:runId/events', async (request) => {
    const params = request.params as { runId: string };
    const bundle = await getRunBundle(params.runId);
    return { items: bundle.events };
  });

  app.get('/v1/runs/:runId/graph', async (request) => {
    const params = request.params as { runId: string };
    const bundle = await getRunBundle(params.runId);
    return {
      nodes: bundle.events.map((event) => ({
        id: event.id!,
        data: {
          label: `${event.event_type} · ${event.status}`,
          reasoning: event.reasoning_summary ?? null
        },
        position: { x: (event.step_index ?? 0) * 180, y: event.event_type === 'decision.made' ? 80 : event.event_type === 'error.raised' ? 180 : 0 }
      })),
      edges: bundle.events
        .filter((event) => event.parent_event_id)
        .map((event) => ({
          id: `${event.parent_event_id}-${event.id}`,
          source: event.parent_event_id,
          target: event.id
        }))
    };
  });

  app.get('/v1/runs/:runId/diagnosis', async (request) => {
    const params = request.params as { runId: string };
    const bundle = await getRunBundle(params.runId);
    if (bundle.diagnosis) return bundle.diagnosis;
    return generateDiagnosis(params.runId);
  });

  app.post('/v1/runs/:runId/diagnosis', async (request) => {
    const params = request.params as { runId: string };
    return generateDiagnosis(params.runId);
  });

  app.get('/v1/runs/:runId/export', async (request) => {
    const params = request.params as { runId: string };
    return getForensicsExport(params.runId);
  });

  app.get('/v1/runs/:runId/autopsy', async (request) => {
    const params = request.params as { runId: string };
    const bundle = await getRunBundle(params.runId);
    if (bundle.diagnosis) return bundle.diagnosis;
    return generateDiagnosis(params.runId);
  });

  app.get('/v1/cases/:caseId/autopsy', async (request) => {
    const params = request.params as { caseId: string };
    const bundle = await getRunBundle(params.caseId);
    if (bundle.diagnosis) return bundle.diagnosis;
    return generateDiagnosis(params.caseId);
  });

  app.get('/v1/cases/:caseId/export', async (request) => {
    const params = request.params as { caseId: string };
    return getForensicsExport(params.caseId);
  });

  return app;
}
