import type { ApoDiagnosisReport, ApoEvent, ApoRun } from '@apo/shared';
import { DiagnosisEngine, NoopDiagnosisProvider, OpenAICompatibleDiagnosisProvider } from '@apo/diagnosis-engine';
import { prisma } from './db';
import { env } from './env';
import { normalizeEvent, normalizeRun } from './security';

function encodeJson(value: unknown): string {
  return JSON.stringify(value ?? {});
}

function decodeJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  return JSON.parse(value) as T;
}

function diagnosisEngine(): DiagnosisEngine {
  if (env.diagnosisBaseUrl && env.diagnosisModel && env.diagnosisCredential) {
    return new DiagnosisEngine(
      new OpenAICompatibleDiagnosisProvider({
        baseUrl: env.diagnosisBaseUrl,
        model: env.diagnosisModel,
        credential: env.diagnosisCredential
      })
    );
  }

  return new DiagnosisEngine(new NoopDiagnosisProvider());
}

function deriveEventFields(event: ApoEvent) {
  const payload = event.payload as Record<string, unknown>;
  const tokenUsage = (payload.token_usage ?? payload) as Record<string, unknown>;

  return {
    toolName: typeof payload.tool_name === 'string' ? payload.tool_name : null,
    memoryKey: typeof payload.memory_key === 'string' ? payload.memory_key : null,
    errorCode: typeof payload.code === 'string' ? payload.code : null,
    costUsd: typeof tokenUsage.cost_usd === 'number' ? tokenUsage.cost_usd : null,
    inputTokens: typeof tokenUsage.input_tokens === 'number' ? tokenUsage.input_tokens : null,
    outputTokens: typeof tokenUsage.output_tokens === 'number' ? tokenUsage.output_tokens : null
  };
}

export async function upsertRun(run: ApoRun): Promise<ApoRun> {
  const normalized = normalizeRun(run);
  await prisma.run.upsert({
    where: { id: normalized.id },
    update: {
      traceId: normalized.trace_id,
      parentRunId: normalized.parent_run_id,
      rootRunId: normalized.root_run_id,
      agentId: normalized.agent_id,
      agentName: normalized.agent_name,
      source: normalized.source,
      status: normalized.status,
      startedAt: new Date(normalized.started_at ?? new Date().toISOString()),
      endedAt: normalized.ended_at ? new Date(normalized.ended_at) : null,
      metadataJson: encodeJson(normalized.metadata)
    },
    create: {
      id: normalized.id,
      traceId: normalized.trace_id,
      parentRunId: normalized.parent_run_id,
      rootRunId: normalized.root_run_id,
      agentId: normalized.agent_id,
      agentName: normalized.agent_name,
      source: normalized.source,
      status: normalized.status,
      startedAt: new Date(normalized.started_at ?? new Date().toISOString()),
      endedAt: normalized.ended_at ? new Date(normalized.ended_at) : null,
      metadataJson: encodeJson(normalized.metadata)
    }
  });

  return normalized;
}

export async function ingestEvents(run: ApoRun | undefined, events: ApoEvent[]) {
  if (events.length === 0) return;

  const fallbackAgentId = run?.agent_id ?? events[0]?.agent_id ?? 'unknown-agent';
  const existingRun = await prisma.run.findUnique({ where: { id: events[0].run_id } });
  const normalizedRun = run
    ? await upsertRun(run)
    : existingRun
      ? toApoRun(existingRun)
      : await upsertRun({
          id: events[0].run_id,
          agent_id: fallbackAgentId,
          source: 'sdk-js',
          status: 'running',
          metadata: {}
        });
  const normalizedEvents = events.map((event) => normalizeEvent(event, fallbackAgentId));

  for (const event of normalizedEvents) {
    const derived = deriveEventFields(event);
    await prisma.event.upsert({
      where: { id: event.id! },
      update: {
        parentEventId: event.parent_event_id,
        rootEventId: event.root_event_id,
        agentId: event.agent_id,
        eventType: event.event_type,
        name: event.name ?? null,
        status: event.status,
        stepIndex: event.step_index ?? null,
        timestamp: new Date(event.timestamp),
        reasoningSummary: event.reasoning_summary ?? null,
        payloadJson: encodeJson(event.payload),
        metadataJson: encodeJson(event.metadata),
        toolName: derived.toolName,
        memoryKey: derived.memoryKey,
        errorCode: derived.errorCode,
        costUsd: derived.costUsd,
        inputTokens: derived.inputTokens,
        outputTokens: derived.outputTokens
      },
      create: {
        id: event.id!,
        runId: event.run_id,
        parentEventId: event.parent_event_id,
        rootEventId: event.root_event_id,
        agentId: event.agent_id,
        eventType: event.event_type,
        name: event.name ?? null,
        status: event.status,
        stepIndex: event.step_index ?? null,
        timestamp: new Date(event.timestamp),
        reasoningSummary: event.reasoning_summary ?? null,
        payloadJson: encodeJson(event.payload),
        metadataJson: encodeJson(event.metadata),
        toolName: derived.toolName,
        memoryKey: derived.memoryKey,
        errorCode: derived.errorCode,
        costUsd: derived.costUsd,
        inputTokens: derived.inputTokens,
        outputTokens: derived.outputTokens
      }
    });
  }

  const latestEvent = normalizedEvents.at(-1);
  const hasRunEnd = normalizedEvents.some((event) => event.event_type === 'run.end');
  const hasError = normalizedEvents.some((event) => event.event_type === 'error.raised' || event.status === 'failed');

  await prisma.run.update({
    where: { id: normalizedRun.id },
    data: {
      status: hasRunEnd ? latestEvent?.status ?? normalizedRun.status : hasError ? 'failed' : normalizedRun.status,
      endedAt: hasRunEnd ? new Date(latestEvent?.timestamp ?? new Date().toISOString()) : undefined
    }
  });

  if (hasRunEnd || hasError) {
    await generateDiagnosis(normalizedRun.id);
  }
}

