import type { ApoEvent, ApoRun } from '@apo/shared';

export interface HermesSessionSnapshot {
  session_id: string;
  title?: string;
  agent_id: string;
  profile?: string;
  started_at: string;
  ended_at?: string;
  steps?: Array<{
    id: string;
    parent_id?: string;
    kind: 'decision' | 'tool' | 'memory' | 'message' | 'error';
    status: 'pending' | 'running' | 'completed' | 'failed';
    summary: string;
    payload: Record<string, unknown>;
    timestamp: string;
  }>;
}

export function mapHermesRun(session: HermesSessionSnapshot): ApoRun {
  return {
    id: session.session_id,
    agent_id: session.agent_id,
    agent_name: session.title,
    source: 'hermes-adapter',
    status: session.ended_at ? 'completed' : 'running',
    started_at: session.started_at,
    ended_at: session.ended_at,
    metadata: {
      profile: session.profile ?? 'default'
    }
  };
}

export function mapHermesEvents(session: HermesSessionSnapshot): ApoEvent[] {
  const steps = session.steps ?? [];

  const startEvent: ApoEvent = {
    id: `${session.session_id}:run:start`,
    run_id: session.session_id,
    timestamp: session.started_at,
    agent_id: session.agent_id,
    event_type: 'run.start',
    status: 'running',
    payload: {
      title: session.title,
      profile: session.profile
    },
    metadata: {}
  };

  const bodyEvents = steps.map((step, index): ApoEvent => {
    const eventTypeMap: Record<NonNullable<HermesSessionSnapshot['steps']>[number]['kind'], ApoEvent['event_type']> = {
      decision: 'decision.made',
      tool: 'tool.call',
      memory: 'memory.read',
      message: 'message',
      error: 'error.raised'
    };

    return {
      id: step.id,
      run_id: session.session_id,
      parent_event_id: step.parent_id,
      timestamp: step.timestamp,
      agent_id: session.agent_id,
      event_type: eventTypeMap[step.kind],
      status: step.status,
      reasoning_summary: step.kind === 'decision' ? step.summary : undefined,
      name: step.kind,
      step_index: index,
      payload: step.payload,
      metadata: {
        summary: step.summary
      }
    };
  });

  const tailEvent: ApoEvent = {
    id: `${session.session_id}:run:end`,
    run_id: session.session_id,
    timestamp: session.ended_at ?? new Date().toISOString(),
    agent_id: session.agent_id,
    event_type: 'run.end',
    status: session.ended_at ? 'completed' : 'warning',
    payload: {
      outcome: session.ended_at ? 'finished' : 'still-open'
    },
    metadata: {}
  };

  return [startEvent, ...bodyEvents, tailEvent];
}
