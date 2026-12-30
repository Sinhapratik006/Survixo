import React, { useState, useEffect } from 'react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import Button from '../../components/Button';
import SellerInference from '../../components/SellerInference';
import { api } from '../../lib/api.js';

export default function SellerDashboard() {
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Require a session — signed-out visitors go to /login and come back here,
  // instead of seeing an empty dashboard.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get('/api/auth/me');
        if (cancelled) return;
        // /api/auth/me answers 200 with { user: null } when signed out,
        // so check the payload rather than relying on a thrown error.
        if (res.data && res.data.user) setCheckingAuth(false);
        else window.location.href = '/login?next=/seller/dashboard';
      } catch (e) {
        if (cancelled) return;
        if (e.status === 401 || e.status === 403) {
          window.location.href = '/login?next=/seller/dashboard';
        } else {
          setCheckingAuth(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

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
          <div className="bg-white dark:bg-navy-800/50 rounded-xl p-6 mb-8 shadow-sm">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Seller Dashboard</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Connect your model servers, set your prices and follow your earnings
                </p>
              </div>
              <Button variant="outline" onClick={() => (window.location.href = '/seller/payouts')}>
                Payouts
              </Button>
            </div>
          </div>

          <SellerInference />
        </div>
      </div>
      <Footer />
    </div>
  );
}
