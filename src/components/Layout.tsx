import { NavLink, Outlet, useNavigate } from 'react-router';
import { useSession } from '../lib/session';

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M4 26 C9 26 9 8 14 8 C18 8 15 24 19 24 C23 24 22 12 28 10" fill="none" stroke="#1b2f6b" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M3 29 H29" stroke="#de5d7c" strokeWidth="1.6" />
    </svg>
  );
}

export function Layout() {
  const { identities, active, setActive, signOutAll } = useSession();
  const navigate = useNavigate();
  return (
    <>
      <a className="visually-hidden" href="#main">
        Skip to content
      </a>
      <header className="top">
        <div className="shell">
          <NavLink to="/" className="brand">
            <Logo /> In My Hand
          </NavLink>
          <nav className="nav" aria-label="Main">
            {active ? (
              <>
                <NavLink to="/home">Home</NavLink>
                <NavLink to="/write">Write</NavLink>
                <NavLink to="/bank">My hand</NavLink>
                <NavLink to="/family">Family</NavLink>
                <NavLink to="/practice">Practice</NavLink>
              </>
            ) : (
              <>
                <NavLink to="/how">How it works</NavLink>
                <NavLink to="/start">Start</NavLink>
              </>
            )}
          </nav>
          {active && (
            <div className="who">
              {identities.length > 1 ? (
                <label className="row" style={{ margin: 0, fontWeight: 400 }}>
                  <span>Signed in as</span>
                  <select
                    value={active.key}
                    onChange={(e) => {
                      setActive(e.target.value);
                      navigate('/home');
                    }}
                  >
                    {identities.map((i) => (
                      <option key={i.key} value={i.key}>
                        {i.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="muted">{active.name}</span>
              )}
              <button
                className="btn quiet"
                onClick={async () => {
                  await signOutAll();
                  navigate('/');
                }}
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>
      <main id="main">
        <Outlet />
      </main>
      <footer className="foot">
        <div className="shell row" style={{ justifyContent: 'space-between' }}>
          <span>In My Hand. Write with the hand you have. Your family reads the hand you had.</span>
          <span className="row">
            <NavLink to="/how">How it works</NavLink>
            <NavLink to="/credits">Credits</NavLink>
          </span>
        </div>
      </footer>
    </>
  );
}
