import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import Card from '../components/Card';
import { FileText, ShieldCheck, Clock } from 'lucide-react';

export default function LegalPage() {
  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />

      <section className="py-16">
        <div className="container-page">
          <div className="max-w-3xl">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-navy-800 flex items-center justify-center text-slate-500 dark:text-slate-400">
                <FileText className="w-4 h-4" />
              </div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-navy-400">Terms of Service</span>
            </div>
            <h1 className="text-h1 text-slate-900 dark:text-white mb-4">Terms of Service</h1>
            <p className="text-slate-600 dark:text-slate-300 mb-8 flex items-center gap-2 text-sm">
              <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400" />
              Last updated: December 2026
            </p>

            <div className="space-y-8">
              <section className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-brand-900/20 flex items-center justify-center text-slate-600 dark:text-slate-300 text-xs font-bold shrink-0 mt-0.5">
                    1
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">API Access</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      ApiTradeX provides a unified OpenAI-compatible API for AI inference. API keys are issued per
                      account and must be kept confidential. Do not share keys in client-side code or public
                      repositories.
                    </p>
                  </div>
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-brand-900/20 flex items-center justify-center text-slate-600 dark:text-slate-300 text-xs font-bold shrink-0 mt-0.5">
                    2
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Billing</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      ApiTradeX is prepaid: you add credit to your balance in advance, and each API request is
                      debited from that balance per token as it is used. There are no subscriptions or monthly
                      invoices. Spend caps and alerts can be set per API key. All prices are in USD and exclude
                      applicable taxes unless stated otherwise.
                    </p>
                  </div>
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-brand-900/20 flex items-center justify-center text-slate-600 dark:text-slate-300 text-xs font-bold shrink-0 mt-0.5">
                    3
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Seller Ecosystem</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      Sellers serve open-weights models on hardware they own or control, set their own prices per
                      million tokens, and earn the price of each successful request minus the platform fee. Sellers must
                      have the right to serve the models they offer under those models&rsquo; licenses. Sellers who list
                      API keys earn the share shown when they list. Sellers can request a payout of their earned balance
                      at any time once it reaches $25; the amount is reserved immediately and paid in a weekly batch
                      every Friday (UTC).
                    </p>
                  </div>
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-brand-900/20 flex items-center justify-center text-slate-600 dark:text-slate-300 text-xs font-bold shrink-0 mt-0.5">
                    4
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Marketplace Purchases</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      Each marketplace listing is one seller&rsquo;s API key and can be bought once. After payment is
                      confirmed, whether by card, USDC or order-number verification by our team, the buyer gets a
                      playground key that works only in the ApiTradeX AI Playground; the seller&rsquo;s API key itself is
                      never disclosed to the buyer. If a key is sold to another buyer before your payment is confirmed,
                      we refund you.
                    </p>
                  </div>
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-brand-900/20 flex items-center justify-center text-slate-600 dark:text-slate-300 text-xs font-bold shrink-0 mt-0.5">
                    5
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Acceptable Use</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      You may not use the service for illegal activity, spam, or to train competing foundation
                      models without authorization. We reserve the right to suspend accounts that violate these
                      terms.
                    </p>
                  </div>
                </div>
              </section>

              <section className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-brand-900/20 flex items-center justify-center text-slate-600 dark:text-slate-300 text-xs font-bold shrink-0 mt-0.5">
                    6
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">Limitation of Liability</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      ApiTradeX is not liable for indirect or consequential damages arising from use of the service.
                      Service is provided "as is" without warranties of any kind.
                    </p>
                  </div>
                </div>
              </section>
            </div>

            <Card className="mt-12 p-6 border-slate-100 dark:border-navy-800/30 bg-slate-50 dark:bg-navy-900/30">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-900/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-1">Questions?</h4>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Contact us at <a href="mailto:founders@apitradex.com" className="text-brand-600 dark:text-brand-400 hover:underline">founders@apitradex.com</a> for questions about these terms.
                    How we handle your data is explained in our <a href="/privacy" className="text-brand-600 dark:text-brand-400 hover:underline">Privacy Policy</a>.
                  </p>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
