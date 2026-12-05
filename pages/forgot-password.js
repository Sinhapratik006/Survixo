import Link from 'next/link';
import { useState } from 'react';
import { LogoMark } from '../components/Logo';
import Button from '../components/Button';
import Input from '../components/Input';
import { Mail, ArrowLeft, ArrowRight } from 'lucide-react';
import { api } from '../lib/api.js';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [sentMessage, setSentMessage] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post('/api/auth/password/forgot', { email });
      setSentMessage(res.data?.message || 'If an account exists for that email, we have sent a reset link.');
    } catch (err) {
      setError(err.message || 'Could not send the reset email. Please try again.');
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
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">Reset your password</h2>
            <p className="text-slate-600 dark:text-slate-300">
              Enter your account email and we&rsquo;ll send you a link to choose a new password.
            </p>
          </div>

          {error && (
            <div role="alert" className="mb-5 p-3 rounded-xl border border-rose-200 dark:border-rose-900/30 bg-rose-50 dark:bg-rose-900/10 text-sm text-rose-700 dark:text-rose-400">
              {error}
            </div>
          )}

          {sentMessage ? (
            <div role="status" className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/30 bg-emerald-50 dark:bg-emerald-900/10 text-sm text-emerald-800 dark:text-emerald-300">
              {sentMessage} Check your spam folder if it doesn&rsquo;t arrive in a few minutes.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <Input
                label="Email"
                type="email"
                placeholder="you@example.com"
                leftIcon={<Mail className="w-4 h-4" />}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
              <Button type="submit" className="w-full py-3 text-base" disabled={loading}>
                {loading ? 'Sending…' : 'Send reset link'} <ArrowRight className="w-4 h-4" />
              </Button>
            </form>
          )}

          <p className="mt-8 text-center text-sm text-slate-600 dark:text-slate-300">
            Signed up with Google? Use &ldquo;Continue with Google&rdquo; on the sign-in page instead.
          </p>
          <p className="mt-3 text-center">
            <Link href="/login" className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 dark:text-slate-300 hover:underline">
              <ArrowLeft className="w-4 h-4" /> Back to sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
