import { LoadError } from '../components/LoadError';
import { useRef, useState } from 'react';
import { InkPad, type InkPadHandle } from '../components/InkPad';
import { measureWriting, type WritingMeasure } from '../core';
import { explain } from '../lib/backend';
import { dateText } from '../lib/cards';
import { addWritingSession, listWritingSessions, type WritingSession } from '../lib/data';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/useLoad';

const SIZES = { small: 22, medium: 34, large: 50 } as const;
const PROMPTS = ['le chat dort sur le mur', 'a new day, a new line', 'bonjour mamie', 'one more line, a little bigger'];

function History({ sessions }: { sessions: WritingSession[] }) {
  const pts = sessions.filter((s) => s.x_height_mm !== null);
  if (pts.length < 2) return <p className="muted">Your record appears here after two sessions.</p>;
  const W = 640;
  const H = 200;
  const pad = 34;
  const maxMm = Math.max(4, ...pts.map((p) => p.x_height_mm ?? 0));
  const x = (i: number) => pad + (i * (W - pad * 2)) / (pts.length - 1);
  const ySize = (v: number) => H - pad - (v / maxMm) * (H - pad * 2);
  const ySteady = (v: number) => H - pad - v * (H - pad * 2);
  const line = (f: (s: WritingSession) => number) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${f(p).toFixed(1)}`).join('');
  return (
    <figure style={{ margin: 0 }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Letter size and steadiness over ${pts.length} sessions`}>
        <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} stroke="#c3d2ea" />
        <path d={line((s) => ySize(s.x_height_mm ?? 0))} fill="none" stroke="#1b2f6b" strokeWidth={2.5} />
        <path d={line((s) => ySteady(s.steadiness ?? 0))} fill="none" stroke="#de5d7c" strokeWidth={2} strokeDasharray="6 5" />
        {pts.map((p, i) => (
          <circle key={p.id} cx={x(i)} cy={ySize(p.x_height_mm ?? 0)} r={3.5} fill={p.guides ? '#1b2f6b' : '#fff'} stroke="#1b2f6b" />
        ))}
        <text x={pad} y={16} fontSize={12} fill="#536077">
          Solid: letter size (mm, filled dots used guide lines). Dashed: steadiness (0 to 1).
        </text>
      </svg>
    </figure>
  );
}

export function Practice() {
  const { db } = useSession();
  const pad = useRef<InkPadHandle>(null);
  const [size, setSize] = useState<keyof typeof SIZES | 'off'>('large');
  const [last, setLast] = useState<WritingMeasure | null>(null);
  const [note, setNote] = useState('');
  const [prompt, setPrompt] = useState(0);
  const { data, reload, error } = useLoad(() => listWritingSessions(db), [db]);
  if (error) return <LoadError error={error} reload={reload} />;
  const xh = size === 'off' ? 0 : SIZES[size];

  return (
    <div className="shell">
      <h1>Practice</h1>
      <p className="lede">
        Large guide lines invite large letters. Write the line below between the lines, as big as feels comfortable.
        Each session adds to a private record of your own writing that only you can see.
      </p>
      <section className="two" style={{ alignItems: 'start' }}>
        <div>
          <p style={{ fontFamily: 'var(--display)', fontSize: '1.4rem', color: 'var(--ink)' }}>“{PROMPTS[prompt % PROMPTS.length]}”</p>
          <div className="pad-wrap">
            <InkPad ref={pad} height={360} guides={xh ? { lineGap: Math.round(xh * 2.6), xHeight: xh, margin: 40 } : null} ariaLabel="Practice surface with guide lines" />
          </div>
          <div className="pad-tools">
            <button
              className="btn"
              onClick={async () => {
                const m = measureWriting(pad.current?.strokes() ?? []);
                if (!m) {
                  setNote('Write the line first.');
                  return;
                }
                try {
                  await addWritingSession(db, { x_height_mm: m.xHeightMm, steadiness: m.steadiness, guides: size !== 'off', stroke_count: m.strokeCount });
                  setLast(m);
                  setNote('');
                  pad.current?.clear();
                  setPrompt(prompt + 1);
                  await reload();
                } catch (e) {
                  setNote(explain(e));
                }
              }}
            >
              Save this session
            </button>
            <button className="btn ghost" onClick={() => pad.current?.clear()}>
              Clear
            </button>
            <label className="row" style={{ margin: 0, fontWeight: 400 }}>
              Guide lines
              <select className="field" style={{ width: 'auto' }} value={size} onChange={(e) => setSize(e.target.value as typeof size)}>
                <option value="large">Large</option>
                <option value="medium">Medium</option>
                <option value="small">Small</option>
                <option value="off">Off</option>
              </select>
            </label>
          </div>
          {last && (
            <p className="say ok">
              Letters about {last.xHeightMm} mm high on this screen, steadiness {last.steadiness.toFixed(2)}.
            </p>
          )}
          {note && <p className="say warn">{note}</p>}
        </div>
        <div>
          <h2>Your record</h2>
          {data && <History sessions={data} />}
          {data && data.length > 0 && <p className="small muted">Last session {dateText(data[data.length - 1].created_at)}.</p>}
          <p className="small muted">
            The two figures describe the ink only: the height of the written lines, and how much the pen path wiggles
            around its smoothed shape. They are not a medical measure. You can show them to your therapist if you want.
          </p>
          <p className="small muted">
            In a randomised placebo-controlled trial at KU Leuven, six weeks of writing training with visual cues
            improved writing size in people with Parkinson's disease (
            <a href="https://lirias.kuleuven.be/bitstream/123456789/525546/1/Manuscript-Amplitude%20training%20for%20micrographia_MovDisord_Lirias%20version.pdf">
              Nackaerts et al., Movement Disorders
            </a>
            ).
          </p>
        </div>
      </section>
    </div>
  );
}
