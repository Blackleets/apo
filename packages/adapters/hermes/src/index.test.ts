import { describe, expect, it } from 'vitest';
import { mapHermesEvents, mapHermesRun } from './index';

describe('Hermes adapter', () => {
  it('maps session snapshot into APO run + events', () => {
    const session = {
      session_id: 'session-1',
      agent_id: 'hermes-agent',
      started_at: new Date().toISOString(),
      steps: [
        {
          id: 'step-1',
          kind: 'tool' as const,
          status: 'completed' as const,
          summary: 'Ran search_files',
          payload: { tool_name: 'search_files', useful: true },
          timestamp: new Date().toISOString()
        }
      ]
    };

    expect(mapHermesRun(session).id).toBe('session-1');
    expect(mapHermesEvents(session)).toHaveLength(3);
  });
});
