import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/router';
import { LogoMark } from '../components/Logo';
import Button from '../components/Button';
import Input from '../components/Input';
import { Lock, ArrowRight } from 'lucide-react';
import { api } from '../lib/api.js';

export default function ResetPasswordPage() {
  const router = useRouter();
  const token = typeof router.query.token === 'string' ? router.query.token : '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    if (password.length < 10) { setError('Password must be at least 10 characters.'); return; }
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setLoading(true);
    try {
      await api.post('/api/auth/password/reset', { token, password });
      setDone(true);
    } catch (err) {
      setError(err.message || 'Could not reset your password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen relative overflow-hidden">
      <div className="flex items-center justify-center min-h-screen px-4">
        <div className="max-w-md w-full">
          <div className="text-center mb-10">
            <div className="flex justify-center mb-5"><LogoMark size={56} /></div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">Choose a new password</h2>
          </div>

          {error && (
            <div role="alert" className="mb-5 p-3 rounded-xl border border-rose-200 dark:border-rose-900/30 bg-rose-50 dark:bg-rose-900/10 text-sm text-rose-700 dark:text-rose-400">
              {error}
            </div>
          )}

          {done ? (
            <div className="space-y-6">
              <div role="status" className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/30 bg-emerald-50 dark:bg-emerald-900/10 text-sm text-emerald-800 dark:text-emerald-300">
                Your password has been changed and you have been signed out on all devices. Sign in with your new password.
              </div>
              <Button className="w-full py-3 text-base" onClick={() => router.push('/login')}>
                Sign in <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          ) : router.isReady && !token ? (
            <p className="text-center text-sm text-slate-600 dark:text-slate-300">
              This page needs the link from your reset email.{' '}
              <Link href="/forgot-password" className="font-medium underline">Request a new link</Link>.
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <Input
                label="New password"
                type="password"
                placeholder="At least 10 characters"
                leftIcon={<Lock className="w-4 h-4" />}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="new-password"
              />
              <Input
                label="Confirm new password"
                type="password"
                placeholder="Repeat it"
                leftIcon={<Lock className="w-4 h-4" />}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                autoComplete="new-password"
              />
              <Button type="submit" className="w-full py-3 text-base" disabled={loading || !token}>
                {loading ? 'Saving…' : 'Set new password'} <ArrowRight className="w-4 h-4" />
              </Button>
              <p className="text-center text-sm">
                <Link href="/forgot-password" className="text-slate-600 dark:text-slate-300 hover:underline">Link expired? Request a new one</Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
