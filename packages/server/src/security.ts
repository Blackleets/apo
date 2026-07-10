import { createHash, randomUUID } from 'node:crypto';
import type { ApoEvent, ApoRun } from '@apo/shared';
import { apoEventSchema, redactSecrets, runSchema } from '@apo/shared';
import { prisma } from './db';

export function hashCredential(credential: string): string {
  return createHash('sha256').update(credential).digest('hex');
}

export async function ensureBootstrapKey(credential: string): Promise<void> {
  const keyHash = hashCredential(credential);
  const existing = await prisma.apiKey.findUnique({ where: { keyHash } });
  if (existing) return;

  await prisma.apiKey.create({
    data: {
      label: 'local-bootstrap',
      keyHash
    }
  });
}

export async function validateCredential(credential: string | undefined): Promise<boolean> {
  if (!credential) return false;
  const keyHash = hashCredential(credential);
  const key = await prisma.apiKey.findUnique({ where: { keyHash } });
  if (!key) return false;
  await prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
  return true;
}

export function normalizeRun(input: Partial<ApoRun> & Pick<ApoRun, 'id' | 'agent_id'>): ApoRun {
  return runSchema.parse({
    id: input.id,
    trace_id: input.trace_id,
    parent_run_id: input.parent_run_id,
    root_run_id: input.root_run_id,
    agent_id: input.agent_id,
    agent_name: input.agent_name,
    source: input.source ?? 'sdk-js',
    status: input.status ?? 'running',
    started_at: input.started_at ?? new Date().toISOString(),
    ended_at: input.ended_at,
    metadata: redactSecrets(input.metadata ?? {})
  });
}

export function normalizeEvent(input: ApoEvent, fallbackAgentId: string): ApoEvent {
  return apoEventSchema.parse({
    ...input,
    id: input.id ?? randomUUID(),
    agent_id: input.agent_id ?? fallbackAgentId,
    payload: redactSecrets(input.payload),
    metadata: redactSecrets(input.metadata ?? {})
  });
}
