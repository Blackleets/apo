import { buildApp } from './app';
import { env } from './env';
import { prisma } from './db';
import { ensureBootstrapKey } from './security';

const app = await buildApp();
await ensureBootstrapKey(env.bootstrapCredential);

const stop = async () => {
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
};

process.on('SIGINT', stop);
process.on('SIGTERM', stop);

await app.listen({ host: env.host, port: env.port });
