import { useEffect, useState } from 'react';
import Link from 'next/link';
import Button from './Button';
import { api, formatBalance } from '../lib/api.js';
import { KeyRound, Boxes, BarChart3, MessageSquare } from 'lucide-react';

const shortcuts = [
  { href: '/app/keys', icon: KeyRound, title: 'API keys', desc: 'Create the key your code uses to call any model.' },
  { href: '/models', icon: Boxes, title: 'Models & prices', desc: 'Compare live offers from independent GPU owners.' },
  { href: '/app/usage', icon: BarChart3, title: 'Usage', desc: 'Tokens, latency and cost for every request.' },
  { href: '/app/playground', icon: MessageSquare, title: 'Playground', desc: 'Try a model in the browser before you build.' },
];

/**
 * Top of the buyer page: balance for calling models through the API, plus
 * shortcuts. Open-weights models are served by independent GPU owners.
 */
export default function BuyerOverview() {
  const [balance, setBalance] = useState(null); // null = loading, false = not visible to this role

  useEffect(() => {
    api.get('/api/billing/overview')
      .then((res) => setBalance(res.data))
      .catch(() => setBalance(false));
  }, []);

  return (
    <div className="mb-8 bg-white dark:bg-navy-800/50 rounded-xl p-6 shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Buyer</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 max-w-2xl">
            Call open-weights models served by independent GPU owners with one ApiTradeX key, or buy an API key from a
            seller below.
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">API balance</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 dark:text-white">
            {balance ? formatBalance(balance.balanceUsd) : balance === false ? '—' : '…'}
          </p>
          {balance?.demoBalanceUsd > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">includes {formatBalance(balance.demoBalanceUsd)} demo credit, spent first</p>
          )}
          {balance?.heldUsd > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{formatBalance(balance.heldUsd)} held for requests in progress</p>
          )}
        </div>
      </div>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {shortcuts.map(({ href, icon: Icon, title, desc }) => (
          <Link key={href} href={href} className="block border border-line p-4 hover:border-ink-2 transition-colors">
            <Icon className="w-4 h-4 text-brand-500" />
            <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">{title}</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{desc}</p>
          </Link>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href="/app/billing"><Button size="sm">Add funds</Button></Link>
        <Link href="/app/keys"><Button size="sm" variant="outline">Get an API key</Button></Link>
      </div>
    </div>
  );
}
