import type { Request, Response } from 'express';

/** API key resale was permanently removed. Its old endpoints say so instead of doing anything. */
export function keyResaleGone(_req: Request, res: Response) {
  res.status(410).json({ error: { code: 'key_resale_removed', message: 'Buying, selling and using resold API keys is no longer available on ApiTradeX.' } });
}
