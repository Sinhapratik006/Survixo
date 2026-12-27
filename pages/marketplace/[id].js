import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { BadgeCheck } from 'lucide-react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import Card from '../../components/Card';
import Badge from '../../components/ui/badge';
import { api, formatUsd } from '../../lib/api.js';

function Fact({ label, children }) {
  return (
    <div>
      <dt className="text-xs uppercase text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-1 text-sm font-medium text-slate-900 dark:text-white break-words">{children}</dd>
    </div>
  );
}

/** Public details of one API key listing. Checkout is on the signed-in buyer page. */
export default function ListingDetailPage() {
  const router = useRouter();
  const id = typeof router.query.id === 'string' ? router.query.id : null;
  const [listing, setListing] = useState(null);
  const [error, setError] = useState(null); // { missing, message }

  useEffect(() => {
    if (!id) return undefined;
    let cancelled = false;
    setListing(null);
    setError(null);
    api
      .get(`/api/marketplace/listings/${encodeURIComponent(id)}`)
      .then((res) => { if (!cancelled) setListing(res.data.listing); })
      .catch((err) => { if (!cancelled) setError({ missing: err.status === 404, message: err.message }); });
    return () => { cancelled = true; };
  }, [id]);

  const canBuy = listing?.status === 'ACTIVE' && !listing.isSoldOut;

  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />
      <main className="container-page py-8 md:py-10">
        <Link href="/marketplace" className="text-sm text-slate-600 dark:text-slate-300 hover:underline">← API key marketplace</Link>

        {error ? (
          <div className="mt-6" role="alert">
            <h1 className="text-h1 text-slate-900 dark:text-white">{error.missing ? 'Listing not found' : 'Could not load this listing'}</h1>
            <p className="mt-2 text-slate-600 dark:text-slate-300">
              {error.missing ? 'It may have been removed by the seller.' : error.message || 'Please try again.'}
            </p>
          </div>
        ) : !listing ? (
          <p className="mt-6 text-slate-600 dark:text-slate-300">Loading listing…</p>
        ) : (
          <div className="mt-6 grid gap-6 lg:grid-cols-3 items-start">
            <Card className="p-6 lg:col-span-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="min-w-0 break-words text-2xl font-bold text-slate-900 dark:text-white">{listing.title}</h1>
                <Badge variant={canBuy ? 'default' : 'secondary'}>{listing.status}</Badge>
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                by {listing.sellerName || 'Unknown'}
                {listing.verifiedProvider && <span className="inline-flex items-center gap-1 text-brand-400"><BadgeCheck className="h-3.5 w-3.5" /> Verified provider</span>}
              </p>
              <p className="mt-4 whitespace-pre-wrap break-words text-sm text-slate-600 dark:text-slate-300">{listing.description || 'No description'}</p>

              {listing.models?.length > 0 && (
                <div className="mt-6">
                  <h2 className="text-xs uppercase text-slate-500 dark:text-slate-400">Models</h2>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {listing.models.map((m) => (
                      <li key={m} className="border border-line-2 px-2.5 py-1 font-mono text-xs text-ink-2 break-all">{m}</li>
                    ))}
                  </ul>
                </div>
              )}

              <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-line pt-5 sm:grid-cols-3">
                <Fact label="Listed">{new Date(listing.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</Fact>
                {listing.keysLeft != null && <Fact label="Keys left">{listing.keysLeft} · one per buyer</Fact>}
                <Fact label="You receive">{listing.deliverRawKey ? 'The real API key' : 'A key for the AI Playground'}</Fact>
              </dl>
            </Card>

            <Card className="p-6">
              <p className="text-3xl font-bold text-slate-900 dark:text-white">{formatUsd(listing.priceUsd)}</p>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">for {formatUsd(listing.creditValueUsd)} of API credits</p>
              <Button className="mt-5 w-full" disabled={!canBuy} onClick={() => router.push(`/buyer/marketplace?buy=${encodeURIComponent(listing.id)}`)}>
                {canBuy ? 'Buy now' : 'Not available'}
              </Button>
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Your key unlocks once the payment is verified.</p>
            </Card>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
