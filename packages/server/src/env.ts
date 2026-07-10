import * as dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(__dirname, '../../../.env') });

const envSchema = z.object({
  APO_PORT: z.coerce.number().default(4000),
  APO_HOST: z.string().default('127.0.0.1'),
  APO_DATABASE_URL: z.string().default('file:./dev.db'),
  APO_BOOTSTRAP_API_KEY: z.string().default('apo-dev-key'),
  APO_ALLOW_ANON_READS: z.coerce.boolean().default(true),
  APO_DIAGNOSIS_BASE_URL: z.string().optional(),
  APO_DIAGNOSIS_MODEL: z.string().optional(),
  APO_DIAGNOSIS_API_KEY: z.string().optional()
});

const parsed = envSchema.parse(process.env);

export const env = {
  port: parsed.APO_PORT,
  host: parsed.APO_HOST,
  databaseUrl: parsed.APO_DATABASE_URL,
  bootstrapCredential: parsed.APO_BOOTSTRAP_API_KEY,
  allowAnonReads: parsed.APO_ALLOW_ANON_READS,
  diagnosisBaseUrl: parsed.APO_DIAGNOSIS_BASE_URL,
  diagnosisModel: parsed.APO_DIAGNOSIS_MODEL,
  diagnosisCredential: parsed.APO_DIAGNOSIS_API_KEY
};

process.env.DATABASE_URL = env.databaseUrl;
