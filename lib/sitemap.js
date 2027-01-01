import { ROUTES, SITE_URL, LAST_UPDATED } from './seo.js';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Sitemap XML for all indexable static routes and the given models. */
export function buildSitemap(models) {
  const pages = Object.entries(ROUTES)
    .filter(([path, meta]) => meta.index && !path.includes('['))
    .map(([path, meta]) => `  <url><loc>${SITE_URL}${path}</loc><lastmod>${meta.updated ?? LAST_UPDATED}</lastmod></url>`);
  const modelPages = models.map((m) => `  <url><loc>${esc(`${SITE_URL}/market/${encodeURIComponent(m.id)}`)}</loc></url>`);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...pages,
    ...modelPages,
    '</urlset>',
    '',
  ].join('\n');
}
