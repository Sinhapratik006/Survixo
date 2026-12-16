import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import Button from './Button';
import Input from './Input';
import CryptoTopUp from './CryptoTopUp';
import { api, formatUsd } from '../lib/api.js';

const PRESETS = [10, 25, 50, 100];
const SYNC_ATTEMPTS = 12;

/** Top up the API balance by card or USDT. After a card payment, Dodo sends the buyer back with ?topup=<id>. */
export default function AddFunds({ config, onPaid }) {
  const router = useRouter();
  const [amount, setAmount] = useState('25');
  const [busy, setBusy] = useState(''); // '' | 'card' | 'crypto'
  const [crypto, setCrypto] = useState(config.openCrypto);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const paidRef = useRef(onPaid);
  paidRef.current = onPaid;

  const topUpId = router.isReady && typeof router.query.topup === 'string' ? router.query.topup : null;
  useEffect(() => {
    if (!topUpId) return undefined;
    let cancelled = false;
    (async () => {
      setNotice('Confirming your payment…');
      let result = 'Your payment is still processing. Your balance will update once it is confirmed.';
      for (let i = 0; i < SYNC_ATTEMPTS && !cancelled; i++) {
        try {
          const { topUp } = (await api.post(`/api/billing/topups/${encodeURIComponent(topUpId)}/sync`, {})).data;
          if (topUp.status === 'PAID') {
            result = `${formatUsd(topUp.amountUsd)} was added to your balance${topUp.isTest ? ' as test credit' : ''}.`;
            paidRef.current();
            break;
          }
          if (topUp.status === 'REFUNDED') { result = 'This payment was refunded.'; break; }
          if (topUp.status === 'FAILED' || topUp.status === 'CANCELLED') { result = 'The payment did not go through, so nothing was added. You can try again.'; break; }
        } catch (err) {
          if (err.status === 404) { result = 'We could not find this top-up in your current workspace.'; break; }
        }
        await new Promise((r) => setTimeout(r, 2500));
      }
      if (cancelled) return;
      setNotice(result);
      // Dodo adds its own parameters (payment id, email) to the address: drop them all.
      router.replace(router.pathname, undefined, { shallow: true });
    })();
    return () => { cancelled = true; };
  }, [topUpId]);

  const submit = async (e) => {
    e.preventDefault();
    const method = e.nativeEvent.submitter?.value || (config.card ? 'card' : 'crypto');
    setBusy(method);
    setError('');
    setNotice('');
    try {
      const res = await api.post('/api/billing/topups', { amountUsd: Number(amount), method });
      if (method === 'card') {
        window.location.href = res.data.checkoutUrl;
        return;
      }
      setCrypto(res.data.payment);
    } catch (err) {
      setError(err.message || 'Could not start the payment.');
    }
    setBusy('');
  };

  const cryptoPaid = (topUp) => {
    setCrypto(null);
    setNotice(`${formatUsd(topUp.amountUsd)} was added to your balance.`);
    onPaid();
  };

  return (
    <div className="mt-6 border border-line p-4">
      <p className="text-sm font-semibold text-slate-900 dark:text-white">Add funds</p>
      {notice && <p className="mt-2 text-sm text-slate-700 dark:text-slate-200" role="status">{notice}</p>}
      {crypto ? (
        <CryptoTopUp payment={crypto} onPaid={cryptoPaid} onBack={() => setCrypto(null)} />
      ) : (
        <form onSubmit={submit} className="mt-3">
          <div className="flex flex-wrap items-end gap-2">
            {PRESETS.map((p) => (
              <Button key={p} variant={Number(amount) === p ? 'primary' : 'outline'} aria-pressed={Number(amount) === p} onClick={() => setAmount(String(p))}>
                ${p}
              </Button>
            ))}
            <Input
              aria-label="Amount in US dollars"
              type="number"
              min={config.minUsd}
              max={config.maxUsd}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
            {config.card && (
              <Button type="submit" name="method" value="card" disabled={!!busy}>{busy === 'card' ? 'Opening checkout…' : 'Pay by card'}</Button>
            )}
            <Button type="submit" name="method" value="crypto" variant={config.card ? 'outline' : 'primary'} disabled={!!busy}>
              {busy === 'crypto' ? 'Opening…' : 'Pay with crypto'}
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {formatUsd(config.minUsd)} to {formatUsd(config.maxUsd)}. Crypto is USDT on Solana.
            {config.card && ' Cards are handled by Dodo Payments; tax may be added at checkout.'}
            {config.card && config.cardMode !== 'live' && ' Cards are in test mode: no real money is charged, and you get test credit.'}
          </p>
          {error && <p className="mt-2 text-sm text-rose-500" role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}
