import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { Layout } from './components/Layout';
import { SessionProvider } from './lib/SessionProvider';
import { useSession } from './lib/session';
import { Bank } from './pages/Bank';
import { CardPage } from './pages/CardPage';
import { Family, Join } from './pages/Family';
import { Home } from './pages/Home';
import { Credits, How } from './pages/Info';
import { Landing } from './pages/Landing';
import { Letter } from './pages/Letter';
import { Practice } from './pages/Practice';
import { Check, OpenCard } from './pages/Public';
import { Start } from './pages/Start';
import { Write } from './pages/Write';
import './styles.css';

export function Private({ children }: { children: ReactNode }) {
  const { ready, active } = useSession();
  const loc = useLocation();
  if (!ready) return <div className="shell">Checking sign-in…</div>;
  if (!active) return <Navigate to={`/start?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}

export function Root() {
  const { ready, active } = useSession();
  if (ready && active) return <Navigate to="/home" replace />;
  return <Landing />;
}

const guarded = (el: ReactNode) => <Private>{el}</Private>;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Root />} />
            <Route path="about" element={<Landing />} />
            <Route path="how" element={<How />} />
            <Route path="credits" element={<Credits />} />
            <Route path="start" element={<Start />} />
            <Route path="check/:code" element={<Check />} />
            <Route path="card/:code" element={<OpenCard />} />
            <Route path="join/:token" element={<Join />} />
            <Route path="home" element={guarded(<Home />)} />
            <Route path="bank" element={guarded(<Bank />)} />
            <Route path="write" element={guarded(<Write />)} />
            <Route path="cards/:id" element={guarded(<CardPage />)} />
            <Route path="family" element={guarded(<Family />)} />
            <Route path="letters/:id" element={guarded(<Letter />)} />
            <Route path="practice" element={guarded(<Practice />)} />
            <Route
              path="*"
              element={
                <div className="shell">
                  <h1>Not found</h1>
                </div>
              }
            />
          </Route>
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  </StrictMode>,
);
