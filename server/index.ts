import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { serve } from '@hono/node-server';
import { generateText } from 'ai';
import { createApp, type Reader, type UserLedger } from './app';
import { LETTER_PROMPT, NOTE_PROMPT, parseReading, ReadingError } from './reading';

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
      const { count } = await db.from('ai_calls').select('id', { count: 'exact', head: true }).gte('created_at', since);
      return count ?? 0;
    },
    async service() {
      const { data } = await db.rpc('ai_calls_today');
      return typeof data === 'number' ? data : Number(data ?? 0);
    },
  };
}

function bedrockReader(): Reader | null {
  const modelId = process.env.BEDROCK_MODEL_ID ?? process.env.AI_MODEL_ID;
  if (!modelId) return null;
  const bedrock = createAmazonBedrock({
    region: process.env.BEDROCK_REGION ?? process.env.AWS_REGION ?? 'us-east-1',
    credentialProvider: fromNodeProviderChain(),
  });
  const model = bedrock(modelId);
  return {
    model: modelId,
    async read({ bytes, mediaType, mode }) {
      let text: string;
      try {
        ({ text } = await generateText({
          model,
          temperature: 0,
          maxOutputTokens: 2000,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', image: bytes, mediaType },
                { type: 'text', text: mode === 'letter' ? LETTER_PROMPT : NOTE_PROMPT },
              ],
            },
          ],
        }));
      } catch (e) {
        console.error('bedrock', (e as Error).name, (e as Error).message);
        throw new ReadingError('READING_UNAVAILABLE', 'The model call failed');
      }
      return parseReading(text);
    },
  };
}

const app = createApp({
  ledgerFor,
  reader: bedrockReader(),
  limits: {
    perUser: Number(process.env.READS_PER_USER_PER_DAY ?? 40),
    service: Number(process.env.READS_PER_DAY ?? 600),
    maxImageBytes: 2_500_000,
  },
});

serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 8787), hostname: process.env.HOST ?? '127.0.0.1' });
