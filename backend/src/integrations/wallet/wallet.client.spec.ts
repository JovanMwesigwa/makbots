import { ToolInputError } from '../integration-tools.js';
import { walletNetworkNamed } from './wallet-network.js';
import { feeRefusal, fromUnits, parseUnits, toUnits } from './wallet.client.js';

describe('wallet amounts', () => {
  it('turns amounts into base units and back, exactly', () => {
    expect(toUnits('1.5', 6)).toBe(1_500_000n);
    expect(toUnits('0.000000000000000001', 18)).toBe(1n);
    expect(toUnits(' 12 ', 6)).toBe(12_000_000n);
    expect(fromUnits(1_500_000n, 6)).toBe('1.5');
    expect(fromUnits(1n, 18)).toBe('0.000000000000000001');
    expect(fromUnits(0n, 6)).toBe('0');
    expect(parseUnits('0', 6)).toBe(0n);
  });

  it('refuses what is not a positive amount it can send', () => {
    for (const bad of ['0', '-1', '1e3', '1,5', '', '0.0000001'])
      expect(() => toUnits(bad, 6)).toThrow(ToolInputError);
  });
});

describe('network fees', () => {
  const base = walletNetworkNamed('base')!;
  const sepolia = walletNetworkNamed('base_sepolia')!;

  it("says what to turn on in Privy when a send can't pay its fee", () => {
    expect(feeRefusal('Sponsorship is not enabled', base)).toContain(
      'Custom gas payment tokens',
    );
    expect(feeRefusal('Wallet has insufficient funds', base)).toContain(
      'Sponsor gas fees',
    );
    expect(feeRefusal('Insufficient gas credits balance', base)).toContain(
      'Billing',
    );
    expect(
      feeRefusal('Wallet has insufficient funds', sepolia),
    ).toBeUndefined();
    expect(feeRefusal('Policy denied', base)).toBeUndefined();
  });
});
