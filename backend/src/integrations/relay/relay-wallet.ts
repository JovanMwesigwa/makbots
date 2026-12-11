import { Injectable } from '@nestjs/common';
import type { Token } from '../altana/altana-network.js';
import {
  DappWallets,
  type Dapp,
  type DappWallet,
  type WalletKind,
} from '../wallets/dapp-wallets.js';
import {
  PRIVY_RELAY_ORIGINS,
  RELAY_ORIGINS,
  RELAY_SWAP_TOKENS,
} from './relay-network.js';

export {
  amount,
  changeKey,
  isNative,
  NATIVE_OUT,
  type DappChain as RelayChain,
  type DappWallet as RelayWallet,
  type WalletCall,
  type WalletKind,
} from '../wallets/dapp-wallets.js';

/** Relay, for the wallet layer: where money leaves from (and swaps), with each wallet. */
const RELAY: Dapp = {
  name: 'Relay',
  networks: { altana: RELAY_ORIGINS, privy: PRIVY_RELAY_ORIGINS },
  extraTokens: (key) =>
    (RELAY_SWAP_TOKENS[key as keyof typeof RELAY_SWAP_TOKENS] ?? []) as Token[],
};

/** The user's wallets for Relay: DappWallets, on Relay's networks. */
@Injectable()
export class RelayWallets {
  constructor(private readonly wallets: DappWallets) {}

  /** Every network a wallet of this kind could use Relay from, whatever the user has turned on. */
  static networks(kind: WalletKind): string[] {
    return [...RELAY.networks[kind]];
  }

  /** The user's wallets that can use Relay on a network. */
  on(userId: string, chainKey: string): Promise<WalletKind[]> {
    return this.wallets.on(userId, chainKey, RELAY);
  }

  /** The user's wallet for Relay on a network (DappWallets.pick). */
  pick(
    userId: string,
    chainKey: string,
    what: 'swaps' | 'moves money',
    wanted?: WalletKind,
  ): Promise<DappWallet> {
    return this.wallets.pick(
      userId,
      chainKey,
      { ...RELAY, runs: `Relay ${what}` },
      wanted,
    );
  }
}
