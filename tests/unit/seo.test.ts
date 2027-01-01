/** Checks that search engines get true, complete and matching page data. */
import { describe, expect, it } from 'vitest';
import { FAQ_ITEMS, faqPageLd } from '../../lib/faq.js';
import { modelFaq, modelSeo } from '../../lib/modelSeo.js';
import { toPublicModel } from '../../lib/publicModels.js';
import { ROUTES } from '../../lib/seo.js';
import { buildSitemap } from '../../lib/sitemap.js';

const apiModel = {
  id: 'qwen3.6-35b-a3b',
  name: 'Qwen3.6 35B A3B',
  provider: { id: 'alibaba', name: 'Alibaba Cloud (Qwen)' },
  contextWindow: 65536,
  maxOutputTokens: 32768,
  capabilities: [{ capability: 'chat', status: 'declared' }],
  baseline: null,
  bestOffer: { inputPerM: 0.06, outputPerM: 0.6, sellerName: 'A Person' },
  offerCount: 1,
};

describe('prerendered model data', () => {
  it('leaves seller names out of the page', () => {
    expect(JSON.stringify(toPublicModel(apiModel))).not.toContain('A Person');
  });

  it('states the price, date and context window', () => {
    const model = toPublicModel(apiModel);
    const text = modelFaq(model, '2027-01-01').map((f) => f.a).join(' ');
    expect(text).toContain('As of 1 January 2027');
    expect(text).toContain('$0.06 per million input tokens and $0.60 per million output tokens');
    expect(text).toContain('65,536 tokens');
    expect(modelSeo(model).path).toBe('/market/qwen3.6-35b-a3b');
  });

  it('makes no price claim for a model without an offer', () => {
    const model = toPublicModel({ ...apiModel, bestOffer: null });
    expect(JSON.stringify([modelFaq(model, '2027-01-01'), modelSeo(model)])).not.toContain('$');
  });
});

describe('FAQ', () => {
  it('has unique ids and questions, and marks up every one', () => {
    expect(new Set(FAQ_ITEMS.map((f) => f.id)).size).toBe(FAQ_ITEMS.length);
    expect(new Set(FAQ_ITEMS.map((f) => f.q)).size).toBe(FAQ_ITEMS.length);
    expect(faqPageLd(FAQ_ITEMS).mainEntity).toHaveLength(FAQ_ITEMS.length);
  });
});

describe('sitemap', () => {
  it('lists indexable pages and models, and nothing private', () => {
    const xml = buildSitemap([apiModel]);
    expect(xml).toContain('https://www.apitradex.com/faq<');
    expect(xml).toContain('https://www.apitradex.com/market/qwen3.6-35b-a3b<');
    expect(xml).not.toContain('[id]');
    for (const [path, meta] of Object.entries(ROUTES) as [string, { index: boolean }][]) {
      if (!meta.index) expect(xml).not.toContain(`apitradex.com${path}<`);
    }
  });
});
