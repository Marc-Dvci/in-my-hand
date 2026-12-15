import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { backend, explain } from '../lib/backend';
import { createDemoFamily, type DemoStep } from '../lib/demo';
import { randomToken, useSession } from '../lib/session';

export function Start() {
  const { add, active, ready, identities, setActive } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [steps, setSteps] = useState<DemoStep[]>([]);
  const requested = params.get('next') ?? '';
  const next = /^\/(?![\\/])/.test(requested) ? requested : '/home';
  const existing = identities.find((id) => id.demo && id.key === 'imh-demo-jean');
  const started = useRef(false);

  async function demo() {
    if (existing) { setActive(existing.key); navigate(next, { replace: true }); return; }
    if (started.current || !ready) return;
    started.current = true;
    setBusy(true);
    setError('');
    try {
      const ids = await createDemoFamily(setSteps);
      ids.slice().reverse().forEach((id) => add(id));
      navigate(next, { replace: true });
    } catch (e) {
      started.current = false;
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (params.get('demo') !== '1' || !ready || (active && !existing)) return;
    const start = window.setTimeout(() => void demo(), 0);
    return () => window.clearTimeout(start);
    // Run once when the page opens from the "Try it" link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  async function submit(form: FormData) {
    setBusy(true);
    try { await signIn(form); }
    catch (e) { setError(explain(e)); }
    finally { setBusy(false); }
  }

  async function signIn(form: FormData) {
    setError('');
    const email = String(form.get('email')).trim();
    const password = String(form.get('password'));
    const name = String(form.get('name') ?? '').trim();
    const key = `imh-${randomToken(6)}`;
    const db = backend(key);
    const res =
      mode === 'signup'
        ? await db.auth.signUp.email({ email, password, name: name || email.split('@')[0] })
        : await db.auth.signIn.email({ email, password });
    if (res.error) {
      setError(explain(res.error));
      return;
    }
    if (mode === 'signup' && !res.data?.session) {
      const again = await db.auth.signIn.email({ email, password });
      if (again.error) {
        setError(explain(again.error));
        setBusy(false);
        return;
      }
    }
    const { data } = await db.auth.getSession();
    const user = data.session?.user;
    if (!user) {
      setError('Signing in did not complete. Try again.');
      setBusy(false);
      return;
    }
    add({ key, userId: user.id, email, name: (user as { name?: string }).name || name || email });
    navigate(next);
  }

  return (
    <div className="shell narrow">
      <h1>Start</h1>
      <section>
        <h2>Try it with a demo family</h2>
        <p>
          This fictional family uses three real accounts. Jean uses the sample handwriting of UJI writer W11. His children are Léa and
          Paul. Jean already has a card he approved, a card sealed until his granddaughter's eighteenth birthday, and a
          draft from Léa waiting for him. Switch between them at the top of the page to see what each one can do.
        </p>
        <button className="btn" onClick={demo} disabled={busy || !ready}>
          {busy && steps.length > 0 ? 'Creating the family…' : existing ? 'Resume demo family' : 'Create a demo family'}
        </button>
        {steps.length > 0 && (
          <ol className="progress-steps" aria-live="polite">
            {steps.map((s) => (
              <li key={s.label} className={s.state}>
                {s.label}
              </li>
            ))}
          </ol>
        )}
      </section>
      <hr className="rule" />
      <section>
        <h2>{mode === 'signup' ? 'Keep my own hand' : 'Sign in'}</h2>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          {mode === 'signup' && (
            <div>
              <label htmlFor="name">Your first name</label>
              <input id="name" name="name" type="text" autoComplete="given-name" required />
            </div>
          )}
          <div>
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <div>
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" minLength={10} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required />
            <p className="field-note">At least 10 characters.</p>
          </div>
          <div className="row">
            <button className="btn" disabled={busy || !ready}>
              {mode === 'signup' ? 'Create my account' : 'Sign in'}
            </button>
            <button type="button" className="btn quiet" onClick={() => setMode(mode === 'signup' ? 'signin' : 'signup')}>
              {mode === 'signup' ? 'I already have an account' : 'Create an account instead'}
            </button>
          </div>
        </form>
      </section>
      {error && (
        <p className="say warn" role="alert">
          {error}
        </p>
      )}
      <p className="small muted" style={{ marginTop: 32 }}>
        Joining someone's family? Open the invitation link they sent you. <Link to="/how">How it works</Link>
      </p>
    </div>
  );
}
