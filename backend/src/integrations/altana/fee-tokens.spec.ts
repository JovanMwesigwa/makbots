import type { SerializedSession } from '@altananetwork/sdk';
import { encodeFunctionData, erc20Abi, type Hex } from 'viem';
import { feeTokensFor } from './altana.chain.js';

const USDT = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e';
const USDC = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C';
const NATIVE = '0x0000000000000000000000000000000000000000';
const ROUTER = '0x5615CDAb10dc425a742d643d949a7F474C01abc4';
const FRIEND = '0x2222222222222222222222222222222222222222';

/** A session capping USDC, USDT and the network's coin (no token), in that order. */
const session = {
  walletAddress: FRIEND,
  publicKey: '0x',
  expiry: 0,
  permissions: {
    spend: [
      { token: USDC, limit: '1', period: 'day' },
      { token: USDT, limit: '1', period: 'day' },
      { limit: '1', period: 'day' },
    ],
  },
} as SerializedSession;

const approve = (
  token: string,
): { to: `0x${string}`; data: Hex; value: bigint } => ({
  to: token as `0x${string}`,
  data: encodeFunctionData({
    abi: erc20Abi,
    functionName: 'approve',
    args: [ROUTER, 1n],
  }),
  value: 0n,
});

describe('feeTokensFor', () => {
  it('pays the fee in the coin first, then tokens the calls leave alone, then the ones they spend', () => {
    // Selling USDT on Uniswap: its approval, then the router.
    expect(
      feeTokensFor(session, [
        approve(USDT),
        { to: ROUTER, data: '0x414bf389', value: 0n },
      ]),
    ).toEqual([NATIVE, USDC, USDT]);
  });

  it('keeps the coin for last when the calls send it', () => {
    expect(
      feeTokensFor(session, [{ to: FRIEND, data: '0x', value: 5n }]),
    ).toEqual([USDC, USDT, NATIVE]);
  });

  it('lets Altana pick when the session caps nothing', () => {
    expect(
      feeTokensFor({ ...session, permissions: {} }, [approve(USDT)]),
    ).toBeUndefined();
  });
});
