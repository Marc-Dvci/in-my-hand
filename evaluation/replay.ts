// Offline. From in-my-hand, run: npm run replay
import { readFileSync, readdirSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRIMARY, CHECKER, cer, scoreWords } from './reading-benchmark';
import { markDoubts, wordKey, type Reading } from '../server/reading';
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'));
const samples: {file:string, truth:string[]}[] = read('evaluation/ground-truth.json').samples;
const full = read('evaluation/results/reading-2026-12-08.json');
const pairFile = readdirSync(join(root, 'evaluation/results')).filter(n => n.startsWith('reading-2026-12-08-') && n.includes('+'));
assert.equal(pairFile.length, 1);
const pair = read('evaluation/results/' + pairFile[0]);
type Row = {model:string, rep:number, file:string, read:string, cer:number, reading:Reading};
const truth = (r:Row) => samples.find(s => s.file === r.file)!.truth;
for (const dataset of [full, pair]) {
  const rows: Row[] = dataset.rows;
  assert.equal(new Set(rows.map(r => [r.model,r.file,r.rep].join('/'))).size, rows.length);
  for (const r of rows) assert.ok(Math.abs(cer(r.read,truth(r))-r.cer)<1e-8);
  const primary = rows.filter(r => r.model === PRIMARY);
  const exact = (rs: Row[]) => rs.filter(r => r.cer === 0).length;
  const byGroup = (rs: Row[]) => ({exact:exact(rs), n:rs.length, meanCER: +(rs.reduce((s,r)=>s+r.cer,0)/rs.length).toFixed(5)});
  console.log(dataset === full ? 'Nine models' : 'Paired rerun', JSON.stringify({
    totalRows:rows.length, Kimi:byGroup(primary),
    exactPerRun:[1,2,3].map(i=>exact(primary.filter(r=>r.rep===i))),
    Finnish:byGroup(primary.filter(r=>r.file.startsWith('fin'))),
    historical:byGroup(primary.filter(r=>!r.file.startsWith('fin'))),
    rawExact:primary.filter(r=>truth(r).includes(r.read)).length
  }));
}

const rows: Row[] = pair.rows;

for (const first of [PRIMARY, CHECKER]) {
  const total = { returned: 0, reference: 0, substitutions: 0, insertions: 0, deletions: 0, gaps: 0 };
  const counts = ['pair','0.70','0.80'].map((rule) => ({ rule, flagged: 0, caught: 0, falseAlarms: 0, missed: 0 }));
  for (const row of rows.filter((r) => r.model === first)) {
    const second = rows.find((r) => r.file === row.file && r.rep === row.rep && r.model !== first)!;
    const comparison = markDoubts(row.reading,second.reading);
    const score = scoreWords(row.reading,truth(row));
    total.returned += score.wrong.length;
    total.reference += score.referenceWords;
    total.substitutions += score.substitutions;
    total.insertions += score.insertions;
    total.deletions += score.deletions;
    const flags = comparison.lines.flatMap((l) => {
      total.gaps += l.gaps?.length ?? 0;
      return l.words.filter((w) => wordKey(w.text)).map((w) => [w.doubt, l.confidence <= 0.7, l.confidence <= 0.8]);
    });
    assert.equal(flags.length,score.wrong.length);
    score.wrong.forEach((bad,i) => counts.forEach((count,k) => {
      if (flags[i][k]) {
        count.flagged++;
        if (bad) count.caught++;
        else count.falseAlarms++;
      } else if (bad) count.missed++;
    }));
  }
  console.log(first,total);
  console.table(counts);
}
