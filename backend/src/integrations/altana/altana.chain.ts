import { Injectable } from '@nestjs/common';
import {
  createClient,
  deserializeSession,
  isAltanaError,
  signerFromPrivateKey,
  type Client,
  type ExecuteResult,
  type SerializedSession,
} from '@altananetwork/sdk';
import {
  createPublicClient,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey } from 'viem/accounts';

/**
 * The ERC-8021 attribution code every transaction is tagged with
 * ("altana,<code>"): ALTANA_APP_CODE, makbots by default. Read when first
 * needed, after the env is loaded.
 */
export const ALTANA_APP_CODE = () =>
  process.env.ALTANA_APP_CODE?.trim() || 'makbots';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import {
  ALTANA_CHAINS,
  NATIVE_ADDRESS,
  type AltanaChainInfo,
  type Token,
} from './altana-network.js';

/** The ERC-8004 identity registry's owner lookup (agents are ERC-721 tokens). */
const IDENTITY_ABI = parseAbi([
  'function ownerOf(uint256 agentId) view returns (address)',
]);
const AGENT_READS = 4;
const AGENT_READ_GAP_MS = 1_500;

/** A call in a batch the wallet's key signs. */
export type Call = { to: Address; data: Hex; value: bigint };

/** A new session key: its secret, and what goes on-chain. */
export interface NewSessionKey {
  privateKey: Hex;
  address: Address;
  publicKey: Hex;
}

/**
 * What makbots does on Altana's chains itself: reading balances and tokens,
 * and paying with the wallet's key. Granting and revoking need the
 * user's passkey, so they happen in their browser. Kept apart so tests
 * stand in for the chains here.
 */
@Injectable()
export class AltanaChain {
  private client?: Client;

  private sdk(): Client {
    return (this.client ??= createClient({
      chains: ALTANA_CHAINS.map((c) => c.sdk),
      appCode: ALTANA_APP_CODE(),
      // Agents act through sessions; the wallet's own identity is the user's to set.
      agentIdentity: false,
    }));
  }

  newSessionKey(): NewSessionKey {
    const privateKey = generatePrivateKey();
    const signer = signerFromPrivateKey(privateKey);
    return { privateKey, address: signer.address, publicKey: signer.publicKey };
  }

  /** The wallet's native coin and these tokens on a chain, as raw amounts (by token address). */
  async balances(
    chain: AltanaChainInfo,
    wallet: Address,
    tokens: readonly Token[],
  ): Promise<{ native: bigint; tokens: Record<string, bigint> }> {
    const found = await this.sdk().balances({
      wallet,
      tokens: tokens.map((t) => t.address),
      chainId: chain.chainId,
    });
    return {
      native: found.native,
      tokens: Object.fromEntries(
        (found.tokens ?? []).map((t) => [
          t.address.toLowerCase(),
          t.ok ? t.raw : 0n,
        ]),
      ),
    };
  }

  /** A token's symbol and decimals, read from its contract: refused if it isn't one. */
  async tokenInfo(chain: AltanaChainInfo, address: Address): Promise<Token> {
    const client = createPublicClient({
      chain: chain.sdk.chain,
      transport: http(chain.sdk.publicRpcUrl),
    });
    try {
      const [symbol, decimals] = await Promise.all([
        client.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
        client.readContract({
          address,
          abi: erc20Abi,
          functionName: 'decimals',
        }),
      ]);
      return { symbol: symbol.slice(0, 20), address, decimals };
    } catch {
      throw new ToolInputError(
        `There's no token at that address on ${chain.name}.`,
      );
    }
  }