function toApoRun(row: {
  id: string;
  traceId: string | null;
  parentRunId: string | null;
  rootRunId: string | null;
  agentId: string;
  agentName: string | null;
  source: string;
  status: string;
  startedAt: Date;
  endedAt: Date | null;
  metadataJson: string;
}): ApoRun {
  return {
    id: row.id,
    trace_id: row.traceId ?? undefined,
    parent_run_id: row.parentRunId ?? undefined,
    root_run_id: row.rootRunId ?? undefined,
    agent_id: row.agentId,
    agent_name: row.agentName ?? undefined,
    source: row.source,
    status: row.status as ApoRun['status'],
    started_at: row.startedAt.toISOString(),
    ended_at: row.endedAt?.toISOString(),
    metadata: decodeJson(row.metadataJson, {} as Record<string, unknown>)
  };
}

function toApoEvent(row: {
  id: string;
  runId: string;
  parentEventId: string | null;
  rootEventId: string | null;
  timestamp: Date;
  agentId: string;
  eventType: string;
  name: string | null;
  status: string;
  stepIndex: number | null;
  reasoningSummary: string | null;
  payloadJson: string;
  metadataJson: string;
}): ApoEvent {
  return {
    id: row.id,
    run_id: row.runId,
    parent_event_id: row.parentEventId ?? undefined,
    root_event_id: row.rootEventId ?? undefined,
    timestamp: row.timestamp.toISOString(),
    agent_id: row.agentId,
    event_type: row.eventType as ApoEvent['event_type'],
    name: row.name ?? undefined,
    status: row.status as ApoEvent['status'],
    step_index: row.stepIndex ?? undefined,
    reasoning_summary: row.reasoningSummary ?? undefined,
    payload: decodeJson(row.payloadJson, {} as Record<string, unknown>),
    metadata: decodeJson(row.metadataJson, {} as Record<string, unknown>)
  };
}

export async function getRunBundle(runId: string) {
  const runRow = await prisma.run.findUniqueOrThrow({ where: { id: runId } });
  const eventRows = await prisma.event.findMany({ where: { runId }, orderBy: { timestamp: 'asc' } });
  const diagnosisRow = await prisma.diagnosisReport.findFirst({ where: { runId }, orderBy: { createdAt: 'desc' } });

  return {
    run: toApoRun(runRow),
    events: eventRows.map((row) => toApoEvent(row)),
    diagnosis: diagnosisRow ? decodeJson(diagnosisRow.payloadJson, null as ApoDiagnosisReport | null) : null
  };
}

export async function listRuns() {
  const rows = await prisma.run.findMany({ orderBy: { updatedAt: 'desc' }, take: 50 });
  const result: Array<Record<string, unknown>> = [];

  for (const row of rows) {
    const events = await prisma.event.findMany({ where: { runId: row.id }, orderBy: { timestamp: 'asc' } });
    const diagnosis = await prisma.diagnosisReport.findFirst({ where: { runId: row.id }, orderBy: { createdAt: 'desc' } });

    result.push({
      run: toApoRun(row),
      stats: {
        event_count: events.length,
        tool_calls: events.filter((event) => event.eventType === 'tool.call').length,
        memory_reads: events.filter((event) => event.eventType === 'memory.read').length,
        errors: events.filter((event) => event.eventType === 'error.raised' || event.status === 'failed').length,
        total_cost_usd: events.reduce((sum, event) => sum + (event.costUsd ?? 0), 0),
        total_input_tokens: events.reduce((sum, event) => sum + (event.inputTokens ?? 0), 0),
        total_output_tokens: events.reduce((sum, event) => sum + (event.outputTokens ?? 0), 0)
      },
      diagnosis_summary: diagnosis?.summary ?? null
    });
  }

  return result;
}

export async function generateDiagnosis(runId: string): Promise<ApoDiagnosisReport> {
  const { run, events } = await getRunBundle(runId);
  const report = await diagnosisEngine().generate(run, events);

  await prisma.diagnosisReport.create({
    data: {
      runId,
      status: report.status,
      summary: report.summary,
      payloadJson: encodeJson(report),
      providerName: report.generated_by
    }
  });

  return report;
}

export async function getForensicsExport(caseId: string) {
  const bundle = await getRunBundle(caseId);
  const autopsy = bundle.diagnosis ?? await generateDiagnosis(caseId);

  return {
    case: bundle.run,
    evidence: bundle.events,
    autopsy,
    preventive_rules: autopsy.preventive_rules,
    generated_at: new Date().toISOString()
  };
}
