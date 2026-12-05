import { useState } from 'react';
import { backend, enterDemoMode, supabaseConfigured } from '../lib/backend';
import { Button, Card, Field, Input } from '../ui/components';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup' | 'magic'>('signin');
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const demo = backend.mode === 'demo';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      if (demo) await backend.signInWithPassword(email || 'demo@local', '');
      else if (mode === 'signin') await backend.signInWithPassword(email, password);
      else if (mode === 'signup') {
        const r = await backend.signUp(email, password);
        if (r.needsConfirmation) setMsg({ text: 'Check your email to confirm the account, then sign in.' });
      } else {
        await backend.sendMagicLink(email);
        setMsg({ text: 'A sign-in link has been sent to your email.' });
      }
    } catch (err) {
      setMsg({ text: (err as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[calc(100vh-2rem)] items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" width={96} height={96} className="mb-4 rounded-[20px] shadow-[0_0_40px_rgba(212,175,55,.25)]" />
          <div className="text-xl font-bold tracking-[.06em] text-gold">TD PHOTO</div>
          <div className="mt-1 text-sm text-muted">Photo Archive · Production Reference &amp; Event History</div>
        </div>
        <Card className="p-6">
          {demo ? (
            <form onSubmit={submit} className="space-y-4">
              <p className="text-sm text-muted">
                {supabaseConfigured
                  ? 'Demo mode is on for this tab.'
                  : 'No Supabase project is configured yet, so the app is running as a local demo.'}{' '}
                The archive starts empty — import a few of your own Lightroom JPEG exports to try it. Nothing leaves this browser and everything is cleared on reload.
              </p>
              <Button type="submit" variant="primary" className="w-full">Open demo archive</Button>
            </form>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <Field label="Email"><Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
              {mode !== 'magic' && (
                <Field label="Password">
                  <Input type="password" required minLength={8} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
              )}
              <Button type="submit" variant="primary" className="w-full" disabled={busy}>
                {mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Email me a sign-in link'}
              </Button>
              <div className="flex justify-between text-xs text-muted">
                <button type="button" className="hover:text-text" onClick={() => setMode(mode === 'magic' ? 'signin' : 'magic')}>{mode === 'magic' ? 'Use password' : 'Email link instead'}</button>
                <button type="button" className="hover:text-text" onClick={() => setMode(mode === 'signup' ? 'signin' : 'signup')}>{mode === 'signup' ? 'I have an account' : 'Create account'}</button>
              </div>
            </form>
          )}
          {msg && <p className={`mt-4 text-sm ${msg.error ? 'text-red-300' : 'text-gold'}`}>{msg.text}</p>}
        </Card>
        {!demo && (
          <p className="mt-4 text-center text-xs text-muted">
            Your archive is private: photos are only visible to you after signing in.{' '}
            <button className="underline hover:text-text" onClick={enterDemoMode}>Try demo mode</button>
          </p>
        )}
      </div>
    </div>
  );
}
