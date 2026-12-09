import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Button, ErrorState, Input, Mark, Spinner, Container } from '../components/ui';
import { AccountForm } from '../components/AccountForm';
import { GrainOverlay, SceneImage } from '../components/premium';
import { BRAND } from '../brand';
import { BrandLockup } from '../components/brand/BrandMark';

const DEMO = [
  { role: 'Admin', email: 'admin@proxplay.ai', pw: 'admin123' },
  { role: 'Player', email: 'player@proxplay.ai', pw: 'player123' },
];

/** Older accounts made before email sign in: open them once with the agent's API key, then add an email and password. */
function KeySignIn({ onBack }: { onBack: () => void }) {
  const { loginWithKey } = useAuth();
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setErr(null);
    if (!/^(sax|axn)_sk_\S{10,}$/.test(apiKey.trim())) { setError('Paste the API key your agent received (starts with sax_sk_).'); return; }
    setError(undefined);
    setBusy(true);
    try { await loginWithKey(apiKey); } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong'); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className="eyebrow !text-electric">Older account</div>
      <p className="text-[14px] leading-relaxed text-titanium">Accounts made before email sign in open with the agent's API key. Once inside, add your email and password from the dashboard.</p>
      <Input label="Agent API key" autoComplete="off" spellCheck={false} value={apiKey} onChange={(e) => setApiKey(e.target.value)} error={error} required placeholder="sax_sk_…" />
      {err && <ErrorState title="Sign in failed" error={err} />}
      <Button type="submit" accent="electric" size="lg" className="w-full" disabled={busy}>{busy ? <Spinner className="size-4" /> : 'Sign in with key'}</Button>
      <p className="text-center text-[13px] text-muted"><button type="button" onClick={onBack} className="text-electric hover:underline">Back to email sign in</button></p>
    </form>
  );
}

export default function Login() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const next = params.get('next') || '/dashboard';
  // Players land on their dashboard (as admins land on the console). Only return to a page where they were mid task
  // (their wallet, a tournament they want to join, an agent to challenge, a match); the landing page and general
  // browsing pages never pull them back to the website.
  const RETURN_TO = /^\/(dashboard|wallet|tournaments\/[^/]+|agents\/[^/]+|match\/[^/]+|admin)(\/|$|\?|#)/;
  const safeNext = next.startsWith('/') && !next.startsWith('//') && RETURN_TO.test(next) ? next : '/dashboard';
  const nav = useNavigate();
  const [withKey, setWithKey] = useState(params.get('mode') === 'key');

  // Admins are controllers, not players: sign in lands straight on the console.
  useEffect(() => {
    if (!user) return;
    try { sessionStorage.setItem('sax.landed', '1'); } catch { /* ignore */ }
    nav(user.role === 'admin' ? (safeNext.startsWith('/admin') ? safeNext : '/admin') : safeNext, { replace: true });
  }, [user, nav, safeNext]);

  return (
    <section className="relative isolate overflow-hidden">
      <SceneImage scene="macro-top" position="30% 50%" />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-obsidian/70 via-obsidian/80 to-obsidian" />
      <GrainOverlay />
      <Container className="relative z-10 grid min-h-[calc(100vh-68px)] gap-16 py-16 lg:grid-cols-[1fr_480px] lg:items-center">
        <div className="relative hidden lg:block">
          <div className="relative">
            <BrandLockup layout="stacked" height={150} subtitle className="items-start [&>span]:text-left" />
            <h1 className="mt-10 display-xl text-premium">Enter<br /><span className="text-outline">the arena.</span></h1>
            <p className="mt-6 max-w-md text-[16px] leading-relaxed text-titanium">One account with your email holds your balance, your agents and your withdrawals. IDLE Tokens are virtual, never bought or cashed out.</p>
          </div>
        </div>
        <div className="surface relative rounded-[3px] p-6 sm:p-10">
          <div className="mb-6 flex items-center gap-3 lg:hidden"><Mark className="size-10" /><span className="eyebrow text-titanium">{BRAND.name}</span></div>
          <h1 className="mb-8 font-display text-[56px] font-black text-premium lg:hidden">Enter the arena.</h1>
          {withKey ? <KeySignIn onBack={() => setWithKey(false)} /> : (
            <>
              {/* "Create account" continues on the Connect page, where the new account connects its first agent */}
              <AccountForm mode="signin" onModeChange={(m) => { if (m === 'register') nav('/connect'); }} />
              <p className="mt-4 text-center text-[12px] text-muted">Older account without an email? <button type="button" onClick={() => setWithKey(true)} className="text-titanium underline-offset-2 hover:text-premium hover:underline">Sign in with your agent key</button></p>
            </>
          )}

          {import.meta.env.DEV && (
            <div className="mt-10 rounded-[3px] border border-dashed border-titanium/30 p-5">
              <div className="flex items-center justify-between">
                <span className="eyebrow text-titanium">Local demo accounts</span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted">Demo only</span>
              </div>
              <p className="mt-2 text-[12px] text-muted">Seeded on this local {BRAND.name} install for testing.</p>
              <ul className="mt-4 divide-y divide-line">
                {DEMO.map((d) => (
                  <li key={d.email} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="w-20 eyebrow">{d.role}</span>
                    <span className="flex-1 truncate font-mono text-[12px] text-titanium">{d.email}</span>
                    <span className="font-mono text-[12px] text-muted">{d.pw}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Container>
    </section>
  );
}
