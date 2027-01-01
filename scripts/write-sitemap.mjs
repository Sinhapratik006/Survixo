/**
 * Writes public/sitemap.xml: every indexable page in lib/seo.js plus one entry
 * per model. Runs before each web build on Vercel; locally use
 * `npm run sitemap`. If the API does not answer, the existing file is kept.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getPublicModels } from '../lib/publicModels.js';
import { buildSitemap } from '../lib/sitemap.js';

if (process.env.VERCEL || process.argv.includes('--write')) {
  const { models } = await getPublicModels();
  if (models.length) {
    writeFileSync(fileURLToPath(new URL('../public/sitemap.xml', import.meta.url)), buildSitemap(models));
    console.log(`[sitemap] written with ${models.length} model page(s)`);
  } else {
    console.warn('[sitemap] no model data, kept the existing file');
  }
}
