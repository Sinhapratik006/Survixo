import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import Card from '../../components/Card';
import Badge from '../../components/ui/badge';
import CryptoPaymentModal from '../../components/CryptoPaymentModal';
import ApiKeyPurchases from '../../components/ApiKeyPurchases';
import BuyerOverview from '../../components/BuyerOverview';
import { api, formatUsd, formatTokens, formatPct } from '../../lib/api.js';
import { cn } from '../../components/lib/cn.js';
import { Eye, EyeOff, Copy, Check, KeyRound, ShoppingBag, CreditCard, Coins, Receipt, X, BadgeCheck } from 'lucide-react';

export default function BuyerMarketplacePage() {
  const router = useRouter();
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [minPrice, setMinPrice] = useState(0);
  const [maxPrice, setMaxPrice] = useState(100000);
  const [sortBy, setSortBy] = useState('newest');
  const [cursor, setCursor] = useState(null);

  const [orders, setOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [revealed, setRevealed] = useState({}); // orderId -> full key
  const [busyOrder, setBusyOrder] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [buyBusy, setBuyBusy] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  // Result of returning from Dodo checkout (?order=<id>):
  // { state: 'checking' | 'paid' | 'failed' | 'refunded' | 'pending', title }
  const [checkoutResult, setCheckoutResult] = useState(null);
  // Which payment rails the server has configured: { card, usdc, usdcNetwork }
  const [payMethods, setPayMethods] = useState({ card: true, usdc: false, usdcNetwork: null });
  const [payMethodsLoaded, setPayMethodsLoaded] = useState(false);
  // Listing the buyer is choosing a payment method for.
  const [methodPicker, setMethodPicker] = useState(null);
  // Open USDC payment: { payment, title }
  const [cryptoPay, setCryptoPay] = useState(null);
  // Listing being bought with an Order No. (manual verification): opens Confirm Payment.
  const [manualBuy, setManualBuy] = useState(null);
  // Bumped when a bought key unlocks, to reload listings (the sold one drops out).
  const [listingsVersion, setListingsVersion] = useState(0);
  const refreshListings = useCallback(() => setListingsVersion((v) => v + 1), []);

  useEffect(() => {
    api.get('/api/marketplace/payment-config')
      .then((res) => {
        const m = res.data.methods;
        if (m) setPayMethods({ card: Boolean(m.card?.configured), usdc: Boolean(m.usdc?.configured), usdcNetwork: m.usdc?.networkName || null });
      })
      .catch(() => {})
      .finally(() => setPayMethodsLoaded(true));
  }, []);

  // Require a session — signed-out visitors go to /login and come back here,
  // instead of seeing an empty marketplace.
  useEffect(() => {
    if (!router.isReady) return;
    let cancelled = false;
    (async () => {
      const goToLogin = () => router.replace(`/login?next=${encodeURIComponent(router.asPath)}`);
      try {
        const res = await api.get('/api/auth/me');
        if (cancelled) return;
        // /api/auth/me answers 200 with { user: null } when signed out,
        // so check the payload rather than relying on a thrown error.
        if (res.data && res.data.user) setCheckingAuth(false);
        else goToLogin();
      } catch (err) {
        if (cancelled) return;
        if (err.status === 401 || err.status === 403) goToLogin();
        else setCheckingAuth(false); // transient failure: let them through
      }
    })();
    return () => { cancelled = true; };
  }, [router.isReady]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!router.isReady) return;
      if (checkingAuth) return;
      setLoading(true);
      try {
        const res = await api.get('/api/marketplace/listings?search=' + encodeURIComponent(search) + '&minPrice=' + minPrice + '&maxPrice=' + maxPrice + '&sort=' + sortBy + (cursor ? '&cursor=' + cursor : ''));
        if (!cancelled) {
          setKeys(res.data.data || []);
          // Handle pagination info if needed
        }
      } catch (e) {
        console.error(e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
  }, [router.isReady, checkingAuth, search, minPrice, maxPrice, sortBy, cursor, listingsVersion]);

  // Load the buyer's own purchases (keys are only revealed from here, after payment).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (checkingAuth) return;
      setOrdersLoading(true);
      try {
        const res = await api.get('/api/marketplace/orders');
        if (!cancelled) setOrders(res.data.data || []);
      } catch (e) {
        // Not signed in / no org — just show nothing.
        if (!cancelled) setOrders([]);
      } finally {
        if (!cancelled) setOrdersLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [checkingAuth]);

  const refreshOrders = async () => {
    try {
      const res = await api.get('/api/marketplace/orders');
      setOrders(res.data.data || []);
    } catch {
      /* keep what we have */
    }
  };

  // Card: server creates the order + Dodo checkout → redirect to Dodo.
  // USDC: server creates the order with an exact amount → show pay modal.
  const startCheckout = async (listing, method) => {
    setMethodPicker(null);
    if (method === 'manual') {
      setManualBuy(listing);
      return;
    }
    setBuyBusy(listing.id);
    try {
      const res = await api.post('/api/marketplace/checkout', { listingId: listing.id, method });
      if (method === 'usdc') {
        setCryptoPay({ payment: res.data.payment, title: listing.title });
        setBuyBusy(null);
        refreshOrders();
      } else {
        window.location.href = res.data.checkoutUrl;
      }
    } catch (err) {
      alert(err.message || 'Could not start checkout');
      setBuyBusy(null);
    }
  };

  // Paying with an Order No. is always available; card / USDC only when configured.
  const handleBuy = (listing) => {
    if (payMethods.usdc || payMethods.card) setMethodPicker(listing);
    else startCheckout(listing, 'manual');
  };

  // "Buy now" on a listing's details page lands here with ?buy=<listing id>.
  useEffect(() => {
    const id = typeof router.query.buy === 'string' ? router.query.buy : null;
    if (!router.isReady || checkingAuth || !payMethodsLoaded || !id) return;
    // Drop it from the address first, so a refresh doesn't reopen checkout.
    router.replace('/buyer/marketplace', undefined, { shallow: true });
    api.get(`/api/marketplace/listings/${encodeURIComponent(id)}`)
      .then(({ data: { listing } }) => {
        if (listing.status === 'ACTIVE' && !listing.isSoldOut) handleBuy(listing);
        else alert('This listing is no longer available.');
      })
      .catch((err) => alert(err.message || 'Could not open this listing'));
  }, [router.isReady, checkingAuth, payMethodsLoaded, router.query.buy]);

  // Back from Dodo with ?order=<id>: ask the server to confirm with Dodo
  // (it never trusts the redirect itself) and poll briefly until settled.
  useEffect(() => {
    if (!router.isReady || checkingAuth) return;
    const orderId = typeof router.query.order === 'string' ? router.query.order : null;
    if (!orderId) return;
    let cancelled = false;
    setCheckoutResult({ state: 'checking' });
    (async () => {
      for (let attempt = 0; attempt < 12 && !cancelled; attempt++) {
        try {
          const { data } = await api.post(`/api/marketplace/orders/${encodeURIComponent(orderId)}/sync`, {});
          if (cancelled) return;
          const title = data.listingTitle;
          if (data.status === 'PAID') {
            setCheckoutResult({ state: 'paid', title });
            refreshOrders();
            break;
          }
          if (data.status === 'FAILED' || data.status === 'CANCELLED') {
            setCheckoutResult({ state: 'failed', title });
            break;
          }
          if (data.status === 'REFUNDED') {
            setCheckoutResult({ state: 'refunded', title });
            break;
          }
        } catch (err) {
          if (err.status === 404) {
            setCheckoutResult({ state: 'failed' });
            break;
          }
        }
        if (attempt === 11) setCheckoutResult({ state: 'pending' });
        await new Promise((r) => setTimeout(r, 2500));
      }
      if (!cancelled) router.replace('/buyer/marketplace', undefined, { shallow: true });
    })();
    return () => { cancelled = true; };
  }, [router.isReady, checkingAuth, router.query.order]);

  // Reveals the full key for a PAID order. The server only returns it when the
  // caller owns the order and its status is PAID.
  const handleReveal = async (orderId) => {
    if (revealed[orderId]) {
      setRevealed((r) => { const n = { ...r }; delete n[orderId]; return n; });
      return;
    }
    setBusyOrder(orderId);
    try {
      const res = await api.get(`/api/marketplace/orders/${orderId}/api-key`);
      setRevealed((r) => ({ ...r, [orderId]: res.data.apiKey }));
    } catch (err) {
      alert(err.message || 'Could not reveal API key');
    } finally {
      setBusyOrder(null);
    }
  };

  const handleCopy = async (orderId, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(orderId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-canvas dark:bg-navy-950 flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-slate-600 dark:text-slate-300">Checking your session…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />

      <div className="py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <BuyerOverview />
          <ApiKeyPurchases buyListing={manualBuy} onCloseBuy={() => setManualBuy(null)} onKeyDelivered={refreshListings} />

          <div className="bg-white dark:bg-navy-800/50 rounded-xl p-6 mb-8 shadow-sm">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-2">
                  Search listings
                </label>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by title or description..."
                  className="w-full rounded border-slate-300 dark:border-navy-600 px-3 py-2 focus:outline-none focus:border-brand-500 dark:bg-navy-700/50 text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-2">
                  Min Price (USD)
                </label>
                <input
                  type="number"
                  value={minPrice}
                  onChange={(e) => setMinPrice(Number(e.target.value))}
                  placeholder="0"
                  className="w-full rounded border-slate-300 dark:border-navy-600 px-3 py-2 focus:outline-none focus:border-brand-500 dark:bg-navy-700/50 text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-2">
                  Max Price (USD)
                </label>
                <input
                  type="number"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(Number(e.target.value))}
                  placeholder="100000"
                  className="w-full rounded border-slate-300 dark:border-navy-600 px-3 py-2 focus:outline-none focus:border-brand-500 dark:bg-navy-700/50 text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-2">
                  Sort by
                </label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="w-full rounded border-slate-300 dark:border-navy-600 px-3 py-2 focus:outline-none focus:border-brand-500 dark:bg-navy-700/50 text-sm"
                >
                  <option value="newest">Newest first</option>
                  <option value="price-low">Price: Low to High</option>
                  <option value="price-high">Price: High to Low</option>
                  <option value="popular">Most Popular</option>
                </select>
              </div>
            </div>

            <div className="mt-6">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-3">
                API Key Listings
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Browse available API key listings. Every key is checked live before it is listed.
              </p>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {loading ? (
              <div className="col-span-full">
                <div className="flex justify-center items-center py-12">
                  <span className="text-slate-600 dark:text-slate-300">Loading keys…</span>
                </div>
              </div>
            ) : keys.length === 0 ? (
              <div className="col-span-full text-center py-12">
                <div className="h-12 w-12 rounded-full bg-slate-100 dark:bg-navy-800/30 flex items-center justify-center mx-auto mb-3">
                  <span className="text-3xl text-slate-600 dark:text-slate-300">••••</span>
                </div>
                <h3 className="text-sm font-medium text-slate-900 dark:text-white">No listings yet</h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  No API key listings are currently available. Check back later or become a seller to create your own listing.
                </p>
              </div>
            ) : keys.map((key) => (
              <div
                key={key.id}
                className="group hover:bg-slate-50/50 dark:hover:bg-navy-700/30 transition-colors rounded-lg border border-slate-200 dark:border-navy-700 overflow-hidden"
              >
                <div className="p-5 flex flex-col">
                  <h3 className="text-base font-medium text-slate-900 dark:text-white truncate">{key.title}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 line-clamp-3">{key.description || 'No description'}</p>
                  {(key.verifiedProvider || key.keysLeft != null) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      {key.verifiedProvider && (
                        <span className="inline-flex items-center gap-1 rounded border border-brand-200 dark:border-brand-500/30 bg-brand-50 dark:bg-brand-500/10 px-1.5 py-0.5 font-medium text-brand-700 dark:text-brand-300">
                          <BadgeCheck className="h-3 w-3" /> Verified provider
                        </span>
                      )}
                      {key.keysLeft != null && <span className="text-slate-600 dark:text-slate-300">{key.keysLeft} key{key.keysLeft === 1 ? '' : 's'} left · one per buyer</span>}
                      {key.deliverRawKey && <span className="text-slate-600 dark:text-slate-300">· real key included</span>}
                    </div>
                  )}
                  <div className="mt-3 flex items-baseline gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {formatUsd(key.priceUsd)}
                    </span>
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      for {formatUsd(key.creditValueUsd)} of API credits
                    </span>
                    <Badge variant={key.status === 'ACTIVE' ? 'default' : 'secondary'} size="sm">
                      {key.status}
                    </Badge>
                  </div>
                </div>
                <div className="p-3 border-t border-slate-200 dark:border-navy-700">
                  <div className="flex items-center justify-between">
                    <Link
                      href={`/marketplace/${key.id}`}
                      className="text-sm text-brand-600 dark:text-brand-400 hover:underline transition-colors"
                    >
                      View Details
                    </Link>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleBuy(key)}
                      disabled={key.status !== 'ACTIVE' || buyBusy === key.id}
                    >
                      {buyBusy === key.id ? 'Redirecting…' : 'Buy Now'}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* ── My Purchases: the only place a full key is ever shown ── */}
          <div className="mt-10 bg-white dark:bg-navy-800/50 rounded-xl p-6 shadow-sm">
            <div className="flex items-center gap-2 mb-1">
              <ShoppingBag className="w-4 h-4 text-brand-600 dark:text-brand-400" />
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">My Purchases</h2>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 mb-5">
              Once paid, you get a playground key that works only in the AI Playground. The seller&rsquo;s real API
              key is never shown, unless a verified provider includes it with their listing.
            </p>

            {ordersLoading ? (
              <div className="py-8 text-center text-sm text-slate-600 dark:text-slate-300">Loading your purchases…</div>
            ) : orders.length === 0 ? (
              <div className="py-8 text-center">
                <KeyRound className="w-8 h-8 mx-auto text-slate-300 dark:text-navy-600 mb-2" />
                <p className="text-sm text-slate-600 dark:text-slate-300">No purchases yet.</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-navy-700">
                {orders.map((o) => {
                  const isPaid = o.status === 'PAID';
                  const key = revealed[o.id];
                  return (
                    <li key={o.id} className="py-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{o.listingTitle}</p>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                            {formatUsd(o.amountUsd)} · {o.listingPrefix || '••••'} ·{' '}
                            <span className={isPaid ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                              {o.status}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {isPaid ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleReveal(o.id)}
                              disabled={busyOrder === o.id}
                            >
                              {busyOrder === o.id ? 'Revealing…' : key ? (
                                <span className="flex items-center gap-1"><EyeOff className="w-3.5 h-3.5" /> Hide</span>
                              ) : (
                                <span className="flex items-center gap-1"><Eye className="w-3.5 h-3.5" /> Show playground key</span>
                              )}
                            </Button>
                          ) : o.paymentMethod === 'usdc_base' && o.payment && (o.status === 'PENDING' || o.status === 'CANCELLED') ? (
                            <Button variant="outline" size="sm" onClick={() => setCryptoPay({ payment: o.payment, title: o.listingTitle })}>
                              {o.status === 'PENDING' ? 'Complete payment' : 'Already paid?'}
                            </Button>
                          ) : o.paymentMethod === 'usdc_base' && o.status === 'FAILED' && o.payment?.txHash ? (
                            <span className="text-xs text-rose-600 dark:text-rose-400">Payment received; refund pending</span>
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-600">Available after payment</span>
                          )}
                        </div>
                      </div>

                      {key && (
                        <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3">
                          <code className="flex-1 min-w-0 break-all font-mono text-xs text-emerald-900 dark:text-emerald-200">{key}</code>
                          <button
                            type="button"
                            onClick={() => handleCopy(o.id, key)}
                            className="shrink-0 inline-flex items-center gap-1 rounded-md border border-emerald-300 dark:border-emerald-500/40 px-2 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 transition-colors"
                          >
                            {copiedId === o.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedId === o.id ? 'Copied' : 'Copy'}
                          </button>
                          <a
                            href={`/app/playground?purchase=${encodeURIComponent(o.id)}`}
                            className="shrink-0 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-500 transition-colors"
                          >
                            Open in Playground
                          </a>
                        </div>
                      )}
                      {isPaid && (
                        <a
                          href={`/app/playground?purchase=${encodeURIComponent(o.id)}`}
                          className="mt-2 inline-block text-xs text-brand-600 dark:text-brand-400 hover:underline"
                        >
                          Use this key in the AI Playground →
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Pagination section would go here */}
          <div className="mt-8 text-center text-sm text-slate-600 dark:text-slate-300">
            {/* Pagination controls */}
          </div>
        </div>
      </div>

      {methodPicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="pay-method-title">
          <div className="w-full max-w-sm rounded-xl bg-white dark:bg-navy-800 border border-slate-200 dark:border-navy-700 shadow-xl p-5">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="min-w-0">
                <h2 id="pay-method-title" className="text-lg font-semibold text-slate-900 dark:text-white">How would you like to pay?</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 truncate">{methodPicker.title} · {formatUsd(methodPicker.priceUsd)}</p>
              </div>
              <button type="button" onClick={() => setMethodPicker(null)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2">
              {payMethods.card && (
              <button
                type="button"
                onClick={() => startCheckout(methodPicker, 'card')}
                className="w-full flex items-center gap-3 rounded-lg border border-slate-200 dark:border-navy-700 p-3 text-left hover:border-brand-500 transition-colors"
              >
                <CreditCard className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                <span>
                  <span className="block text-sm font-medium text-slate-900 dark:text-white">Card</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">Secure checkout via Dodo Payments</span>
                </span>
              </button>
              )}
              {payMethods.usdc && (
              <button
                type="button"
                onClick={() => startCheckout(methodPicker, 'usdc')}
                className="w-full flex items-center gap-3 rounded-lg border border-slate-200 dark:border-navy-700 p-3 text-left hover:border-brand-500 transition-colors"
              >
                <Coins className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                <span>
                  <span className="block text-sm font-medium text-slate-900 dark:text-white">USDC</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Pay from any wallet or exchange on {payMethods.usdcNetwork || 'Base'}
                  </span>
                </span>
              </button>
              )}
              <button
                type="button"
                onClick={() => startCheckout(methodPicker, 'manual')}
                className="w-full flex items-center gap-3 rounded-lg border border-slate-200 dark:border-navy-700 p-3 text-left hover:border-brand-500 transition-colors"
              >
                <Receipt className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                <span>
                  <span className="block text-sm font-medium text-slate-900 dark:text-white">Order No.</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Pay, then enter your Order No.; we verify it and unlock the key
                  </span>
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {cryptoPay && (
        <CryptoPaymentModal
          key={cryptoPay.payment.orderId}
          payment={cryptoPay.payment}
          title={cryptoPay.title}
          onClose={() => { setCryptoPay(null); refreshOrders(); }}
          onPaid={() => refreshOrders()}
        />
      )}

      {checkoutResult && (
        <div className="fixed z-50 top-20 inset-x-4 sm:inset-x-auto sm:right-6 sm:w-full sm:max-w-sm" role="status" aria-live="polite">
          <div
            className={cn(
              'rounded-xl border p-4 shadow-lg bg-white dark:bg-navy-800 text-sm',
              checkoutResult.state === 'paid' && 'border-emerald-300 dark:border-emerald-700',
              (checkoutResult.state === 'failed' || checkoutResult.state === 'refunded') && 'border-rose-300 dark:border-rose-800',
              (checkoutResult.state === 'checking' || checkoutResult.state === 'pending') && 'border-slate-200 dark:border-navy-700',
            )}
          >
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-900 dark:text-white">
                  {checkoutResult.state === 'checking' && 'Confirming your payment…'}
                  {checkoutResult.state === 'paid' && 'Payment successful'}
                  {checkoutResult.state === 'failed' && 'Payment not completed'}
                  {checkoutResult.state === 'refunded' && 'Payment refunded'}
                  {checkoutResult.state === 'pending' && 'Payment still processing'}
                </p>
                <p className="mt-1 text-slate-600 dark:text-slate-300 break-words">
                  {checkoutResult.state === 'checking' && 'Checking with Dodo Payments. This usually takes a few seconds.'}
                  {checkoutResult.state === 'paid' &&
                    `${checkoutResult.title ? `“${checkoutResult.title}” is yours. ` : ''}Use it in the AI Playground from My purchases.`}
                  {checkoutResult.state === 'failed' && 'You were not charged. You can try again any time.'}
                  {checkoutResult.state === 'refunded' &&
                    'The listing was no longer available, so your payment was refunded automatically.'}
                  {checkoutResult.state === 'pending' &&
                    'Your key will appear under My purchases as soon as Dodo confirms the payment.'}
                </p>
              </div>
              {checkoutResult.state !== 'checking' && (
                <button
                  type="button"
                  onClick={() => setCheckoutResult(null)}
                  className="shrink-0 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Dismiss"
                >
                  ×
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}