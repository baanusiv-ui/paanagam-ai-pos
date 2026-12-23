import {showOwnerPreview} from './ownerPreview';
import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createCandidateBrowserClient } from '../supabase-runtime/browser.mjs';
import { OwnerFinance } from './plugins/finance/OwnerFinance';
import { registerPwa } from './pwa-register';
import './supabase-candidate.css';

type Client = ReturnType<typeof createCandidateBrowserClient>;
type Access = { ok: boolean; role?: string; aal?: string };
const verifiedError = 'Authentication or verification failed. Check your credentials or contact the administrator.';

function ExpensesPwa({ client }: { client: Client }) {
  const [signed, setSigned] = useState(false);
  const [revision, setRevision] = useState(0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('Checking session…');
  const [busy, setBusy] = useState(false);
  const [access, setAccess] = useState<Access | null>(null);
  const [factor, setFactor] = useState('');
  const [code, setCode] = useState('');

  const token = useCallback(async () => {
    const r = await client.auth.getSession();
    return r.error ? null : r.data.session?.access_token ?? null;
  }, [client]);

  useEffect(() => {
    let active = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((event: string, session: unknown) => {
      if (!active) return;
      if (event === 'SIGNED_OUT' || !session) {
        setAccess(null);
        setCode('');
        setFactor('');
        setSigned(false);
      } else {
        setSigned(true);
        if (event === 'SIGNED_IN' || event === 'MFA_CHALLENGE_VERIFIED') setRevision((x) => x + 1);
      }
    });
    void (async () => {
      try {
        const r = await client.auth.getSession();
        if (r.error) throw r.error;
        if (active) {
          setSigned(Boolean(r.data.session));
          setMessage('');
        }
      } catch {
        if (active) setMessage(verifiedError);
      }
    })();
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [client]);

  useEffect(() => {
    let alive = true;
    setAccess(null);
    if (!signed) return;
    void (async () => {
      try {
        const t = await token();
        if (!t) return;
        const r = await fetch('/api/candidate/session', { cache: 'no-store', credentials: 'omit', headers: { Authorization: 'Bearer ' + t } });
        const v = (await r.json()) as Access;
        if (alive) setAccess(r.ok && v.ok ? v : { ok: false });
      } catch {
        if (alive) setAccess({ ok: false });
      }
    })();
    return () => {
      alive = false;
    };
  }, [signed, revision, token]);

  const action = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch {
      setMessage(verifiedError);
    } finally {
      setBusy(false);
    }
  };

  const login = (e: React.FormEvent) => {
    e.preventDefault();
    void action(async () => {
      const r = await client.auth.signInWithPassword({ email: email.trim(), password });
      setPassword('');
      if (r.error) throw r.error;
    });
  };

  const beginMfa = () =>
    void action(async () => {
      const r = await client.auth.mfa.listFactors();
      if (r.error) throw r.error;
      const verified = r.data.totp.find((f: { status: string; id: string }) => f.status === 'verified');
      if (!verified) throw Error('Existing authenticator required');
      setFactor(verified.id);
    });

  const verifyMfa = (e: React.FormEvent) => {
    e.preventDefault();
    void action(async () => {
      if (!factor || !/^\d{6}$/.test(code)) throw Error('Invalid code');
      const r = await client.auth.mfa.challengeAndVerify({ factorId: factor, code });
      setCode('');
      if (r.error) throw r.error;
      const aal2Token = r.data?.access_token ?? (await token());
      if (!aal2Token) throw Error('Session unavailable');
      const res = await fetch('/api/candidate/session', { cache: 'no-store', credentials: 'omit', headers: { Authorization: 'Bearer ' + aal2Token } });
      const v = (await res.json()) as Access;
      if (!res.ok || !v.ok) throw Error('Authorization failed');
      setFactor('');
      setAccess(v);
    });
  };

  const signout = () =>
    void action(async () => {
      setAccess(null);
      setCode('');
      setFactor('');
      const r = await client.auth.signOut({ scope: 'local' });
      if (r.error) throw r.error;
      setSigned(false);
    });

  if (access?.ok && access.role === 'OWNER' && access.aal === 'aal2') {
    return <OwnerFinance token={token} logout={signout} />;
  }

  return (
    <main className="auth">
      <h1>Paanagam Investments &amp; Expenses</h1>
      <p className="notice">Owner-only pre-opening &amp; operating ledger. Mandatory MFA required.</p>
      {!signed ? (
        <form onSubmit={login}>
          <label>Email<input required autoComplete="username" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Password<input required autoComplete="current-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <button disabled={busy}>Sign in</button>
        </form>
      ) : (
        <>
          <button disabled={busy} onClick={signout}>Sign out</button>
          <button disabled={busy} onClick={beginMfa}>Verify existing authenticator</button>
          {factor && (
            <form onSubmit={verifyMfa}>
              <label>Six-digit authenticator code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} /></label>
              <button disabled={busy}>Verify MFA</button>
            </form>
          )}
          <p>Verify your authenticator to access Investments &amp; Expenses.</p>
        </>
      )}
      <p role="status">{message}</p>
    </main>
  );
}

registerPwa('/expenses');
const root = createRoot(document.getElementById('root')!);
void (async () => {
  try {
    const response = await fetch('/api/candidate/config', { cache: 'no-store', credentials: 'omit' });
    const cfg = await response.json();
    if (!response.ok) throw Error('Configuration unavailable');
    if(cfg.googleOwnerClientId){
      root.render(<main className="auth"><h1>Expenses unavailable in owner preview</h1><a href="/supabase-candidate.html">Owner dashboard</a></main>);
      return;
    }
    if(cfg.ownerPreview===true) showOwnerPreview();
    const client = createCandidateBrowserClient(cfg.publishableKey, sessionStorage);
    root.render(<ExpensesPwa client={client} />);
  } catch {
    root.render(<main className="auth"><h1>Paanagam Investments &amp; Expenses</h1><p>Service unavailable.</p></main>);
  }
})();
