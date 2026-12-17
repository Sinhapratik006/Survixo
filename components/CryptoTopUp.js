import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import Button from './Button';
import Input from './Input';
import { api, formatUsd } from '../lib/api.js';

function CopyRow({ label, value, suffix = '' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable: the value is selectable */ }
  };
  return (
    <div>
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <div className="mt-1 flex items-center gap-2 border border-line px-2 py-1.5">
        <code className="flex-1 min-w-0 break-all font-mono text-sm text-slate-900 dark:text-white">{value}{suffix}</code>
        <button type="button" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`} className="shrink-0 inline-flex items-center gap-1 text-xs text-brand-500 hover:underline">
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

/** Wallet details for an open crypto top-up, and the form that confirms the transfer. */
export default function CryptoTopUp({ payment, onPaid, onBack }) {
  const [txId, setTxId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const confirm = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { topUp } = (await api.post('/api/billing/topups/crypto/confirm', { txId: txId.trim() })).data;
      onPaid(topUp);
    } catch (err) {
      setError(err.message || 'Could not check this transfer. Please try again.');
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 max-w-xl space-y-4">
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1 basis-64 space-y-3">
          <p className="text-sm text-slate-900 dark:text-white">
            1. Send <strong>{payment.asset}</strong> on the <strong>{payment.network}</strong> network.
          </p>
          <CopyRow label="Exact amount" value={payment.amount} suffix={` ${payment.asset}`} />
          <CopyRow label="Wallet address" value={payment.address} />
        </div>
        {payment.qr && (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={payment.qr} alt="QR code for the wallet address" className="w-36 h-auto" />
        )}
      </div>
      <p className="text-xs text-amber-700 dark:text-amber-300">
        The wallet must receive exactly this amount: the last digits identify your payment. If your exchange takes its
        fee from the amount, add the fee on top. Other tokens or networks can&rsquo;t be recovered.
      </p>
      <form onSubmit={confirm} className="space-y-3">
        <Input
          label="2. Paste the transaction ID or order ID"
          placeholder="Transaction ID (hash), or your exchange's order or withdrawal ID"
          helper="We find your payment on the blockchain by its exact amount, so an exchange order ID works too."
          value={txId}
          onChange={(e) => setTxId(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          required
        />
        {error && <p className="text-sm text-rose-500" role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>{busy ? 'Checking…' : `Confirm and add ${formatUsd(payment.creditUsd)}`}</Button>
          <Button variant="outline" onClick={onBack} disabled={busy}>Change amount</Button>
        </div>
      </form>
    </div>
  );
}
