import Link from 'next/link';
import { useState } from 'react';
import { LogoMark } from '../components/Logo';
import Button from '../components/Button';
import Input from '../components/Input';
import { Mail, Lock, ArrowLeft, ArrowRight, Calendar, PawPrint } from 'lucide-react';
import { api } from '../lib/api.js';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [sentMessage, setSentMessage] = useState(null);
  // Backup reset (date of birth + favourite animal), shown when the server
  // can't send email.
  const [useAnswers, setUseAnswers] = useState(false);
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [favouriteAnimal, setFavouriteAnimal] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [resetDone, setResetDone] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post('/api/auth/password/forgot', { email });
      setSentMessage(res.data?.message || 'If an account exists for that email, we have sent a reset link.');
    } catch (err) {
      if (err.code === 'email_not_configured') {
        setUseAnswers(true);
      } else {
        setError(err.message || 'Could not send the reset email. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRecover = async (e) => {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await api.post('/api/auth/password/recover', { email, dateOfBirth, favouriteAnimal, password });
      setResetDone(true);
    } catch (err) {
      setError(err.message || 'Could not reset your password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  let body;
  if (resetDone) {
    body = (
      <div role="status" className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/30 bg-emerald-50 dark:bg-emerald-900/10 text-sm text-emerald-800 dark:text-emerald-300">
        Your password has been changed and you have been signed out everywhere.{' '}
        <Link href="/login" className="font-medium underline">Sign in with your new password</Link>.
      </div>
    );
  } else if (sentMessage) {
    body = (
      <div role="status" className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/30 bg-emerald-50 dark:bg-emerald-900/10 text-sm text-emerald-800 dark:text-emerald-300">
        {sentMessage} Check your spam folder if it doesn&rsquo;t arrive in a few minutes.
      </div>
    );
  } else if (useAnswers) {
    body = (
      <form onSubmit={handleRecover} className="space-y-5">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          We can&rsquo;t send reset emails right now. Answer the two questions you set when you created your account
          and choose a new password.
        </p>
        <Input
          label="Email"
          type="email"
          leftIcon={<Mail className="w-4 h-4" />}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
        />
        <Input
          label="Date of birth"
          type="date"
          leftIcon={<Calendar className="w-4 h-4" />}
          value={dateOfBirth}
          onChange={(e) => setDateOfBirth(e.target.value)}
          max={new Date().toISOString().slice(0, 10)}
          required
        />
        <Input
          label="Favourite animal"
          placeholder="e.g. tiger"
          leftIcon={<PawPrint className="w-4 h-4" />}
          value={favouriteAnimal}
          onChange={(e) => setFavouriteAnimal(e.target.value)}
          required
          maxLength={40}
          autoComplete="off"
        />
        <Input
          label="New password"
          type="password"
          placeholder="At least 10 characters"
          leftIcon={<Lock className="w-4 h-4" />}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={10}
          autoComplete="new-password"
        />
        <Input
          label="Confirm new password"
          type="password"
          leftIcon={<Lock className="w-4 h-4" />}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
          minLength={10}
          autoComplete="new-password"
        />
        <Button type="submit" className="w-full py-3 text-base" disabled={loading}>
          {loading ? 'Resetting…' : 'Reset password'} <ArrowRight className="w-4 h-4" />
        </Button>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Accounts created before these questions existed don&rsquo;t have answers. If that&rsquo;s you, email{' '}
          <a href="mailto:binaryfounders@gmail.com" className="underline">binaryfounders@gmail.com</a> from your account address.
        </p>
      </form>
    );
  } else {
    body = (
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
    );
  }

  return (
    <div className="min-h-screen relative overflow-hidden">
      <div className="flex items-center justify-center min-h-screen px-4">
        <div className="max-w-md w-full">
          <div className="text-center mb-10">
            <div className="flex justify-center mb-5"><LogoMark size={56} /></div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">Reset your password</h2>
            <p className="text-slate-600 dark:text-slate-300">
              {useAnswers
                ? 'Confirm it’s you with your date of birth and favourite animal.'
                : 'Enter your account email and we’ll send you a link to choose a new password.'}
            </p>
          </div>

          {error && (
            <div role="alert" className="mb-5 p-3 rounded-xl border border-rose-200 dark:border-rose-900/30 bg-rose-50 dark:bg-rose-900/10 text-sm text-rose-700 dark:text-rose-400">
              {error}
            </div>
          )}

          {body}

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
