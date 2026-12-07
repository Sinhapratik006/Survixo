import Link from 'next/link';
import Logo from './Logo';
import { X_PROFILE_URL } from '../lib/seo.js';

const columns = [
  {
    title: 'Product',
    links: [
      { name: 'Marketplace', href: '/marketplace' },
      { name: 'Models & prices', href: '/models' },
      { name: 'Playground', href: '/app/playground' },
    ],
  },
  {
    title: 'Build',
    links: [
      { name: 'API docs', href: '/docs' },
      { name: 'API keys', href: '/app/keys' },
      { name: 'Usage', href: '/app/usage' },
      { name: 'Buyer dashboard', href: '/buyer/marketplace' },
    ],
  },
  {
    title: 'Sell',
    links: [
      { name: 'Sell your GPU', href: '/sell-inference' },
      { name: 'Seller dashboard', href: '/seller/dashboard' },
      { name: 'Create listing', href: '/seller/create' },
      { name: 'Payouts', href: '/seller/payouts' },
    ],
  },
  {
    title: 'Company',
    links: [
      { name: 'Contact', href: 'mailto:founders@apitradex.com' },
      { name: 'X / Twitter', href: X_PROFILE_URL },
    ],
  },
  {
    title: 'Legal',
    links: [
      { name: 'Terms', href: '/legal' },
      { name: 'Privacy', href: '/privacy' },
    ],
  },
];

export default function Footer() {
  return (
    <footer className="mt-[90px] border-t border-line">
      <div className="container-page">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-6 pt-[50px] pb-10">
          <div className="col-span-2 md:col-span-1">
            <Logo className="text-[15px]" size={24} />
            <p className="mt-4 font-mono text-[12.5px] leading-relaxed text-ink-muted max-w-[220px]">
              Buy and sell AI model API keys, and call open-weights models served by independent GPUs through one API.
            </p>
            <a href="mailto:founders@apitradex.com" className="mt-4 block font-mono text-[12px] text-ink-2 hover:text-ink transition-colors">founders@apitradex.com</a>
            <a
              href={X_PROFILE_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="APITradex on X"
              className="mt-3 inline-flex items-center gap-2 font-mono text-[12px] text-ink-2 hover:text-ink transition-colors"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
              </svg>
              @APITradex
            </a>
          </div>
          {columns.map((col) => (
            <div key={col.title}>
              <b className="block mb-3 font-mono text-xs font-normal uppercase tracking-[0.08em] text-ink">
                {col.title}
              </b>
              {col.links.map((l) =>
                l.href.startsWith('/') ? (
                  <Link
                    key={l.name}
                    href={l.href}
                    className="block py-[3px] text-[13.5px] text-ink-muted hover:text-ink transition-colors"
                  >
                    {l.name}
                  </Link>
                ) : (
                  <a
                    key={l.name}
                    href={l.href}
                    {...(l.href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                    className="block py-[3px] text-[13.5px] text-ink-muted hover:text-ink transition-colors"
                  >
                    {l.name}
                  </a>
                ),
              )}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap justify-between gap-3 pb-[26px] font-mono text-xs text-ink-faint">
          <span>&copy; {new Date().getFullYear()} ApiTradeX. All rights reserved.</span>
        </div>

        <div className="giant pb-[30px] select-none" aria-hidden="true">
          APITRADEX
        </div>
      </div>
    </footer>
  );
}
