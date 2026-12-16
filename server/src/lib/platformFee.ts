import { env } from '../config/env.js';

/** The platform fee on a seller's inference sales: their agreed rate, or the platform default. 0 is a valid rate. */
export function sellerFeeBps(org: { platformFeeBps: number | null }): number {
  return org.platformFeeBps ?? env.PLATFORM_FEE_BPS;
}
