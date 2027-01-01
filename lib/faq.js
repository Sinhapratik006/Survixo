/**
 * Questions and answers for /faq. Each answer opens with the direct answer, so
 * it still makes sense when a search engine or AI assistant quotes it alone.
 * Keep the facts in step with the product: fee (PLATFORM_FEE_BPS), smallest
 * top-up (TOP_UP_MIN_USD), payout minimum and schedule.
 */
export const FAQ_GROUPS = [
  {
    id: 'llm-apis',
    title: 'Open-source LLM APIs',
    items: [
      {
        id: 'what-is-an-llm-api',
        q: 'What is an LLM API?',
        a: 'An LLM API lets your software send text to a large language model over the internet and get a reply back. You send a request with your prompt and an API key, and you pay for the tokens used. The model runs on someone else’s GPUs, so you need no special hardware.',
      },
      {
        id: 'what-is-llm-inference',
        q: 'What is LLM inference?',
        a: 'LLM inference is the step where a trained model produces an answer to a prompt. Training teaches the model once; inference happens on every request afterwards. Inference providers run models on GPUs and usually charge per token read (input) and per token written (output).',
      },
      {
        id: 'open-weights-vs-open-source',
        q: 'What is the difference between open-weights and open-source models?',
        a: 'An open-weights model lets you download its trained parameters and run it yourself. A fully open-source model also shares what is needed to study and rebuild it, such as its code and details of its training data, under an open license. Many models called “open source” are really open-weights, so check the license before commercial use.',
      },
      {
        id: 'openai-compatible-api',
        q: 'What is an OpenAI-compatible API?',
        a: 'An OpenAI-compatible API accepts the same request format as OpenAI’s API and returns the same response format. Code written with an OpenAI SDK can use it after you change the base URL, the API key and the model name. It does not mean that the models come from OpenAI.',
      },
      {
        id: 'use-openai-sdk-with-open-source-models',
        q: 'Can I use the OpenAI SDK with open-source models?',
        a: 'Yes. Set the SDK’s base URL to a provider that offers an OpenAI-compatible API, then use that provider’s key and model id. For ApiTradeX the base URL is https://api.apitradex.com/v1.',
        link: { href: '/docs#quickstart', text: 'See the Python, Node.js and curl examples' },
      },
      {
        id: 'api-vs-self-hosting',
        q: 'Is it cheaper to use an LLM API or to host the model yourself?',
        a: 'An API is usually cheaper for low or uneven traffic, because you pay only for the tokens you use. Self-hosting can cost less when a GPU stays busy most of the day, since you pay for the GPU even when it is idle. Compare your monthly token bill with the full monthly cost of the GPU, power and upkeep.',
      },
    ],
  },
  {
    id: 'pricing',
    title: 'Tokens and pricing',
    items: [
      {
        id: 'what-is-a-token',
        q: 'What is a token in an LLM?',
        a: 'A token is a small piece of text, such as a short word, part of a longer word or a punctuation mark. In English, one token is about four characters, so 1,000 tokens is roughly 750 words. The exact count depends on the model and the language.',
      },
      {
        id: 'price-per-million-tokens',
        q: 'What does price per 1 million tokens mean?',
        a: 'It is the cost of processing one million tokens, normally listed separately for input and output. To find the cost of a request, multiply its input tokens by the input price and its output tokens by the output price, add the two, then divide by 1,000,000. For example, 2,000 input tokens at $0.06 and 500 output tokens at $0.60 cost $0.00042.',
      },
      {
        id: 'why-output-tokens-cost-more',
        q: 'Why do output tokens cost more than input tokens?',
        a: 'Output tokens cost more because the model writes them one at a time, and each one needs another pass through the model. Input tokens can be processed together in parallel, which uses the GPU more efficiently.',
      },
      {
        id: 'cheapest-llm-api',
        q: 'What is the cheapest way to use an LLM API?',
        a: 'Use the smallest model that does the job well, keep prompts short, limit the length of replies, and compare prices for the same model between providers. Count retries too: a cheaper model costs more if you often have to ask twice.',
        link: { href: '/models', text: 'Compare the prices on ApiTradeX' },
      },
      {
        id: 'free-llm-api',
        q: 'Is there a free LLM API?',
        a: 'Some providers have free tiers, usually with strict limits, and you can run an open-weights model on your own computer with no API bill. ApiTradeX has no free tier: it is prepaid, the smallest top-up is $5, and you pay only for the tokens you use.',
      },
    ],
  },
  {
    id: 'using-apitradex',
    title: 'Using ApiTradeX',
    items: [
      {
        id: 'what-is-apitradex',
        q: 'What is ApiTradeX?',
        a: 'ApiTradeX is a marketplace for AI inference. Independent sellers run open-weights models on their own servers, and developers call those models through one OpenAI-compatible API. Developers pay per token from a prepaid balance.',
      },
      {
        id: 'how-to-get-an-api-key',
        q: 'How do I get an ApiTradeX API key?',
        a: 'Create an account, add funds, then create a key on the API keys page. Copy it straight away, because the full key is shown only once. Keys start with nxv_ and work only with the ApiTradeX API.',
        link: { href: '/signup', text: 'Create an account' },
      },
      {
        id: 'which-models-are-available',
        q: 'Which models can I use on ApiTradeX?',
        a: 'You can use the open-weights models shown on the Models page with a live offer. The list changes as sellers add or remove offers, so check that page for the current models, prices and context limits.',
        link: { href: '/models', text: 'See the current models' },
      },
      {
        id: 'payment-methods',
        q: 'How do I pay for ApiTradeX?',
        a: 'You add funds to a prepaid balance, and each request is deducted from it. You can pay by card through Dodo Payments or with USDT on the Solana network. The smallest top-up is $5, and there is no subscription.',
      },
      {
        id: 'failed-requests',
        q: 'Am I charged for failed requests?',
        a: 'No. ApiTradeX does not charge for failed attempts. If a seller fails, the router tries another healthy offer for the same model when one is available.',
      },
      {
        id: 'control-llm-api-costs',
        q: 'How can I stop an LLM API from overspending?',
        a: 'Set a spend limit on each API key, use a separate key for each app, and limit the length of replies with max_tokens. On ApiTradeX, a key stops working when it reaches its limit, and the prepaid balance means there is no surprise bill at the end of the month.',
      },
      {
        id: 'prompt-privacy',
        q: 'Does ApiTradeX store my prompts?',
        a: 'Not by default. ApiTradeX records token counts, cost and speed, but does not store prompts or replies unless a workspace owner turns on retention. The seller that runs the model does receive your prompt and handles it under its own terms, so do not send secrets or sensitive personal data.',
        link: { href: '/privacy', text: 'Read the privacy policy' },
      },
    ],
  },
  {
    id: 'selling-gpu-time',
    title: 'Earning from your GPU',
    items: [
      {
        id: 'make-money-with-gpu',
        q: 'Can I make money by renting out my GPU for AI?',
        a: 'Yes, but income is not guaranteed. You can rent out the whole machine on a GPU rental site, or run a model and sell its output per token, which is how ApiTradeX works. What you earn depends on demand, your price, your speed, how long you stay online and your electricity cost.',
        link: { href: '/sell-inference', text: 'See how selling works' },
      },
      {
        id: 'how-much-can-i-earn',
        q: 'How much can I earn by selling AI inference?',
        a: 'Multiply the tokens you serve by your price, then subtract fees and electricity. For example, 10 million output tokens at $0.60 per million is $6.00 in sales; after the 10% ApiTradeX fee you keep $5.40, before your own costs. No traffic means no income.',
      },
      {
        id: 'seller-fee',
        q: 'What fee does ApiTradeX charge sellers?',
        a: 'ApiTradeX takes 10% of each successful request, and the seller keeps 90%. Payouts are made in USDT on Solana every Friday (UTC) once you request one and your balance is at least $25.',
      },
      {
        id: 'vram-to-run-an-llm',
        q: 'How much VRAM do I need to run an LLM?',
        a: 'As a rough guide, multiply the number of parameters by the bytes used for each one, then add about 20% or more for context. A 7-billion-parameter model needs about 14 GB for its weights at 16-bit, 7 GB at 8-bit and 3.5 GB at 4-bit. Long prompts and many users at once need more.',
      },
      {
        id: 'vllm-ollama-or-llama-cpp',
        q: 'Should I use vLLM, Ollama or llama.cpp?',
        a: 'Use vLLM to serve many users at once on a strong GPU, Ollama for the easiest setup, and llama.cpp for smaller or mixed hardware, including running on a CPU. All three can provide an OpenAI-compatible API.',
        link: { href: '/sell-inference#setup', text: 'Get the setup commands' },
      },
      {
        id: 'resell-openai-or-claude-keys',
        q: 'Can I sell my OpenAI or Claude API key?',
        a: 'Not on ApiTradeX. Buying, selling or sharing keys and accounts from other AI providers is not allowed. Sellers can offer only models that they run themselves and have the right to serve.',
      },
    ],
  },
];

export const FAQ_ITEMS = FAQ_GROUPS.flatMap((g) => g.items);

/** schema.org FAQPage node. The text must match what the page shows. */
export function faqPageLd(items) {
  return {
    '@type': 'FAQPage',
    mainEntity: items.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
}
