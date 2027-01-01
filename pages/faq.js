import Link from 'next/link';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import { FAQ_GROUPS, FAQ_ITEMS, faqPageLd } from '../lib/faq.js';
import { breadcrumbLd } from '../lib/seo.js';

const LINK = 'text-ink underline underline-offset-2 hover:text-brand-500';

FaqPage.jsonLd = [faqPageLd(FAQ_ITEMS), breadcrumbLd([['FAQ', '/faq']])];

export default function FaqPage() {
  return (
    <div className="min-h-screen bg-canvas dark:bg-navy-950">
      <Navbar />

      <main id="main" className="container-page pt-16 pb-12">
        <div className="max-w-3xl">
          <div className="num">FAQ</div>
          <h1 className="text-h1 text-white mt-4 mb-5">LLM API, pricing and GPU questions, answered</h1>
          <p className="text-[15px] leading-[1.7] text-ink-2">
            Short answers about open-source LLM APIs, token prices, using ApiTradeX and earning from your own GPU.
          </p>
          <nav aria-label="FAQ topics" className="mt-8 flex flex-wrap gap-2">
            {FAQ_GROUPS.map((g) => (
              <a key={g.id} href={`#${g.id}`} className="px-3 py-2 border border-line-2 font-mono text-[12px] text-ink-2 hover:text-ink hover:border-ink-2 transition-colors">
                {g.title}
              </a>
            ))}
          </nav>
        </div>

        {FAQ_GROUPS.map((g) => (
          <section key={g.id} id={g.id} className="mt-14 pt-10 border-t border-line scroll-mt-20">
            <h2 className="text-2xl font-bold tracking-[-0.03em] text-ink mb-8">{g.title}</h2>
            <div className="max-w-3xl space-y-9">
              {g.items.map((f) => (
                <article key={f.id} id={f.id} className="scroll-mt-24">
                  <h3 className="text-[17px] font-semibold text-ink mb-2">{f.q}</h3>
                  <p className="text-[15px] leading-[1.7] text-ink-2">{f.a}</p>
                  {f.link && (
                    <p className="mt-2 text-[14px]">
                      <Link href={f.link.href} className={LINK}>{f.link.text}</Link>
                    </p>
                  )}
                </article>
              ))}
            </div>
          </section>
        ))}

        <p className="mt-14 pt-10 border-t border-line text-[15px] text-ink-2">
          Something missing? Read the <Link href="/docs" className={LINK}>documentation</Link> or email{' '}
          <a href="mailto:binaryfounders@gmail.com" className={LINK}>binaryfounders@gmail.com</a>.
        </p>
      </main>

      <Footer />
    </div>
  );
}
