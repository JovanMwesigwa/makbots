import { Injectable } from '@nestjs/common';
import {
  ExchangeClient,
  HttpTransport,
  InfoClient,
  type IRequestTransport,
} from '@nktkas/hyperliquid';
import type { AbstractWallet } from '@nktkas/hyperliquid/signing';
import {
  HYPERLIQUID_SIGNING,
  hyperliquidTestnet,
} from './hyperliquid-network.js';

/**
 * Hyperliquid's API (through @nktkas/hyperliquid): reading markets and
 * accounts, and an exchange client that signs with a given wallet. Tests
 * replace `transport` with a fake Hyperliquid.
 */
@Injectable()
export class HyperliquidApi {
  readonly transport: IRequestTransport = new HttpTransport({
    isTestnet: hyperliquidTestnet(),
    timeout: 15_000,
  });

  /** Reads markets and accounts. */
  info(): InfoClient {
    return new InfoClient({ transport: this.transport });
  }

  /**
   * Acts on an account, signed by `wallet`: makbots' trading key for
   * orders, or the account's own wallet (Privy) for account actions, which
   * are signed for Arbitrum's chain id (what its Privy policy allows).
   */
  exchange(wallet: AbstractWallet): ExchangeClient {
    return new ExchangeClient({
      transport: this.transport,
      wallet,
      signatureChainId: HYPERLIQUID_SIGNING.chainIdHex,
    });
  }
}
