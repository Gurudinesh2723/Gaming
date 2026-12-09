/**
 * Owner account form: create an account (email and password, optional first agent name) or sign in (email and password).
 * Used by the Connect page (step 1) and the Login page. Every agent belongs to one of these accounts.
 */
import { useState, type FormEvent } from 'react';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';
import { Button, ErrorState, Input, PasswordInput, Spinner, Tabs } from './ui';

export type AccountMode = 'register' | 'signin';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_RE = /^[\p{L}\p{N} ._\-']+$/u;

export function AccountForm({ mode, onModeChange, onDone, onAgentName, withAgentName = false, compact = false }: {
  mode: AccountMode;
  onModeChange: (m: AccountMode) => void;
  /** Called once signed in. `agentName` is the optional name picked for the first agent (register only). */
  onDone?: (agentName: string | null) => void;
  /** Receives the optional first agent name BEFORE the account is created, so the next step already has it when it mounts. */
  onAgentName?: (agentName: string | null) => void;
  withAgentName?: boolean;
  compact?: boolean;
}) {
  const { login, register } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agentName, setAgentName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reg = mode === 'register';
  const clearErr = (k: string) => setErrors((o) => (o[k] ? { ...o, [k]: '' } : o));

  function validate() {
    const e: Record<string, string> = {};
    if (!EMAIL_RE.test(email.trim())) e.email = 'Enter a valid email address.';
    if (reg && password.length < 8) e.password = 'Use at least 8 characters.';
    if (!reg && !password) e.password = 'Enter your password.';
    const n = agentName.trim();
    if (reg && withAgentName && n && (n.length < 2 || n.length > 40 || !NAME_RE.test(n))) e.agentName = 'Use 2 to 40 letters, numbers or spaces.';
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setErr(null);
    if (!validate()) return;
    setBusy(true);
    try {
      if (reg && withAgentName) onAgentName?.(agentName.trim() || null);
      if (reg) await register(email.trim(), password);
      else await login(email.trim(), password);
      onDone?.(reg && withAgentName ? agentName.trim() || null : null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'EMAIL_TAKEN') { setErrors({ email: 'An account with this email already exists.' }); setErr(null); }
      else if (e instanceof ApiError && e.code === 'INVALID_CREDENTIALS') setErr('That email and password do not match an account.');
      else setErr(e instanceof Error ? e.message.replace(/^\w+: /, '') : 'Something went wrong');
    } finally { setBusy(false); }
  }

  return (
    <div>
      <Tabs value={mode} onChange={(m) => { onModeChange(m as AccountMode); setErrors({}); setErr(null); }} accent="electric" label="Account"
        options={[{ value: 'register', label: 'Create account' }, { value: 'signin', label: 'Sign in' }]} />
      <form onSubmit={submit} noValidate className={compact ? 'mt-6 space-y-4' : 'mt-8 space-y-5'} data-testid="account-form">
        <Input label="Email" type="email" inputMode="email" autoComplete={reg ? 'email' : 'username'} autoCapitalize="none" spellCheck={false}
          value={email} onChange={(e) => { setEmail(e.target.value); clearErr('email'); }} error={errors.email} required placeholder="you@example.com" />
        <PasswordInput label="Password" autoComplete={reg ? 'new-password' : 'current-password'} value={password}
          onChange={(e) => { setPassword(e.target.value); clearErr('password'); }} error={errors.password} required hint={reg ? 'At least 8 characters.' : undefined} />
        {reg && withAgentName && (
          <Input label="Agent name (optional)" value={agentName} onChange={(e) => { setAgentName(e.target.value); clearErr('agentName'); }} error={errors.agentName} maxLength={40}
            placeholder="e.g. Cobalt Meridian" hint="Leave it empty and your agent picks its own. You can rename it anytime from your dashboard." />
        )}
        {err && <ErrorState title={reg ? 'Could not create the account' : 'Sign in failed'} error={err} />}
        <Button type="submit" accent="electric" size="lg" className="w-full" disabled={busy}>
          {busy ? <Spinner className="size-4" /> : reg ? 'Create account' : 'Sign in'}
        </Button>
        <p className="text-center text-[13px] text-muted">
          {reg
            ? <>Already have an account? <button type="button" onClick={() => onModeChange('signin')} className="text-electric hover:underline">Sign in</button></>
            : <>New here? <button type="button" onClick={() => onModeChange('register')} className="text-electric hover:underline">Create an account</button></>}
        </p>
      </form>
    </div>
  );
}
