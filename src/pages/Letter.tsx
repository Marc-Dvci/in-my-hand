import { LoadError } from '../components/LoadError';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { InkPad, type InkPadHandle } from '../components/InkPad';
import { LiftPanel } from '../components/LiftPanel';
import { BANK_SECTIONS, chars, normalizeCapture } from '../core';
import { readHandwriting } from '../lib/api';
import { explain } from '../lib/backend';
import { addTrace, bankCoverage, closureVotes, getHand, getPage, myMemberships, savePageTranscript, type LetterLine, type LetterPage } from '../lib/data';
import { lineBoxes, loadImage } from '../lib/ink';
import { modelNames } from '../lib/names';
import { LETTER_SAMPLES } from '../lib/samples';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/useLoad';

const ALL = BANK_SECTIONS.flatMap((s) => s.chars);

export interface TraceTask {
  ch: string;
  word: string;
  line: number;
  box?: number[];
}

/** For each missing character, the first word of the transcript that contains it. */
function traceTasks(lines: LetterLine[], missing: string[]): TraceTask[] {
  const out: TraceTask[] = [];
  for (const ch of missing) {
    let found: TraceTask | null = null;
    lines.forEach((l, li) => {
      if (found) return;
      const w = l.text.split(/\s+/).find((word) => chars(word).includes(ch));
      if (w) found = { ch, word: w.replace(/[.,;:!?]+$/, ''), line: li + 1, box: l.box };
    });
    if (found) out.push(found);
  }
  return out;
}

/**
 * Crops the part of the photo around one line, enlarged for tracing with a finger. The line is found
 * in the photo's own ink (`lineBoxes`, one band per line read); the model's line box is the fallback.
 */
async function cropLine(page: LetterPage, line: number, lineCount: number, box?: number[], word?: string): Promise<{ src: string; w: number; h: number }> {
  const img = await loadImage(page.image);
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  let src: HTMLCanvasElement | HTMLImageElement = img;
  let [x0, y0, x1, y1] = (box ?? [0, 0, 1, 1]).map((v, i) => v * (i % 2 === 0 ? W : H));
  let padY = (y1 - y0) * 2 + 0.06 * H;
  if (lineCount > 0 && line >= 1 && line <= lineCount) {
    const found = lineBoxes(img, lineCount);
    src = found.canvas;
    [x0, y0, x1, y1] = found.boxes[line - 1];
    padY = (y1 - y0) * 0.35;
    // Around the word to trace, placed by its share of the line's characters: a bigger view to trace on.
    const text = page.transcript?.lines[line - 1]?.text ?? '';
    const at = word ? text.indexOf(word) : -1;
    if (at >= 0 && text.length > 12) {
      const centre = x0 + ((at + word!.length / 2) / text.length) * (x1 - x0);
      const half = Math.max((x1 - x0) * 0.2, (y1 - y0) * 1.6);
      x0 = Math.max(0, centre - half);
      x1 = Math.min(W, centre + half);
    }
  }
  const sx = Math.max(0, x0 - 0.03 * W);
  const sy = Math.max(0, y0 - padY);
  const sw = Math.min(W - sx, x1 - x0 + 0.06 * W);
  const sh = Math.min(H - sy, y1 - y0 + padY * 2);
  const canvas = document.createElement('canvas');
  const k = Math.min(3, 1600 / sw);
  canvas.width = Math.round(sw * k);
  canvas.height = Math.round(sh * k);
  canvas.getContext('2d')!.drawImage(src, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return { src: canvas.toDataURL('image/jpeg', 0.9), w: canvas.width, h: canvas.height };
}

function TraceStage({ page, task, ownerId, onDone }: { page: LetterPage; task: TraceTask; ownerId: string; onDone: (msg: string) => void }) {
  const { db } = useSession();
  const wrap = useRef<HTMLDivElement>(null);
  const pad = useRef<InkPadHandle>(null);
  const [crop, setCrop] = useState<{ src: string; w: number; h: number } | null>(null);
  const [width, setWidth] = useState(700);
  const [baseline, setBaseline] = useState(0.62);
  const [xh, setXh] = useState(0.18);

  useEffect(() => {
    void cropLine(page, task.line, page.transcript?.lines.length ?? 0, task.box, task.word).then(setCrop);
  }, [page, task]);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.getBoundingClientRect().width));
    ro.observe(el);
    return () => ro.disconnect();
    // The stage mounts once the crop is ready: measure it then.
  }, [crop]);
  if (!crop) return <p>Preparing the line…</p>;
  const h = Math.round((width * crop.h) / crop.w);
  const box = { baselineY: baseline * h, xHeight: xh * h };

  return (
    <div className="stack">
      <p>
        Trace the <strong>“{task.ch}”</strong> in <strong>“{task.word}”</strong>, line {task.line}. First move the dark
        line onto the bottom of the letters and the dashed line onto the top of the small letters, then go over the{' '}
        {task.ch} once with your finger.
      </p>
      <div className="trace-stage" ref={wrap} style={{ height: h }}>
        <img src={crop.src} alt={`Line ${task.line} of the old letter`} />
        <div style={{ position: 'absolute', inset: 0 }}>
          <InkPad ref={pad} height={h} box={box} penWidth={2.4} ariaLabel={`Trace the letter ${task.ch} here`} />
        </div>
      </div>
      <div className="two">
        <label style={{ fontWeight: 400 }}>
          Baseline
          <input type="range" min={0.2} max={0.95} step={0.005} value={baseline} onChange={(e) => setBaseline(Number(e.target.value))} style={{ width: '100%' }} />
        </label>
        <label style={{ fontWeight: 400 }}>
          Height of small letters
          <input type="range" min={0.04} max={0.5} step={0.005} value={xh} onChange={(e) => setXh(Number(e.target.value))} style={{ width: '100%' }} />
        </label>
      </div>
      <div className="row">
        <button
          className="btn"
          onClick={async () => {
            const strokes = pad.current?.strokes() ?? [];
            if (strokes.length === 0) return;
            try {
              await addTrace(db, { owner_id: ownerId, page_id: page.id, ch: task.ch, n: normalizeCapture(strokes, { baselineY: box.baselineY, xHeightPx: box.xHeight }) });
              pad.current?.clear();
              onDone(`The “${task.ch}” is waiting for the owner's approval.`);
            } catch (e) {
              onDone(explain(e));
            }
          }}
        >
          Send this letter
        </button>
        <button className="btn ghost" onClick={() => pad.current?.clear()}>
          Start again
        </button>
      </div>
    </div>
  );
}

