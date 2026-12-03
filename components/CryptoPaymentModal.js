import React, { useEffect, useRef, useState } from 'react';
import Button from './Button';
import { api } from '../lib/api.js';
import { Check, Copy, Wallet, X, ExternalLink } from 'lucide-react';

/**
 * Pay for a marketplace order with USDC on Base.
 *
 * The server owns the truth: this modal only shows the instructions it was
 * given and asks the server to re-check (it scans the chain, or verifies a
 * pasted tx hash). A browser wallet, if present, can send the exact transfer
 * in one click.
 */

const POLL_MS = 10_000;

function useCountdown(expiresAt) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return 'expired';
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function CopyField({ label, value, mono = true }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <div>
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">{label}</p>
      <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-900/60 px-3 py-2">
        <span className={`flex-1 min-w-0 break-all text-sm text-slate-900 dark:text-white ${mono ? 'font-mono' : ''}`}>{value}</span>
        <button
          type="button"
          onClick={copy}
          className="shrink-0 inline-flex items-center gap-1 text-xs text-brand-600 dark:text-brand-400 hover:underline"
          aria-label={`Copy ${label}`}
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

/** ERC-20 transfer(to, amount) calldata. */
function transferCalldata(to, amountUnits) {
  const addr = to.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const amt = BigInt(amountUnits).toString(16).padStart(64, '0');
  return `0xa9059cbb${addr}${amt}`;
}

async function payWithBrowserWallet(p) {
  const eth = window.ethereum;
  const [from] = await eth.request({ method: 'eth_requestAccounts' });
  const chainIdHex = `0x${p.chainId.toString(16)}`;
  try {
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chainIdHex }] });
  } catch (err) {
    if (err && err.code === 4902) {
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: chainIdHex,
          chainName: p.networkName,
          nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
          rpcUrls: [p.publicRpcUrl],
          blockExplorerUrls: [p.explorerUrl],
        }],
      });
    } else {
      throw err;
    }
  }
  return eth.request({
    method: 'eth_sendTransaction',
    params: [{ from, to: p.tokenAddress, data: transferCalldata(p.receiver, p.amountUnits) }],
  });
}

export default function CryptoPaymentModal({ payment: initial, title, onClose, onPaid }) {
  const [payment, setPayment] = useState(initial);
  const [status, setStatus] = useState(initial.status || 'PENDING');
  const [message, setMessage] = useState(null);
  const [txInput, setTxInput] = useState(initial.txHash || '');
  const [busy, setBusy] = useState(false);
  const [hasWallet, setHasWallet] = useState(false);
  const countdown = useCountdown(payment.expiresAt);
  const paidRef = useRef(false);

  useEffect(() => {
    setHasWallet(typeof window !== 'undefined' && Boolean(window.ethereum));
  }, []);

  const sync = async (txHash) => {
    const { data } = await api.post(`/api/marketplace/orders/${encodeURIComponent(payment.orderId)}/sync`, txHash ? { txHash } : {});
    if (data.payment) setPayment(data.payment);
    setStatus(data.status);
    if (data.paymentMessage) setMessage(data.paymentMessage);
    if (data.status === 'PAID' && !paidRef.current) {
      paidRef.current = true;
      onPaid?.(data);
    }
    return data;
  };

  // Poll while the order is open. With a known tx hash, re-verify it (to
  // count confirmations); otherwise let the server scan the chain.
  useEffect(() => {
    if (status !== 'PENDING') return undefined;
    const t = setInterval(() => {
      sync(txInput && /^0x[0-9a-fA-F]{64}$/.test(txInput.trim()) ? txInput.trim() : undefined).catch(() => {});
    }, POLL_MS);
    return () => clearInterval(t);
  }, [status, txInput, payment.orderId]);

  const handleWallet = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const hash = await payWithBrowserWallet(payment);
      setTxInput(hash);
      setMessage('Transaction sent. Waiting for confirmations…');
      await sync(hash).catch(() => {});
    } catch (err) {
      setMessage(err?.code === 4001 ? 'You cancelled the transaction in your wallet.' : err?.message || 'Wallet payment failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    const hash = txInput.trim();
    if (!hash) return;
    setBusy(true);
    setMessage(null);
    try {
      await sync(hash);
    } catch (err) {
      setMessage(err.message || 'Could not check that transaction.');
    } finally {
      setBusy(false);
    }
  };

  const isOpen = status === 'PENDING' || status === 'CANCELLED';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="usdc-pay-title">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 shadow-xl">
        <div className="flex items-start justify-between gap-3 p-5 border-b border-slate-200 dark:border-navy-700">
          <div className="min-w-0">
            <h2 id="usdc-pay-title" className="text-lg font-semibold text-slate-900 dark:text-white">Pay with USDC</h2>
            {title && <p className="text-sm text-slate-600 dark:text-slate-300 truncate">{title}</p>}
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        {status === 'PAID' ? (
          <div className="p-5 space-y-3">
            <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">Payment confirmed</p>
            <p className="text-sm text-slate-600 dark:text-slate-300">Your key is ready under My purchases.</p>
            {payment.txUrl && (
              <a href={payment.txUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-brand-600 dark:text-brand-400 hover:underline">
                View transaction <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <div className="pt-2"><Button size="sm" onClick={onClose}>Done</Button></div>
          </div>
        ) : status === 'FAILED' ? (
          <div className="p-5 space-y-3">
            <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">Payment received, order not delivered</p>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {message || 'This listing could no longer be delivered. Our team will refund your USDC to the sending address.'}
            </p>
            <div className="pt-2"><Button size="sm" variant="outline" onClick={onClose}>Close</Button></div>
          </div>
        ) : (
          <div className="p-5 space-y-4">
            <div className="rounded-lg border border-amber-300 dark:border-amber-600/50 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
              Send <strong>USDC on {payment.networkName}</strong> only, and the <strong>exact</strong> amount below. The last digits
              identify your order. Other tokens or networks can't be recovered. If your exchange takes a withdrawal fee out of
              the amount, add the fee so exactly this much arrives.
            </div>

            <CopyField label="Amount (USDC)" value={payment.amount} />
            <CopyField label={`Send to (${payment.networkName})`} value={payment.receiver} />

            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>
                {status === 'CANCELLED'
                  ? 'Quote expired. Already paid? Paste the transaction hash below.'
                  : countdown === 'expired'
                    ? 'Quote expired. Still watching for a payment for a few more minutes.'
                    : countdown
                      ? `Quote valid for ${countdown}`
                      : null}
              </span>
              <span>{payment.confirmations} confirmations needed</span>
            </div>

            {hasWallet && status === 'PENDING' && countdown !== 'expired' && (
              <Button variant="secondary" className="w-full" onClick={handleWallet} disabled={busy}>
                <Wallet className="w-4 h-4" /> {busy ? 'Check your wallet…' : 'Pay with browser wallet'}
              </Button>
            )}

            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Already sent it? Transaction hash (optional)</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={txInput}
                  onChange={(e) => setTxInput(e.target.value)}
                  placeholder="0x…"
                  spellCheck={false}
                  className="flex-1 min-w-0 rounded border border-slate-300 dark:border-navy-600 px-3 py-2 font-mono text-xs dark:bg-navy-700/50 focus:outline-none focus:border-brand-500"
                />
                <Button size="sm" variant="outline" onClick={handleVerify} disabled={busy || !txInput.trim()}>
                  Verify
                </Button>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400" role="status" aria-live="polite">
              {message || (isOpen ? 'Waiting for your payment. This page checks automatically; you can also close it and come back from My purchases.' : null)}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