  /**
   * Who owns an agent in a network's ERC-8004 registry, or null if it
   * doesn't exist. Asked a few times: a public node may not have the block
   * it was just registered in yet.
   */
  async agentOwner(
    chain: AltanaChainInfo,
    registry: Address,
    agentId: bigint,
  ): Promise<Address | null> {
    const client = createPublicClient({
      chain: chain.sdk.chain,
      transport: http(chain.sdk.publicRpcUrl),
    });
    for (let attempt = 0; attempt < AGENT_READS; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, AGENT_READ_GAP_MS));
      try {
        return await client.readContract({
          address: registry,
          abi: IDENTITY_ABI,
          functionName: 'ownerOf',
          args: [agentId],
        });
      } catch {
        // Not there (yet, on this node): asked again.
      }
    }
    return null;
  }

  /**
   * Sends a token with the session's key; the account checks the session's
   * permissions on-chain. Refusals come back as
   * IntegrationApiError, in words the agent can pass on.
   */
  async sendToken(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    token: Token,
    to: Address,
    units: bigint,
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      {
        to: token.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'transfer',
          args: [to, units],
        }),
        value: 0n,
      },
    ]);
  }

  /**
   * Sends the network's own coin with the session's key: a call with no
   * data, carrying the value. Refusals as sendToken's.
   */
  async sendNative(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    to: Address,
    units: bigint,
  ): Promise<ExecuteResult> {
    return this.run(chain, stored, privateKey, [
      { to, data: '0x', value: units },
    ]);
  }

  /** The network's gas price now, in wei. */
  gasPrice(chain: AltanaChainInfo): Promise<bigint> {
    return this.publicClient(chain).getGasPrice();
  }

  /**
   * Runs calls as the wallet without sending them (eth_simulateV1, at the
   * latest block): whether each would go through, and how much of each
   * token the wallet would gain or lose (by lowercase address; the
   * network's coin is 0xeeee…). Nothing is signed.
   */
  async simulate(
    chain: AltanaChainInfo,
    wallet: Address,
    calls: { to: Address; data: Hex }[],
  ): Promise<{ ok: boolean; changes: Record<string, bigint> }> {
    const result = await this.publicClient(chain).simulateCalls({
      account: wallet,
      calls,
      traceAssetChanges: true,
    });
    return {
      ok: result.results.every((r) => r.status === 'success'),
      changes: Object.fromEntries(
        result.assetChanges.map((a) => [
          a.token.address.toLowerCase(),
          a.value.diff,
        ]),
      ),
    };
  }

  private publicClient(chain: AltanaChainInfo) {
    return createPublicClient({
      chain: chain.sdk.chain,
      transport: http(chain.sdk.publicRpcUrl),
    });
  }

  /**
   * Runs calls with the session's key; the account checks the session's
   * permissions on-chain. Refusals come back as
   * IntegrationApiError, in words the agent can pass on.
   */
  /**
   * Sends calls another app worked out (Textile's approval and settlement),
   * as one batch with the session's key. The caller checks them first: the
   * key's permissions are what the account enforces on-chain.
   */
  async sendCalls(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    calls: { to: Address; data: Hex }[],
  ): Promise<ExecuteResult> {
    return this.run(
      chain,
      stored,
      privateKey,
      calls.map((c) => ({ ...c, value: 0n })),
    );
  }

  private async run(
    chain: AltanaChainInfo,
    stored: SerializedSession,
    privateKey: Hex,
    calls: Call[],
  ): Promise<ExecuteResult> {
    const session = deserializeSession(
      stored,
      signerFromPrivateKey(privateKey),
    );
    let result: ExecuteResult;
    try {
      result = await this.sdk().execute({
        session,
        chainId: chain.chainId,
        calls,
        feeToken: feeTokensFor(stored, calls),
      });
    } catch (error) {
      if (isAltanaError(error))
        throw new IntegrationApiError(
          400,
          refusal(error.code, error.message, chain),
        );
      throw error;
    }
    if (result.status === 'FAILED')
      throw new IntegrationApiError(
        400,
        "It didn't go through on-chain. Nothing was sent.",
      );
    return result;
  }
}

/** An ERC-20's approve and transfer: calls that spend the token they're made on. */
const SPENDS = ['0x095ea7b3', '0xa9059cbb'];

/**
 * The tokens Altana's relay may take its fee in, best first: those the
 * session caps (it can only pay in those) that these calls don't spend,
 * the network's own coin first, then the ones they spend. Left to itself
 * Altana charges whichever capped token is worth the most, which may be
 * the one the calls spend all of: selling a whole USDT balance then fails
 * for want of USDT for the fee, though the wallet holds CELO. Altana pays
 * with the first of these the wallet holds. Undefined when the session
 * caps nothing (Altana picks).
 */
export function feeTokensFor(
  stored: SerializedSession,
  calls: readonly Call[],
): Address[] | undefined {
  const capped = [
    ...new Set(
      (stored.permissions.spend ?? []).map((c) =>
        (c.token ?? NATIVE_ADDRESS).toLowerCase(),
      ),
    ),
  ];
  if (!capped.length) return undefined;
  const spent = new Set(
    calls.flatMap((c) => [
      ...(SPENDS.includes(c.data.slice(0, 10).toLowerCase())
        ? [c.to.toLowerCase()]
        : []),
      ...(c.value > 0n ? [NATIVE_ADDRESS] : []),
    ]),
  );
  const rank = (t: string) => (spent.has(t) ? 2 : t === NATIVE_ADDRESS ? 0 : 1);
  return capped
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map(({ t }) => getAddress(t));
}

/** Why Altana refused, for the agent to tell the user. */
function refusal(code: string, message: string, chain: AltanaChainInfo) {
  switch (code) {
    case 'spend_limit_exceeded':
      return "That's over the wallet's daily cap, which the wallet enforces itself (it counts everything sent today, UTC, fees included). Nothing was sent: try a smaller amount, or tomorrow. The user can raise the cap in Apps → Altana.";
    case 'session_expired':
      return 'Your access to this wallet has expired. Nothing was sent: the user can allow it again (show them altana_show_limits).';
    case 'call_not_permitted':
      return "Your access to this wallet doesn't cover that token or chain. Nothing was sent: the user can renew the wallet's key to include it (show them altana_show_limits).";
    case 'insufficient_funds':
      // Altana's fee comes out of a token the wallet holds (feeTokensFor).
      return `The wallet doesn't hold enough on ${chain.name} for this and Altana's network fee, which it pays in ${chain.native.symbol} when the wallet has some, otherwise in one of its tokens (spending a whole token balance leaves none of it for the fee). Nothing was sent. Altana said: ${message}`;
    default:
      return `The payment didn't go through: ${message}`;
  }
}
