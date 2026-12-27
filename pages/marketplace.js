import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { BadgeCheck } from 'lucide-react';
import Navbar from '../components/Navbar';
import PageAbout from '../components/PageAbout';
import Footer from '../components/Footer';
import Button from '../components/Button';
import { cn } from '../components/lib/cn.js';
import { api, formatUsd } from '../lib/api.js';

const MARKETPLACE_ABOUT = {
  "title": "About the API key marketplace",
  "intro": "The ApiTradeX marketplace lets sellers list API keys for AI models below the face value of the credit on the key. Each listing is one real key and sells to one buyer.",
  "items": [
    {
      "q": "What is a listing?",
      "a": "A listing is one seller’s API key for a model provider. It shows the price you pay and the face value of the credit on the key. Every key is checked live against its provider before it is listed."
    },
    {
      "q": "Who can sell keys?",
      "a": "Anyone with an ApiTradeX account can create a listing from the seller dashboard. A key is listed at 45% of its face value and the seller earns 32%, paid out in a weekly batch."
    },
    {
      "q": "How are purchases protected?",
      "a": "Once your payment is verified you get a playground key that works only in the AI Playground; the seller’s real API key is never shown to you. If the key is sold to another buyer before your payment is verified, we refund you."
    }
  ]
};

export default function MarketplacePage() {
  const router = useRouter();
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [minPrice, setMinPrice] = useState(0);
  const [maxPrice, setMaxPrice] = useState(100000);
  const [sortBy, setSortBy] = useState('newest');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!router.isReady) return;
      setLoading(true);
      try {
        const res = await api.get('/api/marketplace/listings?search=' + encodeURIComponent(search) + '&minPrice=' + minPrice + '&maxPrice=' + maxPrice + '&sort=' + sortBy);
        if (!cancelled) {
          setKeys(res.data.data || []);
        }
      } catch (e) {
        console.error(e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
  }, [router.isReady, search, minPrice, maxPrice, sortBy]);

  // Checkout lives on the signed-in buyer page (it sends signed-out
  // visitors to /login and back).
  const handleBuy = () => {
    router.push('/buyer/marketplace');
  };

  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />

      <div className="py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-6">
            <h1 className="text-h1 text-slate-900 dark:text-white mb-1">API key marketplace</h1>
            <p className="text-slate-600 dark:text-slate-300">
              Buy API keys for AI models below face value. Every key is checked live before it is listed.
            </p>
          </div>
          <div className="bg-white dark:bg-navy-800/50 rounded-xl p-6 mb-8 shadow-sm">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-400 mb-2">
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
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-400 mb-2">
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
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-400 mb-2">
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
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-400 mb-2">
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
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Browse available API key listings. Every key is checked live before it is listed.
              </p>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {loading ? (
              <div className="col-span-full">
                <div className="flex justify-center items-center py-12">
                  <span className="text-slate-500 dark:text-slate-400">Loading keys…</span>
                </div>
              </div>
            ) : keys.length === 0 ? (
              <div className="col-span-full text-center py-12">
                <div className="h-12 w-12 rounded-full bg-slate-100 dark:bg-navy-800/30 flex items-center justify-center mx-auto mb-3">
                  <span className="text-3xl text-slate-500 dark:text-slate-400">••••</span>
                </div>
                <h3 className="text-sm font-medium text-slate-900 dark:text-white">No listings yet</h3>
                <p className="text-sm text-slate-500 dark:text-slate-400">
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
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 line-clamp-3">{key.description || 'No description'}</p>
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
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    by {key.sellerName || 'Unknown'}
                  </p>
                  <div className="mt-3 flex items-baseline gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {formatUsd(key.priceUsd)}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      for {formatUsd(key.creditValueUsd)} of API credits
                    </span>
                    <span
                      className={`inline-block align-middle px-2 py-1 rounded text-xs font-bold ${
                        key.status === 'ACTIVE'
                          ? 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 border border-emerald-100/30 dark:border-emerald-900/30'
                          : 'bg-slate-200 dark:bg-navy-700 text-slate-500 border border-slate-200 dark:border-navy-700'
                      }`}
                    >
                      {key.status}
                    </span>
                  </div>
                </div>
                <div className="p-3 border-t border-slate-200 dark:border-navy-700">
                  <div className="flex items-center justify-between">
                    <Link
                      href={`/marketplace/${key.id}`}
                      className="text-sm text-slate-600 dark:text-slate-300 hover:underline transition-colors"
                    >
                      View Details
                    </Link>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleBuy(key.id)}
                      disabled={key.status !== 'ACTIVE' || key.isSoldOut}
                    >
                      Buy Now
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-8 text-center text-slate-500 dark:text-slate-400">
            {/* Pagination controls */}
          </div>
        </div>
      </div>

      <PageAbout {...MARKETPLACE_ABOUT} />
      <Footer />
    </div>
  );
}