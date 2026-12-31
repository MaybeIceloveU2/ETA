import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useAppliedTheme, useThemeChoice } from '../lib/theme';
import { fetchSession, logIn, logOut, OFFLINE_TEXT, type Session } from './session';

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

  const signOut = async () => {
    await logOut().catch(() => undefined); // the cookie is cleared or expires either way
    setState({ status: 'signed-out' });
  };

  return (
    <main className="admin">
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
      {state.status === 'signed-in' && <SignedIn session={state.session} onSignOut={signOut} />}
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

function SignedIn({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const isAdmin = session.role === 'admin';
  return (
    <section className="admin__card" aria-labelledby="signed-in-title">
      <header className="admin__sign">
        <h1 id="signed-in-title">Fleet admin</h1>
        <p>Logged in as {session.email}</p>
      </header>
      {isAdmin ? (
        <p>Vehicle and route management will appear here.</p>
      ) : (
        <p role="alert">
          This account can't manage the fleet. Log out and log in with an admin account.
        </p>
      )}
      <button type="button" className="admin__button admin__button--quiet" onClick={onSignOut}>
        Log out
      </button>
    </section>
  );
}
