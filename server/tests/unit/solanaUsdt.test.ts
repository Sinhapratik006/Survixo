import { describe, expect, it } from 'vitest';
import { SOLANA_TX_ID, USDT_MINT, usdtReceived } from '../../src/services/solanaUsdt.js';

const WALLET = '5KTG3LaK18hv9u1qgvchhidnbtaHhBDGopyA6oDW4Sme';
const bal = (amount: string, owner = WALLET, mint = USDT_MINT) => ({ owner, mint, uiTokenAmount: { amount } });
const tx = (pre: ReturnType<typeof bal>[], post: ReturnType<typeof bal>[], err: unknown = null) => ({
  blockTime: 1,
  meta: { err, preTokenBalances: pre, postTokenBalances: post },
});

describe('usdtReceived', () => {
  it('reads what the wallet gained, including its first ever transfer', () => {
    expect(usdtReceived(tx([bal('0')], [bal('99998765')]), WALLET)).toBe(99_998_765n);
    expect(usdtReceived(tx([], [bal('49804714')]), WALLET)).toBe(49_804_714n);
    expect(usdtReceived(tx([bal('5000000')], [bal('30004217')]), WALLET)).toBe(25_004_217n);
  });

  it('ignores failed, outgoing, other-token and other-wallet transfers', () => {
    expect(usdtReceived(tx([], [bal('25004217')], { InstructionError: [0, 'x'] }), WALLET)).toBe(0n);
    expect(usdtReceived(tx([bal('25004217')], [bal('0')]), WALLET)).toBe(0n);
    expect(usdtReceived(tx([], [bal('25004217', WALLET, 'FakeUSDTmint')]), WALLET)).toBe(0n);
    expect(usdtReceived(tx([], [bal('25004217', 'someone-else')]), WALLET)).toBe(0n);
    expect(usdtReceived({ blockTime: 1, meta: null }, WALLET)).toBe(0n);
  });

  it('recognises transaction IDs', () => {
    expect(SOLANA_TX_ID.test('5X3FpZCUfY2afyyB1NU7nAcNbdRVCtE9ku3MGCEhSHxzc46UmvoTGNRACioHGBUaj61aRVSsxvCzmMureqaJfvwx')).toBe(true);
    expect(SOLANA_TX_ID.test(WALLET)).toBe(false);
  });
});
