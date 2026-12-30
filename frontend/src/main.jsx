import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, request } from './api.js';
import { signInWithWallet } from './wallet.js';
import { Records } from './Records.jsx';
import './styles.css';

const roleNames = { patient: 'Patient', doctor: 'Doctor', emergency_provider: 'Emergency provider' };

function App() {
  // Deliberately memory-only: refreshing the page requires signing in again.
  const [session, setSession] = useState(null);
  const [mode, setMode] = useState('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [health, setHealth] = useState('checking');
  const locked = useRef(false);

  useEffect(() => {
    let active = true;
    const check = () => request('/health').then(() => active && setHealth('connected')).catch(() => active && setHealth('unavailable'));
    check();
    const timer = setInterval(check, 30000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!session) return;
    const remaining = new Date(session.expiresAt).getTime() - Date.now();
    const timer = setTimeout(() => { setSession(null); setNotice('Your session expired. Please sign in again.'); }, Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [session]);

  async function perform(action) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (err) {
      if (err instanceof ApiError && err.status === 401 && session) {
        setSession(null); setError('Your session is no longer valid. Please sign in again.');
      } else setError(err.code === 4001 || err.code === 'ACTION_REJECTED' ? 'Wallet request cancelled. You can try again.' : err.message || 'Something went wrong. Please try again.');
    } finally { locked.current = false; setBusy(false); }
  }

  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    perform(async () => {
      if (mode === 'register') {
        await request('/auth/register', { method: 'POST', body: fields });
        form.reset(); setMode('login'); setNotice('Account created. Sign in with your email and password.');
      } else {
        const result = await request('/auth/login', { method: 'POST', body: fields });
        form.reset(); setSession(result);
      }
    });
  }

  const wallet = () => perform(async () => {
    const result = await signInWithWallet(session?.token);
    if (session) { setSession({ ...session, user: result.user }); setNotice('Your wallet is now linked to this account.'); }
    else setSession(result);
  });

  const logout = () => perform(async () => {
    // Keep the session available on network failure so server revocation can be retried.
    await request('/auth/logout', { method: 'POST', token: session.token });
    setSession(null); setNotice('You have signed out.');
  });

  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="/" aria-label="Asna Health Wallet home"><span className="brand-icon">+</span><span>asna<span className="brand-subtitle">HEALTH WALLET</span></span></a><span className="environment">Local development</span></header>
    <main>
      <div className="feedback" aria-live="polite">{error && <p role="alert" className="alert error">{error}</p>}{notice && <p className="alert success">{notice}</p>}</div>
      {!session ? <div className="welcome-grid">
        <section className="intro"><span className="eyebrow">YOUR HEALTH. YOUR WALLET.</span><h1>A place for your<br /><em>health story.</em></h1><p>Start with your own secure account. Your Health Wallet is taking shape, one step at a time.</p><div className="intro-card"><span className="small-cross">+</span><div><h2>Built around you</h2><p>One account, with email or wallet sign-in.</p></div></div><p className="muted roadmap-note">Coming next: medical records, consent-based sharing, and AI-assisted summaries.</p></section>
        <section className="panel auth-panel" aria-labelledby="auth-title"><span className="eyebrow">WELCOME TO ASNA</span><h2 id="auth-title">{mode === 'login' ? 'Sign in to your wallet' : 'Create your account'}</h2><p className="muted">{mode === 'login' ? 'Your account is the first step.' : 'New accounts are registered as patients.'}</p>
          <form onSubmit={submit} key={mode}><fieldset disabled={busy}>
            {mode === 'register' && <label>Full name<input name="name" autoComplete="name" required maxLength={100} /></label>}
            <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com" /></label>
            <label>Password<input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={12} maxLength={128} aria-describedby="password-help" /></label>
            <p id="password-help" className="field-help">Use 12–128 characters.</p><button className="primary full" type="submit">{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
          </fieldset></form>
          <div className="divider"><span>or</span></div><button className="secondary full" disabled={busy} onClick={wallet}>Continue with MetaMask</button><p className="field-help centered">Sign a message to prove wallet ownership. No transaction or gas fee.</p>
          <p className="switch-mode">{mode === 'login' ? 'New to Asna? ' : 'Already have an account? '}<button className="text-button" disabled={busy} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); setNotice(''); }}>{mode === 'login' ? 'Create account' : 'Sign in'}</button></p>
        </section>
      </div> : <section className="dashboard">
        <div className="dashboard-heading"><div><span className="eyebrow">YOUR WORKSPACE</span><h1>Hello, {session.user.name}.</h1><p className="muted">Your {roleNames[session.user.role]?.toLowerCase() || 'account'} profile is ready.</p></div><button className="secondary" disabled={busy} onClick={logout}>Sign out</button></div>
        <div className="dashboard-grid"><section className="panel"><div className="card-heading"><h2>Account details</h2><span className="badge">{roleNames[session.user.role] || 'Unknown role'}</span></div><dl><dt>Name</dt><dd>{session.user.name}</dd><dt>Email</dt><dd>{session.user.email || 'Wallet-only account'}</dd><dt>Account ID</dt><dd className="mono">{session.user.id}</dd><dt>Member since</dt><dd>{new Date(session.user.createdAt).toLocaleDateString()}</dd></dl><button className="text-button" disabled={busy} onClick={() => perform(async () => { const result = await request('/auth/me', { token: session.token }); setSession({ ...session, user: result.user }); setNotice('Profile refreshed.'); })}>Refresh profile</button></section>
        <section className="panel"><h2>Connected wallet</h2><p className="muted">Use your wallet as another way to sign in to this same account.</p>{session.user.walletAddress ? <><span className="badge">Linked</span><p className="wallet-address mono">{session.user.walletAddress}</p></> : <><p>No wallet linked yet.</p><button className="primary" disabled={busy} onClick={wallet}>Link MetaMask wallet</button></>}<p className="field-help">We never ask for your seed phrase or private key.</p></section></div>
        {session.user.role === 'patient' ? <Records key={session.user.id} token={session.token} onExpired={() => { setSession(null); setError('Your session expired. Please sign in again.'); }} /> : <section className="panel coming-next"><span className="eyebrow">COMING NEXT</span><h2>{session.user.role === 'doctor' ? 'A workspace for consented patient care.' : 'Patient-approved emergency information.'}</h2><p className="muted">Access requests and patient records are not available yet. Your role alone does not grant access to medical information.</p></section>}
        <p className="field-help">For this milestone, refreshing or closing the page signs you out of this browser view.</p>
      </section>}
    </main>
    <footer><span>Asna · Health Wallet</span><span className={`service-status ${health}`}>API {health === 'checking' ? 'checking…' : health === 'connected' ? 'connected' : 'unavailable'}</span></footer>
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
