import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import Card from '../components/Card';
import { Lock, ShieldCheck, Clock } from 'lucide-react';

const CONTACT = 'founders@apitradex.com';

const sections = [
  {
    title: 'What we collect',
    body: [
      'Account details: your email address, your name, and your profile picture if you sign in with Google. If you use a password we store only a salted scrypt hash of it, never the password itself.',
      'Account recovery answers: if you sign up with email and password, we ask for your date of birth and favourite animal. We store them only as one salted scrypt hash, never as plain text, and use them only to let you reset your password when email is unavailable.',
      'Sign-in sessions: a session cookie, plus the IP address and browser user agent of each session, so you can stay signed in and we can spot misuse.',
      'API usage: for every request we record which model was asked for, which seller served it, token counts, cost, latency and status. This is what your balance, usage pages and budget guards are built on.',
      'Seller activity: the model servers and offers you connect, their health checks and earnings, and your payout wallet address, name and email.',
      'Marketplace activity: API key listings you create, purchases and orders, and the order numbers you submit for payment verification.',
      'Messages you send to other users or to our team through the site.',
      'Security records: an audit log of sensitive actions (for example sign-ins, key changes, payout requests and revealing a purchased key), with the time and IP address.',
    ],
  },
  {
    title: 'Prompts and responses',
    body: [
      'By default we do not store the content of your prompts or the model’s responses. A workspace owner can choose to keep redacted request payloads for 7 or 30 days for debugging; they are deleted automatically when that period ends, and turning retention off deletes them immediately.',
      'To answer a request we must send your prompt to the model provider or marketplace seller that serves it. Their handling of that data is governed by their own terms.',
    ],
  },
  {
    title: 'API keys and secrets',
    body: [
      'Keys for sellers\' model servers, keys you connect for bring-your-own-key use, API keys that sellers list and API keys you buy are encrypted at rest (AES-256-GCM). They are decrypted only to make a request on your behalf, or to show a key to the person who owns or bought it.',
      'Your ApiTradeX platform keys are stored only as keyed hashes, so we cannot show them to you again after they are created.',
    ],
  },
  {
    title: 'Payments',
    body: [
      'Marketplace purchases are paid in USDT on the Solana network to the ApiTradeX wallet shown at checkout. Blockchain payments are public: the paying wallet address and the transaction are visible to anyone. To verify your payment we store the order number you enter and the one our team records.',
      'Where card or USDC checkout is offered: card payments are handled by Dodo Payments, and we never receive or store your card number; USDC payments happen on the public Base blockchain.',
    ],
  },
  {
    title: 'Cookies and browser storage',
    body: [
      'We use only the cookies needed to run the site: a session cookie that keeps you signed in and a security (CSRF) cookie that protects your account from forged requests. We do not use advertising or analytics cookies, and we do not run third-party tracking scripts.',
      'Your browser may also keep your theme choice and, if you paste one into the playground, an ApiTradeX API key in local storage on your device.',
    ],
  },
  {
    title: 'Who processes your data',
    body: [
      'We use these services to run ApiTradeX: Vercel (website hosting), Render (API hosting), Neon (database), Google (optional sign-in), Dodo Payments (card payments), our email provider (account emails such as password resets), and the model providers and marketplace sellers that serve your requests. We do not sell your personal data.',
    ],
  },
  {
    title: 'How long we keep it',
    body: [
      'We keep account, usage, purchase and payout records while your account is open and for as long as we need them for accounting, fraud prevention and legal obligations. Sign-in sessions expire on their own, and password-reset links expire after one hour.',
    ],
  },
  {
    title: 'Your choices',
    body: [
      `You can ask us for a copy of your data, to correct it, or to delete your account by emailing ${CONTACT} from your account address. Some records, such as completed payments and payouts, may have to be kept for accounting reasons even after your account is deleted.`,
    ],
  },
];

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />

      <section className="py-16">
        <div className="container-page">
          <div className="max-w-3xl">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-navy-800 flex items-center justify-center text-slate-500 dark:text-slate-400">
                <Lock className="w-4 h-4" />
              </div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-navy-400">Privacy Policy</span>
            </div>
            <h1 className="text-h1 text-slate-900 dark:text-white mb-4">Privacy Policy</h1>
            <p className="text-slate-600 dark:text-slate-300 mb-8 flex items-center gap-2 text-sm">
              <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400" />
              Last updated: December 2026
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-8">
              This page explains what information ApiTradeX collects when you use the website, the API and the
              marketplace, why we need it, and what you can ask us to do with it.
            </p>

            <div className="space-y-8">
              {sections.map((s, i) => (
                <section key={s.title} className="space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-brand-900/20 flex items-center justify-center text-slate-600 dark:text-slate-300 text-xs font-bold shrink-0 mt-0.5">
                      {i + 1}
                    </div>
                    <div className="space-y-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{s.title}</h3>
                      {s.body.map((p) => (
                        <p key={p.slice(0, 40)} className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">{p}</p>
                      ))}
                    </div>
                  </div>
                </section>
              ))}
            </div>

            <Card className="mt-12 p-6 border-slate-100 dark:border-navy-800/30 bg-slate-50 dark:bg-navy-900/30">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-900/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white mb-1">Questions?</h4>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Contact us at <a href={`mailto:${CONTACT}`} className="text-brand-600 dark:text-brand-400 hover:underline">{CONTACT}</a> about
                    this policy or your data. Our <a href="/legal" className="text-brand-600 dark:text-brand-400 hover:underline">Terms of Service</a> cover
                    the rest of how ApiTradeX works.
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
