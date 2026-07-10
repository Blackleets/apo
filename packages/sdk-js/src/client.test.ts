import { describe, expect, it } from 'vitest';
import { ApoClient } from './client';

describe('ApoClient', () => {
  it('creates normalized event defaults', () => {
    const client = new ApoClient({ baseUrl: 'http://localhost:4000', credential: 'dev-key', agentId: 'agent-1' });
    const event = client.event({
      run_id: 'run-1',
      event_type: 'run.start',
      status: 'running',
      payload: {}
    });

    expect(event.agent_id).toBe('agent-1');
    expect(event.timestamp).toBeTruthy();
  });
});
