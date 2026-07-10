import { randomUUID } from 'node:crypto';
import type { ApoEvent, ApoIngestBatch, ApoRun } from '@apo/shared';
import { apoEventSchema, ingestBatchSchema, redactSecrets, runSchema } from '@apo/shared';

export interface ApoClientConfig {
  baseUrl: string;
  credential: string;
  agentId: string;
  agentName?: string;
  source?: string;
}

export interface ApoEventInput extends Omit<ApoEvent, 'agent_id' | 'timestamp' | 'metadata'> {
  agent_id?: string;
  timestamp?: string;
  metadata?: Record<string, unknown>;
}

export class ApoClient {
  constructor(private readonly config: ApoClientConfig) {}

  private get headers() {
    return {
      'content-type': 'application/json',
      'x-api-key': this.config.credential
    };
  }

  async startRun(input: Pick<ApoRun, 'id'> & Partial<ApoRun>): Promise<ApoRun> {
    const run = runSchema.parse({
      id: input.id,
      agent_id: input.agent_id ?? this.config.agentId,
      agent_name: input.agent_name ?? this.config.agentName,
      source: input.source ?? this.config.source ?? 'sdk-js',
      status: input.status ?? 'running',
      started_at: input.started_at ?? new Date().toISOString(),
      parent_run_id: input.parent_run_id,
      root_run_id: input.root_run_id,
      trace_id: input.trace_id,
      metadata: redactSecrets(input.metadata ?? {})
    });

    const response = await fetch(`${this.config.baseUrl}/v1/runs`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify(run)
    });

    if (!response.ok) {
      throw new Error(`Failed to start run (${response.status})`);
    }

    return (await response.json()) as ApoRun;
  }

  async sendEvents(events: ApoEvent[], run?: ApoRun): Promise<void> {
    const parsedEvents = events.map((event) =>
      apoEventSchema.parse({
        ...event,
        payload: redactSecrets(event.payload),
        metadata: redactSecrets(event.metadata ?? {})
      })
    );

    const payload: ApoIngestBatch = ingestBatchSchema.parse({
      run,
      events: parsedEvents
    });

    const response = await fetch(`${this.config.baseUrl}/v1/events/batch`, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      throw new Error(`Failed to send events (${response.status})`);
    }
  }

  event(partial: ApoEventInput): ApoEvent {
    return apoEventSchema.parse({
      ...partial,
      id: partial.id ?? randomUUID(),
      agent_id: partial.agent_id ?? this.config.agentId,
      timestamp: partial.timestamp ?? new Date().toISOString(),
      metadata: partial.metadata ?? {}
    });
  }

  createEvent(partial: ApoEventInput): ApoEvent {
    return this.event(partial);
  }
}
