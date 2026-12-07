import { useState } from 'react';
import Link from 'next/link';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import Button from '../components/Button';
import PageAbout from '../components/PageAbout';
import { CopyButton } from '../components/PlaygroundContent';
import { ArrowRight, Server, ShieldCheck, Globe, Coins } from 'lucide-react';

const SELLER_HOME = '/seller/dashboard';

const needs = [
  { icon: Server, title: 'A GPU you own or rent', desc: 'A home rig, a workstation, or a rented box on RunPod, Vast.ai, Lambda or any cloud.' },
  { icon: Globe, title: 'An OpenAI-compatible server', desc: 'vLLM, Ollama, llama.cpp, TGI, LM Studio or LiteLLM. It must answer /v1/models and /v1/chat/completions.' },
  { icon: ShieldCheck, title: 'A public https:// URL', desc: 'We never connect to localhost or private IPs. A Cloudflare Tunnel gives a home machine a public URL in one command.' },
  { icon: Coins, title: 'A USDT wallet on Solana', desc: 'Your earnings are paid out to it. Add it from the Payouts page.' },
];

const steps = [
  { n: '01', title: 'Run a model', desc: 'Start an open-weights model with your server software. Protect it with an API key.' },
  { n: '02', title: 'Make it reachable', desc: 'Put it behind a public https:// URL, for example with a Cloudflare Tunnel.' },
  { n: '03', title: 'Connect it', desc: 'Add the URL in Seller → Inference. We call /v1/models and list the models you serve.' },
  { n: '04', title: 'Price it and go live', desc: 'Pick the catalog model, set a price per 1M tokens and pass a live test request.' },
];

const SERVERS = {
  vllm: {
    label: 'vLLM',
    note: 'Best for serious traffic: fast batching on NVIDIA GPUs. The model name to map later is the Hugging Face id.',
    port: 8000,
    code: `pip install vllm

# Pick a long random secret; buyers never see it.
vllm serve Qwen/Qwen2.5-7B-Instruct \\
  --port 8000 \\
  --api-key YOUR_SECRET`,
  },
  llamacpp: {
    label: 'llama.cpp',
    note: 'Runs GGUF models on almost any GPU, or on CPU. --alias sets the model name we will see.',
    port: 8080,
    code: `llama-server -m ./qwen2.5-7b-instruct-q4_k_m.gguf \\
  --port 8080 \\
  --alias qwen2.5-7b-instruct \\
  --api-key YOUR_SECRET`,
  },
  ollama: {
    label: 'Ollama',
    note: 'The easiest start. Ollama has no API key of its own, so anyone who learns your URL can use your GPU: put it behind LiteLLM or another proxy with a key before you go live.',
    port: 11434,
    code: `ollama pull llama3.1:8b
ollama serve

# OpenAI-compatible API: http://localhost:11434/v1`,
  },
};

function CodeBlock({ code }) {
  return (
    <div className="relative border border-line-2 bg-[#070707]">
      <div className="absolute right-3 top-3">
        <CopyButton text={code} />
      </div>
      <pre className="px-5 py-4 pr-20 font-mono text-[12.5px] leading-[1.75] text-[#cfcfcb] whitespace-pre overflow-x-auto">{code}</pre>
    </div>
  );
}

function SectionTitle({ num, label, title }) {
  return (
    <div className="mb-8">
      <div className="num">{num} / {label}</div>
      <h2 className="h-section mt-3.5">{title}</h2>
    </div>
  );
}

const ABOUT = {
  title: 'Selling inference on ApiTradeX',
  intro: 'ApiTradeX does not run models itself. Every request is served by a seller’s own server, and the router sends each request to the cheapest healthy offer for that model.',
  items: [
    { q: 'Which models can I sell?', a: 'Open-weights models from the ApiTradeX catalog, such as Llama, Qwen, Mistral and DeepSeek. Check each model’s license: some do not allow commercial hosting. Reselling access to closed providers such as OpenAI or Anthropic is not allowed here, because it breaks their terms.' },
    { q: 'How do I get paid?', a: 'Buyers pay per token at the prices you set. The platform fee is taken from each request and the rest goes to your seller balance. Payouts go out in USDT on Solana in a weekly batch every Friday once your balance reaches $25.' },
    { q: 'What happens if my server goes down?', a: 'Every offer is health-checked. When your server fails, the router sends traffic to another seller, and the buyer is not charged for the failed attempt. You earn nothing while you are down, and offers that keep failing stop getting traffic until they recover.' },
    { q: 'Can my server see the buyers’ prompts?', a: 'Yes. Your server processes the request, so it sees the prompt and the reply. Do not log or keep buyer data you do not need.' },
    { q: 'Is a Cloudflare quick tunnel good enough?', a: 'For testing, yes. A quick tunnel gets a new random URL every time it restarts, which breaks your endpoint. For a live offer, create a named Cloudflare Tunnel on your own domain so the URL stays the same.' },
    { q: 'Do I need a fixed IP or open ports?', a: 'No. A Cloudflare Tunnel connects outward from your machine, so you do not need to open ports on your router or have a fixed IP.' },
  ],
};

SellInferencePage.jsonLd = [
  {
    '@type': 'FAQPage',
    mainEntity: ABOUT.items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  },
];

