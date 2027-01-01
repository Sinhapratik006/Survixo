import Navbar from '../components/Navbar';
import PageAbout from '../components/PageAbout';
import Footer from '../components/Footer';
import Card from '../components/Card';
import Link from 'next/link';
import { CopyButton } from '../components/PlaygroundContent';
import { faqPageLd } from '../lib/faq.js';
import Button from '../components/Button';
import {
  BookOpen,
  Zap,
  ShieldCheck,
  DollarSign,
  LayoutGrid,
  FileCode,
  Server,
  Users,
  ArrowRight,
} from 'lucide-react';

const sections = [
  {
    title: 'Quickstart',
    desc: 'Get your first API key and make your first inference request in under 2 minutes.',
    icon: Zap,
  },
  {
    title: 'Authentication',
    desc: 'Sign in with Google OAuth or email/password. All requests use API keys or session cookies.',
    icon: ShieldCheck,
  },
  {
    title: 'Routing Policies',
    desc: 'Route each request by cost, latency or quality, or a balance of all three.',
    icon: Server,
  },
  {
    title: 'Budget Guards',
    desc: 'Set a hard spend limit and alerts on each API key to control inference costs.',
    icon: DollarSign,
  },
  {
    title: 'Error Codes',
    desc: 'Reference for HTTP status codes, inference errors, and retry handling.',
    icon: FileCode,
  },
  {
    title: 'Seller Guide',
    desc: 'Connect your own vLLM, Ollama, llama.cpp or TGI server and earn from every request.',
    icon: Users,
  },
];

const DOCS_ABOUT = {
  title: 'ApiTradeX API at a glance',
  intro: 'The ApiTradeX API is OpenAI-compatible. If your code already uses an OpenAI SDK, you only change the base URL and the API key; request and response formats for chat completions, streaming and tool calls stay the same.',
  items: [
    { q: 'What is the base URL?', a: 'Use https://api.apitradex.com/v1 as the base URL, for example POST https://api.apitradex.com/v1/chat/completions, with your ApiTradeX key (nxv_...) in the Authorization: Bearer header.' },
    { q: 'How do I choose a model?', a: 'Pass any model id from the Models page in the model field. ApiTradeX routes the request to the cheapest seller offer for that model that is healthy and meets your latency budget.' },
    { q: 'What happens if a seller fails?', a: 'The router retries the next eligible offer automatically. Failed attempts are never charged; you pay only for the tokens of the request that succeeds.' },
    { q: 'How do I control spend?', a: 'Every API key can have a hard spend cap and alerts. Usage is debited per token from a prepaid balance, and the Usage page shows tokens, latency and cost per request.' },
    {
      q: 'How much does ApiTradeX cost?',
      a: 'There is no subscription. For inference you pay per token, at the price each seller sets per million input and output tokens; the Models page shows the cheapest live price for each model and its discount against the provider’s list price.',
    },
    {
      q: 'How does it compare with calling a model provider directly?',
      a: 'The request format is the same OpenAI format, so you change only the base URL and the key. The difference is that one ApiTradeX key reaches every listed open-weights model, prices come from competing sellers, and a failing seller is skipped automatically, with failed attempts never billed.',
    },
  ],
};

/** Plain answer to "what is ApiTradeX?", shown first for readers and answer engines. */
const SUMMARY =
  'ApiTradeX is an open inference marketplace. Developers call open-weights models through one OpenAI-compatible API, routed to the cheapest healthy seller, billed per token, with spend caps on every key.';

// FAQPage structured data for answer engines; rendered by <Seo> in _app.js.
DocsPage.jsonLd = [
  faqPageLd(DOCS_ABOUT.items),
];

const MODEL = 'qwen3.6-35b-a3b';

const EXAMPLES = [
  {
    label: 'Python',
    code: `# pip install openai
from openai import OpenAI

client = OpenAI(
    base_url="https://api.apitradex.com/v1",
    api_key="YOUR_APITRADEX_KEY",
)

reply = client.chat.completions.create(
    model="${MODEL}",
    messages=[{"role": "user", "content": "Explain tokens in one sentence."}],
)
print(reply.choices[0].message.content)`,
  },
  {
    label: 'Node.js',
    code: `// npm install openai
import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "https://api.apitradex.com/v1",
  apiKey: process.env.APITRADEX_API_KEY,
});

const reply = await client.chat.completions.create({
  model: "${MODEL}",
  messages: [{ role: "user", content: "Explain tokens in one sentence." }],
});
console.log(reply.choices[0].message.content);`,
  },
  {
    label: 'curl',
    code: `curl https://api.apitradex.com/v1/chat/completions \\
  -H "Authorization: Bearer YOUR_APITRADEX_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${MODEL}", "messages": [{"role": "user", "content": "Explain tokens in one sentence."}]}'`,
  },
];

