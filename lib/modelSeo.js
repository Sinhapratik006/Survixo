/** Title, description and questions for a model page, built only from the model's own data. */
const price = (n) => `$${Number(n).toFixed(4).replace(/(\.\d\d)0+$/, '$1')}`;
const count = (n) => Number(n).toLocaleString('en-US');

export function modelSeo(model) {
  const o = model.bestOffer;
  return {
    title: `${model.name} API: Price and Context Window | ApiTradeX`,
    description:
      `Use ${model.name} through an OpenAI-compatible API.` +
      (o ? ` From ${price(o.inputPerM)} input and ${price(o.outputPerM)} output per 1M tokens.` : '') +
      (model.contextWindow ? ` ${count(model.contextWindow)}-token context window.` : ''),
    index: true,
    path: `/market/${encodeURIComponent(model.id)}`,
  };
}

export function modelFaq(model, asOf) {
  const o = model.bestOffer;
  const date = asOf
    ? new Date(`${asOf}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : null;
  return [
    o && {
      q: `How much does the ${model.name} API cost?`,
      a: `${date ? `As of ${date}, the` : 'The'} cheapest ${model.name} offer on ApiTradeX costs ${price(o.inputPerM)} per million input tokens and ${price(o.outputPerM)} per million output tokens. Sellers set their own prices, so the live offers on this page may differ.`,
    },
    model.contextWindow && {
      q: `What is the context window of ${model.name}?`,
      a: `On ApiTradeX, ${model.name} has a context window of ${count(model.contextWindow)} tokens${model.maxOutputTokens ? ` and can write up to ${count(model.maxOutputTokens)} tokens in one reply` : ''}.`,
    },
    {
      q: `How do I use ${model.name} with the OpenAI SDK?`,
      a: `Set the base URL to https://api.apitradex.com/v1, use your ApiTradeX API key, and set the model to "${model.id}". The rest of your chat completions code stays the same.`,
    },
  ].filter(Boolean);
}
