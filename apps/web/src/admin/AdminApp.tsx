import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppliedTheme, useThemeChoice } from '../lib/theme';
import { adminRequester } from './adminApi';
import { FeedbackScreen } from './FeedbackScreen';
import { RoutesScreen } from './RoutesScreen';
import {
  fetchSession,
  logIn,
  logOut,
  LOGOUT_FAILED_TEXT,
  OFFLINE_TEXT,
  type Session,
} from './session';
import { VehiclesScreen } from './VehiclesScreen';

type State =
  | { status: 'checking' }
  | { status: 'offline' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; session: Session };

/** The admin area at /admin/: login first, then the fleet and route screens (FR6, FR7). */
export function AdminApp() {
  const [themeChoice] = useThemeChoice();
  useAppliedTheme(themeChoice); // same light/dark as the passenger map; weather falls back to system
  const [state, setState] = useState<State>({ status: 'checking' });

  const check = () => {
    setState({ status: 'checking' });
    fetchSession()
      .then((session) =>
        setState(session ? { status: 'signed-in', session } : { status: 'signed-out' }),
      )
      .catch(() => setState({ status: 'offline' }));
  };
  useEffect(check, []);

  // Show "logged out" only once the server confirmed it: on a shared computer, a session that
  // still lives behind a logged-out screen would let the next person in with a reload
  const signOut = async () => {
    await logOut();
    setState({ status: 'signed-out' });
  };

  // A 401 from an admin call: the session ended (expired, or logged out in another tab)
  const expired = useCallback(() => setState({ status: 'signed-out' }), []);

  return (
    <main className={state.status === 'signed-in' ? 'admin admin--wide' : 'admin'}>
      {state.status === 'checking' && <p className="admin__note">Checking your login…</p>}
      {state.status === 'offline' && (
        <div className="admin__card" role="alert">
          <p>{OFFLINE_TEXT}</p>
          <button type="button" className="admin__button" onClick={check}>
            Try again
          </button>
        </div>
      )}
      {state.status === 'signed-out' && (
        <LoginForm onSignedIn={(session) => setState({ status: 'signed-in', session })} />
      )}
      {state.status === 'signed-in' && (
        <SignedIn session={state.session} onSignOut={signOut} onExpired={expired} />
      )}
    </main>
  );
}

function LoginForm({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => emailRef.current?.focus(), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSending(true);
    setError(null);
    const result = await logIn(String(form.get('email')), String(form.get('password')));
    setSending(false);
    if (result.ok) onSignedIn(result.session);
    else setError(result.message);
  };

  return (
    <form className="admin__card" onSubmit={submit} aria-labelledby="login-title" noValidate>
      <header className="admin__sign">
        <h1 id="login-title">Fleet admin</h1>
        <p>Potsdam Live</p>
      </header>
      <label className="admin__field">
        <span>Email</span>
        <input
          ref={emailRef}
          name="email"
          type="email"
          autoComplete="username"
          required
          aria-describedby={error ? 'login-error' : undefined}
        />
      </label>
      <label className="admin__field">
        <span>Password</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-describedby={error ? 'login-error' : undefined}
        />
      </label>
      <p id="login-error" className="admin__error" role="alert">
        {error}
      </p>
      <button type="submit" className="admin__button" disabled={sending}>
        {sending ? 'Logging in…' : 'Log in'}
      </button>
      <a className="admin__back" href="/">
        Back to the live map
      </a>
    </form>
  );
}

const VIEWS = { vehicles: 'Vehicles', routes: 'Routes', feedback: 'Feedback' } as const;
type View = keyof typeof VIEWS;
const viewFromHash = (): View => {
  const name = window.location.hash.slice(1);
  return name in VIEWS ? (name as View) : 'vehicles';
};

function SignedIn({
  session,
  onSignOut,
  onExpired,
}: {
  session: Session;
  onSignOut: () => Promise<void>;
  onExpired: () => void;
}) {
  const isAdmin = session.role === 'admin';
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(viewFromHash);
  const request = useMemo(() => adminRequester(onExpired), [onExpired]);

  const show = (next: View) => {
    window.history.replaceState(null, '', `#${next}`); // a reload keeps the screen
    setView(next);
  };

  const signOut = async () => {
    setLeaving(true);
    setError(null);
    try {
      await onSignOut(); // unmounts this view on success
    } catch {
      setError(LOGOUT_FAILED_TEXT);
      setLeaving(false);
    }
  };

  const logOutButton = (
    <button
      type="button"
      className="admin__button admin__button--quiet"
      onClick={signOut}
      disabled={leaving}
    >
      {leaving ? 'Logging out…' : 'Log out'}
    </button>
  );

  if (!isAdmin) {
    return (
      <section className="admin__card" aria-labelledby="signed-in-title">
        <header className="admin__sign">
          <h1 id="signed-in-title">Fleet admin</h1>
          <p>Logged in as {session.email}</p>
        </header>
        <p role="alert">
          This account can't manage the fleet. Log out and log in with an admin account.
        </p>
        <p className="admin__error" role="alert">
          {error}
        </p>
        {logOutButton}
      </section>
    );
  }

  return (
    <div className="admin__shell">
      <header className="admin__sign admin__sign--bar">
        <div>
          <h1>Fleet admin</h1>
          <p>Logged in as {session.email}</p>
        </div>
        {logOutButton}
      </header>
      <p className="admin__error admin__error--bar" role="alert">
        {error}
      </p>
      <nav className="admin__nav" aria-label="Admin screens">
        {(Object.keys(VIEWS) as View[]).map((v) => (
          <button
            key={v}
            type="button"
            className="admin__nav-item"
            aria-current={view === v ? 'page' : undefined}
            onClick={() => show(v)}
          >
            {VIEWS[v]}
          </button>
        ))}
        <a className="admin__nav-map" href="/">
          Live map
        </a>
      </nav>
      {view === 'vehicles' && <VehiclesScreen request={request} />}
      {view === 'routes' && <RoutesScreen request={request} />}
      {view === 'feedback' && <FeedbackScreen request={request} />}
    </div>
  );
}