const ERRORS = [
  ['400', 'invalid_request', 'A field is missing or has a wrong value. The message names the field.'],
  ['401', 'invalid_api_key', 'The key is wrong or incomplete. Create a new key if you did not save the full one.'],
  ['401', 'api_key_revoked', 'The key was revoked. Use another key.'],
  ['402', 'insufficient_balance', 'Your balance is too low for this request. Add funds or lower max_tokens.'],
  ['404', 'model_not_found', 'The model id is not in the catalog. Copy the id from the Models page.'],
  ['409', 'idempotency_conflict', 'The same Idempotency-Key was already used. The request was not run or billed again.'],
  ['503', 'no_eligible_offer', 'No seller can serve this request right now. Try again later or relax its limits.'],
];

const DOC_LINK = 'text-ink underline underline-offset-2';

export default function DocsPage() {
  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />

      <section className="py-16">
        <div className="container-page">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-8 mb-12">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-50 dark:bg-brand-900/20 border border-brand-100/30 dark:border-brand-800/30 text-brand-700 dark:text-brand-300 text-xs font-medium mb-6">
                <BookOpen className="w-3 h-3" /> Documentation v1
              </div>
              <h1 className="text-h1 text-slate-900 dark:text-white mb-4">Documentation</h1>
              <p className="text-lg text-slate-700 dark:text-slate-200 leading-relaxed">{SUMMARY}</p>
              <p className="mt-3 text-base text-slate-500 dark:text-slate-400 leading-relaxed">
                Below: guides, API references and integration help, plus answers on pricing and how ApiTradeX compares.
              </p>
            </div>
          </div>

          <div id="quickstart" className="max-w-3xl mb-14 scroll-mt-24">
            <h2 className="text-2xl font-bold text-ink mb-4">Quickstart: use the OpenAI SDK with open models</h2>
            <ol className="list-decimal pl-5 space-y-2 mb-6 text-[15px] leading-relaxed text-ink-2">
              <li><Link href="/signup" className={DOC_LINK}>Create an account</Link> and add funds. The smallest top-up is $5.</li>
              <li>Create a key on the <Link href="/app/keys" className={DOC_LINK}>API keys page</Link> and save it. It is shown only once.</li>
              <li>Set the base URL to <code className="font-mono text-[13px]">https://api.apitradex.com/v1</code> and use a model id from the <Link href="/models" className={DOC_LINK}>Models page</Link>.</li>
            </ol>
            <div className="space-y-6">
              {EXAMPLES.map((e) => (
                <div key={e.label}>
                  <h3 className="text-[15px] font-semibold text-ink mb-2">{e.label}</h3>
                  <div className="relative border border-line-2 bg-[#070707]">
                    <div className="absolute right-3 top-3"><CopyButton text={e.code} /></div>
                    <pre className="px-5 py-4 pr-20 font-mono text-[12.5px] leading-[1.75] text-[#cfcfcb] whitespace-pre overflow-x-auto">{e.code}</pre>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div id="errors" className="max-w-3xl mb-14 scroll-mt-24">
            <h2 className="text-2xl font-bold text-ink mb-4">Common API errors</h2>
            <div className="overflow-x-auto border border-line-2">
              <table className="w-full text-left text-[14px]">
                <thead>
                  <tr className="border-b border-line-2 text-ink">
                    {['Status', 'Code', 'What to do'].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="text-ink-2">
                  {ERRORS.map(([status, code, fix]) => (
                    <tr key={code} className="border-b border-line last:border-b-0">
                      <td className="px-4 py-3 font-mono">{status}</td>
                      <td className="px-4 py-3 font-mono text-[13px]">{code}</td>
                      <td className="px-4 py-3">{fix}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {sections.map((s, i) => (
              <Card
                key={s.title}
                className="group p-6"
                style={{ animationDelay: `${i * 0.08}s` }}
              >
                <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-navy-800/30 flex items-center justify-center text-slate-600 dark:text-slate-300 mb-5 group-hover:bg-brand-50 dark:group-hover:bg-brand-900/20 group-hover:text-slate-600 dark:group-hover:text-slate-300 transition-colors">
                  <s.icon className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-3">{s.title}</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  {s.desc}
                </p>
              </Card>
            ))}
          </div>

          <div className="mt-16 pt-12 border-t border-slate-100 dark:border-navy-800/30">
            <div className="glass rounded-3xl p-8 md:p-12 border border-white/30 dark:border-navy-700/30">
              <div className="flex flex-col md:flex-row justify-between items-center gap-6">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                    Need help integrating?
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Email us at binaryfounders@gmail.com or message us on X at @APITradex.
                  </p>
                </div>
                <a href="mailto:binaryfounders@gmail.com">
                  <Button size="lg" className="shadow-xl shadow-brand-500/25">
                    Email us <ArrowRight className="w-4 h-4" />
                  </Button>
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      <PageAbout {...DOCS_ABOUT} />
      <Footer />
    </div>
  );
}
