import MarketDetail from '../../components/MarketDetail';
import { faqPageLd } from '../../lib/faq.js';
import { modelFaq, modelSeo } from '../../lib/modelSeo.js';
import { getPublicModels, IS_EXPORT, REVALIDATE } from '../../lib/publicModels.js';
import { breadcrumbLd } from '../../lib/seo.js';
import MarketViewPage from './view';

/**
 * One prerendered page per model. In a static export, models added after the
 * build are served by /market/view (see the rewrite in vercel.json).
 */
export async function getStaticPaths() {
  const { models } = await getPublicModels();
  return { paths: models.map((m) => ({ params: { id: m.id } })), fallback: IS_EXPORT ? false : 'blocking' };
}

export async function getStaticProps({ params }) {
  const { models, asOf } = await getPublicModels();
  const model = models.find((m) => m.id === params.id);
  if (!model) return { notFound: true, ...REVALIDATE };
  const seo = modelSeo(model);
  return {
    props: {
      model,
      asOf,
      seo,
      jsonLd: [faqPageLd(modelFaq(model, asOf)), breadcrumbLd([['Models', '/models'], [model.name, seo.path]])],
    },
    ...REVALIDATE,
  };
}

export default function MarketPage({ model, asOf }) {
  // Next's router switches /market/view to this page, without props, because the address matches it.
  if (!model) return <MarketViewPage />;
  return <MarketDetail key={model.id} id={model.id} initialModel={model} asOf={asOf} />;
}
