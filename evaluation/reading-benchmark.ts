/**
 * Which vision model reads impaired handwriting best? Every model reads the same 13 images of
 * real handwriting by people with Parkinson's disease or essential tremor, through the exact
 * reader the app uses (server/mantle.ts), and is scored by character error rate (CER).
 * The app's pair (a reader checked by a second model) is scored on the same readings: how many
 * of the first reader's wrong words the disagreement flags, and how many right words it flags.
 *
 *   AWS_PROFILE=<profile> [DASHSCOPE_API_KEY=<key>] [REPEATS=3] npx tsx evaluation/reading-benchmark.ts
 *
 * Bedrock models run on Amazon Bedrock's OpenAI-compatible endpoint with a short-term token
 * minted from the AWS credentials. With a key, qwen3.8-flash, qwen3-vl-plus and qwen-vl-ocr give a reference point.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getTokenProvider } from '@aws/bedrock-token-generator';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import type { Reader } from '../server/app';
import { chatReader, mantleUrl } from '../server/mantle';
import { markDoubts, wordKey, type Reading } from '../server/reading';

const here = dirname(fileURLToPath(import.meta.url));

export interface Sample {
  file: string;
  truth: string[];
  who: string;
  grade: string;
  source: string;
}

/** Compares what was written with what was read: composed Unicode, plain apostrophes, single spaces. */
export function normalise(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\s+-\s*$/g, '')
    .replace(/\s+([?!:;])/g, '$1')
    .replace(/[.,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  const A = [...a];
  const B = [...b];
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= B.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[B.length];
}

/** Character error rate against the closest accepted reading, capped at 1. */
export function cer(read: string, truths: string[]): number {
  const r = normalise(read);
  return Math.min(1, ...truths.map((t) => levenshtein(r, normalise(t)) / [...normalise(t)].length));
}

/** Word scoring v2. One edit per substitution, insertion or deletion. Standalone punctuation has no word key. */
export function scoreWords(reading: Reading, truths: string[]) {
  const tokens = reading.lines.flatMap((l) => l.words.map((w) => wordKey(w.text))).filter(Boolean);
  return truths.map((truth) => {
    const expected = normalise(truth).split(/\s+/).map(wordKey).filter(Boolean);
    let i = tokens.length, j = expected.length;
    const dp = Array.from({ length: i + 1 }, (_, x) => Array.from({ length: j + 1 }, (_, y) => x + y));
    for (let x = 1; x <= i; x++) {
      for (let y = 1; y <= j; y++) {
        dp[x][y] = Math.min(dp[x-1][y-1] + Number(tokens[x-1] !== expected[y-1]), dp[x-1][y]+1, dp[x][y-1]+1);
      }
    }
    const wrong = tokens.map(() => false);
    let substitutions = 0, insertions = 0, deletions = 0;
    const errors = dp[i][j];
    while (i || j) {
      if (i && j && tokens[i-1] === expected[j-1]) { i--; j--; }
      else if (i && j && dp[i][j] === dp[i-1][j-1]+1) { substitutions++; wrong[--i] = true; j--; }
      else if (i && dp[i][j] === dp[i-1][j]+1) { insertions++; wrong[--i] = true; }
      else { deletions++; j--; }
    }
    return { errors, wrong, substitutions, insertions, deletions, referenceWords: expected.length };
  }).sort((a,b) => a.errors-b.errors)[0];
}

export function wrongWords(reading: Reading, truths: string[]): boolean[] {
  return scoreWords(reading, truths).wrong;
}

interface ModelSpec {
  provider: 'bedrock' | 'alibaba';
  model: string;
}

export const PRIMARY = 'moonshotai.kimi-k2.5';
export const CHECKER = 'qwen.qwen3-vl-235b-a22b-instruct';

const BEDROCK: ModelSpec[] = [
  PRIMARY,
  CHECKER,
  'mistral.mistral-large-3-675b-instruct',
  'google.gemma-3-27b-it',
  'mistral.ministral-3-14b-instruct',
  'nvidia.nemotron-nano-12b-v2',
].map((model) => ({ provider: 'bedrock', model }));

const ALIBABA: ModelSpec[] = ['qwen3.8-flash', 'qwen3-vl-plus', 'qwen-vl-ocr-2025-11-20'].map((model) => ({ provider: 'alibaba', model }));

function readerFor(spec: ModelSpec): Reader {
  if (spec.provider === 'bedrock') {
    const token = getTokenProvider({ credentials: fromNodeProviderChain(), region: 'us-east-1', expiresInSeconds: 900 });
    return chatReader({ url: mantleUrl('us-east-1'), model: spec.model, token, timeoutMs: 120_000 });
  }
  const key = process.env.DASHSCOPE_API_KEY ?? '';
  return chatReader({ url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions', model: spec.model, token: async () => key, timeoutMs: 120_000 });
}

interface Row {
  provider: string;
  model: string;
  rep: number;
  file: string;
  read: string;
  cer: number;
  ms: number;
  error?: string;
  reading?: Reading;
}

async function main(): Promise<void> {
  const gt = JSON.parse(readFileSync(join(here, 'ground-truth.json'), 'utf8')) as { samples: Sample[] };
  const only = process.env.MODELS?.split(',');
  const repeats = Number(process.env.REPEATS ?? 1);
  const specs = [...BEDROCK, ...(process.env.DASHSCOPE_API_KEY ? ALIBABA : [])].filter((s) => !only || only.includes(s.model));
  const rows: Row[] = [];
  for (let rep = 1; rep <= repeats; rep += 1) {
    for (const spec of specs) {
      const reader = readerFor(spec);
      const queue = [...gt.samples];
      const work = async () => {
        for (let s = queue.shift(); s; s = queue.shift()) {
          const bytes = readFileSync(join(here, 'samples', s.file));
          const t0 = Date.now();
          try {
            const reading = await reader.read({ bytes, mediaType: 'image/png', mode: 'note' });
            const read = reading.lines.map((l) => l.text).join(' ');
            rows.push({ provider: spec.provider, model: spec.model, rep, file: s.file, read, cer: cer(read, s.truth), ms: Date.now() - t0, reading });
          } catch (e) {
            rows.push({ provider: spec.provider, model: spec.model, rep, file: s.file, read: '', cer: 1, ms: Date.now() - t0, error: (e as Error).message });
          }
        }
      };
      await Promise.all([work(), work(), work()]);
      const mine = rows.filter((r) => r.model === spec.model && r.rep === rep);
      const mean = mine.reduce((a, r) => a + r.cer, 0) / mine.length;
      console.log(`run ${rep} ${spec.provider.padEnd(8)} ${spec.model.padEnd(40)} CER ${(mean * 100).toFixed(1)}%  exact ${mine.filter((r) => r.cer === 0).length}/${mine.length}`);
    }
  }

  const summary = [...new Set(rows.map((r) => r.model))].map((model) => {
    const mine = rows.filter((r) => r.model === model);
    const ok = mine.filter((r) => !r.error);
    const perRun = [...new Set(mine.map((r) => r.rep))].map((rep) => {
      const run = mine.filter((r) => r.rep === rep);
      return run.reduce((a, r) => a + r.cer, 0) / run.length;
    });
    return {
      provider: mine[0].provider,
      model,
      cer: perRun.reduce((a, b) => a + b, 0) / perRun.length,
      cerRange: [Math.min(...perRun), Math.max(...perRun)],
      exactPerRun: mine.filter((r) => r.cer === 0).length / perRun.length,
      samples: gt.samples.length,
      runs: perRun.length,
      errors: mine.length - ok.length,
      medianMs: ok.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(ok.length / 2)] ?? null,
    };
  });
  summary.sort((a, b) => a.cer - b.cer);

  // The app's pair, in both orders: the first reader's words, flagged where the other read them differently.
  const pairs = [
    [PRIMARY, CHECKER],
    [CHECKER, PRIMARY],
  ].map(([first, second]) => {
    let substitutions = 0, insertions = 0, deletions = 0, referenceWords = 0;
    let wrong = 0;
    let wrongFlagged = 0;
    let right = 0;
    let rightFlagged = 0;
    for (const s of gt.samples) {
      for (let rep = 1; rep <= repeats; rep += 1) {
        const a = rows.find((r) => r.model === first && r.rep === rep && r.file === s.file)?.reading;
        const b = rows.find((r) => r.model === second && r.rep === rep && r.file === s.file)?.reading;
        if (!a || !b) continue;
        const flags = markDoubts(a, b).lines.flatMap((l) => l.words.filter((w) => wordKey(w.text)).map((w) => w.doubt));
        const score = scoreWords(a, s.truth);
        substitutions += score.substitutions;
        insertions += score.insertions;
        deletions += score.deletions;
        referenceWords += score.referenceWords;
        score.wrong.forEach((isWrong, i) => {
          if (isWrong) {
            wrong += 1;
            if (flags[i]) wrongFlagged += 1;
          } else {
            right += 1;
            if (flags[i]) rightFlagged += 1;
          }
        });
      }
    }
    console.log(`pair ${first} checked by ${second}: ${wrongFlagged}/${wrong} wrong words flagged, ${rightFlagged}/${right} right words flagged`);
    return { version: 2, first, second, substitutions, insertions, deletions, referenceWords, wrongWords: wrong, wrongFlagged, rightWords: right, rightFlagged };
  });

  mkdirSync(join(here, 'results'), { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10);
  const name = only ? `reading-${stamp}-${only.join('+').replace(/[^\w.+-]/g, '_')}.json` : `reading-${stamp}.json`;
  writeFileSync(
    join(here, 'results', name),
    JSON.stringify({ date: stamp, repeats, summary, pairs, rows }, null, 2),
  );
  console.log(`written evaluation/results/${name}`);
}

if (process.argv[1] && /reading-benchmark/.test(process.argv[1])) void main();