export function Letter() {
  const { id } = useParams();
  const { active, db } = useSession();
  const me = active!.userId;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [task, setTask] = useState<TraceTask | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  const { data, loading, error, reload } = useLoad(async () => {
    const page = await getPage(db, Number(id));
    if (!page) return null;
    const [coverage, votes, hand, memberships] = await Promise.all([bankCoverage(db, page.owner_id), closureVotes(db, page.owner_id), getHand(db, page.owner_id), myMemberships(db, me)]);
    const role = page.owner_id === me ? 'owner' : memberships.find((m) => m.owner_id === page.owner_id)?.role ?? null;
    return { page, coverage, closed: votes.length >= 2, name: hand?.display_name ?? 'the owner', joined: hand?.joined ?? false, role };
  }, [db, id, me]);

  const tasks = useMemo(() => {
    if (!data?.page.transcript) return [];
    const missing = ALL.filter((c) => !(data.coverage[c] > 0));
    return traceTasks(data.page.transcript.lines, missing);
  }, [data]);

  if (error) return <LoadError error={error} reload={reload} />;
  if (!data) return <div className="shell">{loading ? 'Loading…' : error || 'This letter does not exist, or it is not yours to see.'}</div>;
  const { page, name, closed, role, joined } = data;
  const sample = LETTER_SAMPLES.find((x) => x.title === page.title);
  const canEdit = role === 'owner' || page.added_by === active!.userId;

  /** Saves typed lines as the reading: one entry per written line. */
  async function saveLines(text: string, model?: string) {
    const typed = text.split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
    const old = page.transcript?.lines ?? [];
    await savePageTranscript(db, page.id, {
      lines: typed.map((t, i) => ({ text: t, words: t.split(/\s+/).map((w) => ({ text: w })), confidence: 1, box: old.length === typed.length ? old[i]?.box : undefined })),
      model: model ?? page.transcript?.model,
    });
    await reload();
  }
  const lines = page.transcript?.lines ?? [];
  const q = query.trim().toLowerCase();

  async function read() {
    setBusy(true);
    setNote('');
    try {
      const res = await readHandwriting(active!.key, page.image, 'letter');
      if (!res.ok) return setNote(res.message);
      if (!res.lines.length) return setNote('No lines found. Try a clearer photo.');
      await savePageTranscript(db, page.id, {
        lines: res.lines.map((l) => ({ text: l.text, words: l.words.map((w) => ({ text: w.text })), confidence: l.confidence, box: l.box })),
        model: res.model,
      });
      await reload();
      if (res.checked === false) setNote('Only one reader answered. Compare every line with the photo.');
    } catch (e) {
      setNote(explain(e));
    } finally { setBusy(false); }
  }

  return (
    <div className="shell">
      <p className="muted small">
        <Link to={`/family?hand=${page.owner_id}`}>{name}'s family</Link> / old letters
      </p>
      <h1>{page.title || 'An old letter'}</h1>
      <section className="two" style={{ alignItems: 'start' }}>
        <div>
          <img src={page.image} alt={`Photo of an old letter written by ${name}`} style={{ borderRadius: 8, border: '1px solid var(--rule)' }} />
        </div>
        <div>
          {editing !== null ? (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                setBusy(true);
                void saveLines(editing)
                  .then(() => setEditing(null))
                  .catch((err) => setNote(explain(err)))
                  .finally(() => setBusy(false));
              }}
            >
              <label htmlFor="lines">One line of the letter per line, as written</label>
              <textarea id="lines" rows={Math.min(30, Math.max(6, editing.split('\n').length + 1))} value={editing} onChange={(e) => setEditing(e.target.value)} />
              <div className="row">
                <button className="btn" disabled={busy}>Save the reading</button>
                <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </form>
          ) : lines.length === 0 ? (
            <>
              <p>Reading sends the photo to Amazon Bedrock and saves a searchable transcript for the family. You can correct every line after.</p>
              {canEdit ? (
                <div className="row">
                  <button className="btn" onClick={read} disabled={busy}>
                    {busy ? 'Reading…' : 'Read this letter'}
                  </button>
                  {sample ? (
                    <button className="btn ghost" disabled={busy} onClick={() => void saveLines(sample.lines.join('\n'), 'published transcription')}>
                      Use the published transcription
                    </button>
                  ) : (
                    <button className="btn ghost" disabled={busy} onClick={() => setEditing('')}>
                      Type the lines
                    </button>
                  )}
                </div>
              ) : (
                <p>The owner or uploader can request a reading.</p>
              )}
            </>
          ) : (
            <>
              <label htmlFor="q">Search the letter</label>
              <input id="q" type="text" value={query} onChange={(e) => setQuery(e.target.value)} />
              <ol style={{ paddingLeft: 26, marginTop: 14 }}>
                {lines.map((l, i) => (
                  <li key={i} style={{ background: q && l.text.toLowerCase().includes(q) ? '#fff4dd' : undefined }}>
                    {l.text}
                  </li>
                ))}
              </ol>
              {page.transcript?.model && page.transcript.model !== 'published transcription' && <p className="small muted">Read on Amazon Bedrock by {modelNames(page.transcript.model)}.</p>}
              {page.transcript?.model === 'published transcription' && <p className="small muted">From the archive’s published transcription.</p>}
              {canEdit && (
                <button className="btn quiet" onClick={() => setEditing(lines.map((l) => l.text).join('\n'))}>
                  Correct the reading
                </button>
              )}
            </>
          )}
          {note && <p className="say warn">{note}</p>}
        </div>
      </section>

      {lines.length > 0 && editing === null && !closed && (role === 'owner' || role === 'family') && (
        <LiftPanel key={page.transcript ? JSON.stringify(lines.map((l) => l.text)) : 'none'} page={page} ownerName={name} isOwner={role === 'owner'} joined={joined} onSaved={() => void reload()} />
      )}

      {lines.length > 0 && !closed && (role === 'owner' || role === 'family') && (
        <section>
          <h2>Trace a letter by hand</h2>
          <p className="muted">For a character the letter writes too rarely to find, go over it with your finger.</p>
          {tasks.length === 0 ? (
            <p className="muted">This letter has no character the hand is missing.</p>
          ) : (
            <div className="row">
              {tasks.map((t) => (
                <button key={t.ch} className={`btn ${task?.ch === t.ch ? '' : 'ghost'}`} onClick={() => setTask(t)}>
                  {t.ch} in “{t.word}”
                </button>
              ))}
            </div>
          )}
          {task && (
            <div style={{ marginTop: 20 }}>
              <TraceStage
                page={page}
                task={task}
                ownerId={page.owner_id}
                onDone={(m) => {
                  setNote(m);
                  setTask(null);
                }}
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