export default function SellInferencePage() {
  const [server, setServer] = useState('vllm');
  const s = SERVERS[server];
  const tunnel = `# Install: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
cloudflared tunnel --url http://localhost:${s.port}

# It prints a URL like https://random-words.trycloudflare.com
# Your Base URL for ApiTradeX is that URL + /v1`;
  const test = `curl https://YOUR-URL/v1/models \\
  -H "Authorization: Bearer YOUR_SECRET"`;

  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />

      <section className="container-page pt-16 pb-12">
        <div className="max-w-3xl">
          <div className="num">For GPU owners</div>
          <h1 className="text-h1 text-white mt-4 mb-5">Sell your GPU time. Get paid per token.</h1>
          <p className="font-mono text-[14.5px] leading-[1.7] text-ink-muted max-w-[620px]">
            Run an open-weights model on hardware you own or rent, connect it to ApiTradeX, and set your own price.
            Buyers call one OpenAI-compatible API and the router sends them to you when your offer is the cheapest healthy one.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href={SELLER_HOME}>
              <Button size="lg">Connect your server <ArrowRight className="w-4 h-4" /></Button>
            </Link>
            <a href="#setup">
              <Button size="lg" variant="outline">Setup guide</Button>
            </a>
          </div>
          <p className="mt-5 text-[13px] text-ink-muted">
            Have an unused AI API key instead?{' '}
            <Link href="/seller/create" className="text-ink underline underline-offset-2">List the key</Link>.
          </p>
        </div>
      </section>

      <section className="container-page py-12 border-t border-line">
        <SectionTitle num="01" label="Requirements" title="What you need" />
        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-px bg-line border border-line">
          {needs.map((n) => (
            <div key={n.title} className="bg-[#0a0a0a] p-6">
              <n.icon className="w-5 h-5 text-ink-2 mb-4" />
              <h3 className="text-[15px] font-semibold text-ink mb-2">{n.title}</h3>
              <p className="text-[13px] leading-relaxed text-ink-muted">{n.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-page py-12 border-t border-line">
        <SectionTitle num="02" label="How it works" title="From GPU to live offer" />
        <div className="grid md:grid-cols-4 gap-px bg-line border border-line">
          {steps.map((st) => (
            <div key={st.n} className="bg-[#0a0a0a] p-6">
              <div className="font-mono text-[11px] text-ink-faint mb-3">{st.n}</div>
              <h3 className="text-[15px] font-semibold text-ink mb-2">{st.title}</h3>
              <p className="text-[13px] leading-relaxed text-ink-muted">{st.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="setup" className="container-page py-12 border-t border-line scroll-mt-20">
        <SectionTitle num="03" label="Setup" title="Set up your server" />

        <div className="max-w-3xl space-y-10">
          <div>
            <h3 className="text-[15px] font-semibold text-ink mb-3">1. Start a model</h3>
            <div className="flex gap-px mb-3 border border-line w-fit" role="tablist">
              {Object.entries(SERVERS).map(([id, v]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={server === id}
                  onClick={() => setServer(id)}
                  className={`px-4 h-9 font-mono text-[12px] uppercase tracking-[0.06em] transition-colors ${server === id ? 'bg-ink text-[#0a0a0a]' : 'bg-[#0b0b0b] text-ink-2 hover:text-ink'}`}
                >
                  {v.label}
                </button>
              ))}
            </div>
            <CodeBlock code={s.code} />
            <p className="mt-3 text-[13px] leading-relaxed text-ink-muted">{s.note}</p>
          </div>

          <div>
            <h3 className="text-[15px] font-semibold text-ink mb-3">2. Give it a public https:// URL</h3>
            <p className="mb-3 text-[13px] leading-relaxed text-ink-muted">
              Skip this if your server already has a public https:// address, for example on a cloud VM with a domain.
              Otherwise run a Cloudflare Tunnel on the same machine:
            </p>
            <CodeBlock code={tunnel} />
            <p className="mt-3 text-[13px] leading-relaxed text-ink-muted">
              A quick tunnel’s URL changes each time it restarts. Use it to test, then create a named tunnel on your own domain before you go live.
            </p>
          </div>

          <div>
            <h3 className="text-[15px] font-semibold text-ink mb-3">3. Check it from outside</h3>
            <CodeBlock code={test} />
            <p className="mt-3 text-[13px] leading-relaxed text-ink-muted">
              You should get a JSON list that includes your model. If this fails, ApiTradeX will fail to connect too.
            </p>
          </div>

          <div>
            <h3 className="text-[15px] font-semibold text-ink mb-3">4. Connect it and create an offer</h3>
            <ol className="list-decimal pl-5 space-y-2 text-[13px] leading-relaxed text-ink-muted">
              <li>Open <Link href={SELLER_HOME} className="text-ink underline underline-offset-2">Seller → Inference</Link> and add an endpoint.</li>
              <li>Base URL: your public URL ending in <code className="text-ink-2">/v1</code>. API key: <code className="text-ink-2">YOUR_SECRET</code>. It is stored encrypted.</li>
              <li>We call <code className="text-ink-2">/v1/models</code>. When it works, the endpoint shows <span className="text-ink-2">Verified</span>.</li>
              <li>Create an offer: pick the catalog model, choose the matching model your server lists, and set input and output prices per 1M tokens. The form shows the provider’s list price and the cheapest live offer to help you price.</li>
              <li>We send a real test request. When it passes, the offer can go live and start getting traffic.</li>
            </ol>
          </div>
        </div>
      </section>

      <section className="container-page py-12 border-t border-line">
        <div className="border border-line-2 bg-[#0a0a0a] p-8 md:p-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
          <div>
            <h2 className="text-lg font-bold text-ink mb-2">Ready to connect your server?</h2>
            <p className="text-[13px] text-ink-muted">
              Questions, or bringing a lot of GPUs? Email founders@apitradex.com.
            </p>
          </div>
          <Link href={SELLER_HOME}>
            <Button size="lg">Start selling <ArrowRight className="w-4 h-4" /></Button>
          </Link>
        </div>
      </section>

      <PageAbout {...ABOUT} />
      <Footer />
    </div>
  );
}
