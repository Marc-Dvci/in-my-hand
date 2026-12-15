import { createClient } from '@aws-amplifygen3/backend-client-js';
import { getTokenProvider } from '@aws/bedrock-token-generator';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { serve } from '@hono/node-server';
import { createApp, type UserLedger } from './app';
import { chatReader, mantleUrl, pairedReader } from './mantle';

const backendUrl = process.env.AMPLIFY_BACKEND_URL ?? '';
const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '';

/** Every database call is made with the caller's own token, so row level security applies. */
function ledgerFor(jwt: string): UserLedger {
  const db = createClient(backendUrl, publishableKey, { webTokenProvider: () => jwt });
  const since = new Date(new Date().toISOString().slice(0, 10)).toISOString();
  return {
    async record(kind) {
      const { error, status } = await db.from('ai_calls').insert({ kind });
      return error ? { ok: false, status: status || 401 } : { ok: true };
    },
    async mine() {
      const { count, error } = await db.from('ai_calls').select('id', { count: 'exact', head: true }).gte('created_at', since);
      if (error || count == null) throw new Error('Read count unavailable');
      return count;
    },
    async service() {
      const { data, error } = await db.rpc('ai_calls_today');
      if (error || data == null || !Number.isSafeInteger(Number(data))) throw new Error('Service count unavailable');
      return Number(data);
    },
  };
}

// The Bedrock integration sets BEDROCK_REGION; the model is the app's choice.
const region = process.env.BEDROCK_REGION ?? process.env.AWS_REGION ?? 'us-east-1';
// Chosen by evaluation/reading-benchmark.ts on handwriting by people with Parkinson's disease
// or essential tremor: the best reader on Bedrock, checked by the second best.
const model = process.env.READER_MODEL ?? 'moonshotai.kimi-k2.5';
const checker = process.env.CHECKER_MODEL ?? 'qwen.qwen3-vl-235b-a22b-instruct';
const apiKey = process.env.BEDROCK_API_KEY;
const mint = getTokenProvider({ credentials: fromNodeProviderChain(), region, expiresInSeconds: 900 });
const token = apiKey ? async () => apiKey : mint;

const app = createApp({
  ledgerFor,
  reader:
    process.env.READER_OFF === '1'
      ? null
      : pairedReader(
          chatReader({ url: mantleUrl(region), model, token }),
          chatReader({ url: mantleUrl(region), model: checker, token }),
        ),
  limits: {
    perUser: Number(process.env.READS_PER_USER_PER_DAY ?? 40),
    service: Number(process.env.READS_PER_DAY ?? 600),
    maxImageBytes: 2_500_000,
  },
});

serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 8787), hostname: process.env.HOST ?? '127.0.0.1' });
