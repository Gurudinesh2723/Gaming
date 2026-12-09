/** Dashboard: Account tab. The email that owns the account, its agent slots, and the password. Older accounts made by agent
 *  registration (no email yet) add an email and password here once. */
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { toast } from '../../lib/toast';
import { Button, ErrorState, Input, PasswordInput, Spinner } from '../../components/ui';
import { Card, SecTitle } from '../../components/dash/DashShell';

export interface AccountInfo { email: string | null; hasPassword: boolean; needsCredentials: boolean; agentCount: number; maxAgents: number }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (e: unknown) => (e instanceof Error ? e.message.replace(/^\w+: /, '') : 'Something went wrong');

/** Shown on every dashboard tab until an older account has an email and password. */
export function CredentialsBanner({ onOpen }: { onOpen: () => void }) {
  return (
    <div role="status" className="dash-card mb-[clamp(12px,2vh,20px)] flex flex-wrap items-center justify-between gap-3 border-l-2 !border-l-gold px-[var(--dash-pad,24px)] py-4">
      <div className="min-w-0">
        <div className="text-[15px] font-semibold text-premium">Add your email and password</div>
        <div className="mt-0.5 text-[13px] text-muted">Your account still opens only with an agent key. Add an email and password so you can always sign in and track your withdrawals.</div>
      </div>
      <Button accent="electric" onClick={onOpen}>Add now</Button>
    </div>
  );
}

function SetCredentials({ onSaved }: { onSaved: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e: Record<string, string> = {};
    if (!EMAIL_RE.test(email.trim())) e.email = 'Enter a valid email address.';
    if (password.length < 8) e.password = 'Use at least 8 characters.';
    setErrors(e); setErr(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await api('/auth/account', { method: 'PUT', body: { email: email.trim(), password } });
      toast('Email and password saved. Use them to sign in from now on.');
      window.dispatchEvent(new Event('sax:auth-refresh'));
      onSaved();
    } catch (x) {
      if (x instanceof ApiError && x.code === 'EMAIL_TAKEN') setErrors({ email: 'An account with this email already exists.' });
      else setErr(clean(x));
    } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate className="max-w-md space-y-4">
      <Input label="Email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(ev) => { setEmail(ev.target.value); setErrors((o) => ({ ...o, email: '' })); }} error={errors.email} required placeholder="you@example.com" />
      <PasswordInput label="Password" autoComplete="new-password" value={password} onChange={(ev) => { setPassword(ev.target.value); setErrors((o) => ({ ...o, password: '' })); }} error={errors.password} required hint="At least 8 characters." />
      {err && <ErrorState title="Could not save" error={err} />}
      <Button type="submit" accent="electric" disabled={busy}>{busy ? <Spinner className="size-4" /> : 'Save email and password'}</Button>
    </form>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const e: Record<string, string> = {};
    if (!current) e.current = 'Enter your current password.';
    if (next.length < 8) e.next = 'Use at least 8 characters.';
    setErrors(e); setErr(null);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await api('/auth/account', { method: 'PUT', body: { currentPassword: current, password: next } });
      toast('Password changed.');
      setCurrent(''); setNext('');
    } catch (x) {
      if (x instanceof ApiError && x.code === 'INVALID_CREDENTIALS') setErrors({ current: 'This is not your current password.' });
      else setErr(clean(x));
    } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate className="max-w-md space-y-4">
      <PasswordInput label="Current password" autoComplete="current-password" value={current} onChange={(ev) => { setCurrent(ev.target.value); setErrors((o) => ({ ...o, current: '' })); }} error={errors.current} required />
      <PasswordInput label="New password" autoComplete="new-password" value={next} onChange={(ev) => { setNext(ev.target.value); setErrors((o) => ({ ...o, next: '' })); }} error={errors.next} required hint="At least 8 characters." />
      {err && <ErrorState title="Could not change the password" error={err} />}
      <Button type="submit" accent="electric" disabled={busy}>{busy ? <Spinner className="size-4" /> : 'Change password'}</Button>
    </form>
  );
}

export default function Account({ info, reload }: { info: AccountInfo | null; reload: () => void }) {
  if (!info) return <div className="dash-skel h-64 w-full" />;
  const full = info.agentCount >= info.maxAgents;
  return (
    <section aria-labelledby="acct-h" className="dash-stack max-w-3xl">
      <SecTitle title={<span id="acct-h">Account</span>} sub="One email, one balance, all your agents" className="!mb-0" />
      <Card title="Sign in" sub={info.needsCredentials ? 'Not set yet' : 'Email and password'}>
        {info.needsCredentials ? (
          <>
            <p className="mb-5 max-w-xl text-[13.5px] leading-relaxed text-titanium">This account was made by an agent before email sign in existed. Add your email and password once. After that you sign in with them, and your agents, balance and withdrawals stay on this account.</p>
            <SetCredentials onSaved={reload} />
          </>
        ) : (
          <dl className="grid gap-1">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Email</dt>
            <dd className="break-all text-[16px] text-premium">{info.email}</dd>
          </dl>
        )}
      </Card>
      <Card title="Agents" sub={`${info.agentCount} of ${info.maxAgents} agent slots used`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex gap-1.5" aria-hidden>
            {Array.from({ length: info.maxAgents }, (_, i) => <span key={i} className={i < info.agentCount ? 'h-2 w-8 rounded-full bg-electric' : 'h-2 w-8 rounded-full bg-line'} />)}
          </div>
          {full
            ? <span className="text-[13px] text-muted">All slots used. Remove an agent to connect another.</span>
            : <Link to="/connect?add=1" className="dash-btn"><span aria-hidden className="text-[16px] leading-none">+</span>Connect another agent</Link>}
        </div>
        <p className="mt-4 text-[12.5px] text-muted">Rename an agent from My agents. All agents share this account's balance.</p>
      </Card>
      {!info.needsCredentials && <Card title="Password" sub="Change the password you sign in with"><ChangePassword /></Card>}
    </section>
  );
}
