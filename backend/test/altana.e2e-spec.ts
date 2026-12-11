import { randomUUID } from 'node:crypto';
import {
  signerFromPrivateKey,
  type SerializedSession,
} from '@altananetwork/sdk';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel, type FakeAnswer } from '@nestjs/ai/testing';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AgentModels } from '../src/ai/agent-models.service.js';
import { AppModule } from '../src/app.module.js';
import { AltanaChain } from '../src/integrations/altana/altana.chain.js';
import {
  NATIVE_ADDRESS,
  chainNamed,
  type AltanaChainInfo,
  type Token,
} from '../src/integrations/altana/altana-network.js';
import { ToolInputError } from '../src/integrations/integration-tools.js';
import {
  ChatQueue,
  type ReplyRequest,
} from '../src/conversations/chat-queue.js';
import {
  ChatRealtime,
  type ReplySnapshot,
} from '../src/conversations/chat-realtime.js';
import {
  ReplyRunner,
  type ReplySteps,
} from '../src/conversations/reply-runner.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  EXACT_INPUT_SINGLE,
  UNISWAP,
  type UniswapDeployment,
} from '../src/integrations/uniswap/uniswap-network.js';
import {
  AAVE,
  BORROW,
  REPAY,
  SUPPLY,
  WITHDRAW,
  type AaveDeployment,
} from '../src/integrations/aave/aave-network.js';
import {
  EXECUTE,
  EXECUTE_BATCH,
  TEXTILE,
} from '../src/integrations/textile/textile-network.js';
import { TextileApi } from '../src/integrations/textile/textile.api.js';
import { AaveChain, POOL_ABI } from '../src/integrations/aave/aave.chain.js';
import {
  ROUTER_ABI,
  UniswapChain,
} from '../src/integrations/uniswap/uniswap.chain.js';
import { RelayApi } from '../src/integrations/relay/relay.api.js';
import {
  RELAY_APPROVAL_PROXY,
  RELAY_DEPOSITORY,
} from '../src/integrations/relay/relay-network.js';
import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  toFunctionSelector,
} from 'viem';

/** A plain transfer of the network's coin (the account's empty-calldata selector). */
const NATIVE_TRANSFER = '0xe0e0e0e0';
/** A cap that never binds. */
/** The default daily cap, 100, of a coin with 18 decimals. */
const DAILY_NATIVE = '100000000000000000000';

interface Part {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}
interface Message {
  id: string;
  role: string;
  parts: Part[];
  metadata: { status: string; acting?: true };
}
const WALLET = '0x1111111111111111111111111111111111111111';
const FRIEND = '0x2222222222222222222222222222222222222222';
const USDC = '0x01C5C0122039549AD1493B8220cABEdD739BC44E';
const BASE_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const MAK = '0x3333333333333333333333333333333333333333';
const TX = `0x${'ab'.repeat(32)}`;
const ROUTER = UNISWAP.base_sepolia!.router;
const WETH = UNISWAP.base_sepolia!.wrappedNative.address;
const POOL = AAVE.base_sepolia!.pool;
const A_USDC = '0x4444444444444444444444444444444444444444';
const DEBT_USDC = '0x5555555555555555555555555555555555555555';
/** Aave's own test USDC: another token called USDC. */
const AAVE_USDC = '0x6666666666666666666666666666666666666666';
// Textile on BNB Smart Chain testnet: its USDT (the faucet's) and cNGN.
const BNB_USDT = '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd';
const CNGN = '0x8a078b182bA9649c03982c2a80CDcc81cdc99dA8';
const REACTOR = TEXTILE.bnb_testnet!.reactor;
const CELO_USDC = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C';
const CELO_USDT = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e';
const PROXY_ABI = parseAbi([
  'function transferAndMulticall(address[] tokens, uint256[] amounts, (address target, bool allowFailure, uint256 value, bytes callData)[] calls, address refundTo, address nftRecipient, bytes metadata)',
]);
const DEPOSIT_ABI = parseAbi([
  'function depositErc20(address depositor, address token, uint256 amount, bytes32 id)',
]);

interface Lent {
  kind: 'supply' | 'withdraw' | 'borrow' | 'repay';
  chain: string;
  token: Token;
  amount: bigint;
  to: string;
  allowance?: bigint;
}

/** The wallet's Aave position, in US dollars (8 decimals): nothing supplied or owed. */
const NO_POSITION = {
  collateral: 0n,
  debt: 0n,
  availableBorrows: 0n,
  liquidationThreshold: 0n,
  healthFactor: 2n ** 256n - 1n,
};
const usd = (dollars: number) => BigInt(dollars) * 10n ** 8n;

interface Swapped {
  chain: string;
  tokenIn: Token;
  tokenOut: Token;
  fee: number;
  amountIn: bigint;
  minOut: bigint;
  recipient: string;
}

interface Sent {
  chain: string;
  stored: SerializedSession;
  privateKey: `0x${string}`;
  token: Token;
  to: string;
  units: bigint;
}

// The user's Altana wallet for agents: the passkey wallet made in their
// browser, the chains and tokens they let agents use, a session key per
// agent granted with that passkey, and agents paying with it within its
// spending limits. The chains (AltanaChain) are faked; the reply runs in-process.
describe('Altana (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  const runs: Promise<unknown>[] = [];
  /** What the chat was told live, in order. */
  const published: { conversationId: string; snapshot: ReplySnapshot }[] = [];
  let sent: Sent[] = [];
  let settled: { chain: string; calls: { to: string; data: string }[] }[] = [];
  let swaps: Swapped[] = [];
  let lent: Lent[] = [];
  let position = NO_POSITION;
  /** What the wallet owes Aave of USDC, in its units. */
  let owed = 0n;
  /** The tokens Aave has a market for. */
  let aaveMarkets = [BASE_USDC];
  /** Thousandths of the pool's price a USDC to WETH swap gets (a moved price is lower). */
  let priceFactor = 995n;
  const real = new AltanaChain();
  const stable = (t: Token) => t.symbol === 'USDC' || t.symbol === 'USDT';
  /** How a swap run before sending comes out: as quoted, short of the minimum, taking another token, or not run at all. */
  let simulated: 'ok' | 'short' | 'drain' | 'down' = 'ok';
  let simulations = 0;
  /** The last same-chain swap Relay quoted: what goes in, and what comes out. */
  let relaySwap = { tokenIn: '', tokenOut: '', units: 0n, out: 0n };
  const chain = {
    newSessionKey: () => real.newSessionKey(),
    balances: async (
      _chain: AltanaChainInfo,
      _wallet: string,
      tokens: Token[],
    ) => ({
      native: 2_500_000_000_000_000_000n,
      tokens: Object.fromEntries(
        tokens.map((t) => [
          t.address.toLowerCase(),
          t.address === DEBT_USDC ? owed : 125n * 10n ** BigInt(t.decimals - 1),
        ]),
      ),
    }),
    tokenInfo: async (c: AltanaChainInfo, address: string) => {
      if (address.toLowerCase() === CNGN.toLowerCase())
        return { symbol: 'cNGN', address, decimals: 6 };
      if (address.toLowerCase() === AAVE_USDC.toLowerCase())
        return { symbol: 'USDC', address, decimals: 6 };
      if (address.toLowerCase() !== MAK.toLowerCase())
        throw new ToolInputError(
          `There's no token at that address on ${c.name}.`,
        );
      return { symbol: 'MAK', address, decimals: 2 };
    },
    sendToken: async (
      c: AltanaChainInfo,
      stored: SerializedSession,
      privateKey: `0x${string}`,
      token: Token,
      to: string,
      units: bigint,
    ) => {
      sent.push({ chain: c.key, stored, privateKey, token, to, units });
      return { callsId: TX, transactionHash: TX, status: 'CONFIRMED' as const };
    },
    sendNative: async (
      c: AltanaChainInfo,
      stored: SerializedSession,
      privateKey: `0x${string}`,
      to: string,
      units: bigint,
    ) => {
      sent.push({
        chain: c.key,
        stored,
        privateKey,
        token: { ...c.native, address: NATIVE_ADDRESS },
        to,
        units,
      });
      return { callsId: TX, transactionHash: TX, status: 'CONFIRMED' as const };
    },
    gasPrice: async () => 1_000_000_000n,
    // The wallet is agent 7 in each registry; agent 8 is someone else's.
    agentOwner: async (_c: AltanaChainInfo, _r: string, agentId: bigint) =>
      agentId === 7n
        ? WALLET
        : agentId === 8n
          ? '0x2222222222222222222222222222222222222222'
          : null,
    simulate: async (
      _c: AltanaChainInfo,
      _wallet: string,
      calls: { to: string; data: `0x${string}` }[],
    ) => {
      simulations++;
      if (simulated === 'down') throw new Error('eth_simulateV1 unsupported');
      // What a deposit after the swap (a bridge swapping first) takes of what it got.
      const deposited = calls
        .filter((c) => c.to.toLowerCase() === RELAY_DEPOSITORY.toLowerCase())
        .reduce(
          (sum, c) =>
            sum +
            (decodeFunctionData({ abi: DEPOSIT_ABI, data: c.data })
              .args[2] as bigint),
          0n,
        );
      return {
        ok: true,
        changes: {
          [relaySwap.tokenIn.toLowerCase()]: -relaySwap.units,
          [relaySwap.tokenOut.toLowerCase()]:
            (simulated === 'short' ? relaySwap.out / 2n : relaySwap.out) -
            deposited,
          ...(simulated === 'drain' && { [WETH.toLowerCase()]: -1n }),
        },
      };
    },
    sendCalls: async (
      c: AltanaChainInfo,
      _stored: SerializedSession,
      _pk: `0x${string}`,
      calls: { to: string; data: `0x${string}` }[],
    ) => {
      // Uniswap's: the router's swap.
      const router = UNISWAP[c.key]?.router.toLowerCase();
      const swapCall = calls.find((x) => x.to.toLowerCase() === router);
      if (swapCall) {
        const [p] = decodeFunctionData({
          abi: ROUTER_ABI,
          data: swapCall.data,
        }).args;
        swaps.push({
          chain: c.key,
          tokenIn: { address: p.tokenIn } as Token,
          tokenOut: { address: p.tokenOut } as Token,
          fee: p.fee,
          amountIn: p.amountIn,
          minOut: p.amountOutMinimum,
          recipient: p.recipient,
        });
        return {
          callsId: TX,
          transactionHash: TX,
          status: 'CONFIRMED' as const,
        };
      }
      // Aave's: what was lent or taken out, and what the Pool could take.
      const pool = AAVE[c.key]?.pool.toLowerCase();
      const call = calls.find((x) => x.to.toLowerCase() === pool);
      if (!call) {
        settled.push({ chain: c.key, calls });
        return {
          callsId: TX,
          transactionHash: TX,
          status: 'CONFIRMED' as const,
        };
      }
      const { functionName, args } = decodeFunctionData({
        abi: POOL_ABI,
        data: call.data,
      });
      const approve = calls.find((x) => x !== call);
      const allowance = approve
        ? (decodeFunctionData({ abi: erc20Abi, data: approve.data })
            .args[1] as bigint)
        : undefined;
      const [asset, units] = args as unknown as [string, bigint];
      const to = (
        functionName === 'withdraw'
          ? args[2]
          : functionName === 'borrow'
            ? args[4]
            : args[functionName === 'supply' ? 2 : 3]
      ) as string;
      lent.push({
        kind: functionName as Lent['kind'],
        chain: c.key,
        token: { address: asset } as Token,
        amount: units,
        to,
        ...(functionName === 'repay' && { allowance }),
      });
      return { callsId: TX, transactionHash: TX, status: 'CONFIRMED' as const };
    },
  };

  const uniswapChain = {
    // 1 WETH for 2000 USDC (for USDC to WETH), in the 0.05% pool: a swap this size moves
    // the price 0.5%, a tiny one not at all.
    quote: async (
      _client: unknown,
      _u: UniswapDeployment,
      tokenIn: Token,
      tokenOut: Token,
      amountIn: bigint,
    ) =>
      // Stablecoins: 1 for 1, less 0.3%.
      stable(tokenIn) && stable(tokenOut)
        ? {
            amountOut: (amountIn * 997n) / 1000n,
            fee: 100,
            gasEstimate: 100_000n,
          }
        : // No pool with MAK.
          tokenIn.symbol !== 'MAK' && tokenOut.symbol !== 'MAK'
          ? {
              amountOut: (amountIn * 10n ** 12n * priceFactor) / 2000n / 1000n,
              fee: 500,
              gasEstimate: 100_000n,
            }
          : null,
    quoteAt: async (
      _client: unknown,
      _u: UniswapDeployment,
      _in: Token,
      _out: Token,
      amountIn: bigint,
      fee: number,
    ) => ({
      amountOut:
        stable(_in) && stable(_out)
          ? amountIn
          : (amountIn * 10n ** 12n) / 2000n,
      fee,
      gasEstimate: 100_000n,
    }),
  };

  // Aave has a USDC market (3% a year to supply, 5% to borrow, 82.5% of
  // it can be borrowed against), none for MAK.
  const aaveChain = {
    reserve: async (_client: unknown, _a: AaveDeployment, asset: string) =>
      aaveMarkets.some((m) => m.toLowerCase() === asset.toLowerCase())
        ? {
            aToken: A_USDC,
            debtToken: DEBT_USDC,
            liquidityRate: 3n * 10n ** 25n,
            borrowRate: 5n * 10n ** 25n,
            ltv: 8250n,
            liquidationThreshold: 8600n,
            borrowingEnabled: true,
            active: true,
            frozen: false,
            paused: false,
          }
        : null,
    account: async () => position,
    // A dollar a USDC.
    price: async () => usd(1),
  };

  const http = () => request(app.getHttpServer());

  async function account(label: string) {
    const email = `${label}-${randomUUID()}@test.local`;
    emails.push(email);
    const { body } = await http()
      .post('/auth/register')
      .send({ email, password: 'password123' })
      .expect(201);
    const token = body.accessToken as string;
    const orgs = await http()
      .get('/organisations')
      .auth(token, { type: 'bearer' });
    const orgId = orgs.body[0].id as string;
    const agents = await http()
      .get(`/organisations/${orgId}/agents`)
      .auth(token, { type: 'bearer' });
    const agentId = agents.body[0].id as string;
    await prisma.agent.update({
      where: { id: agentId },
      data: { tools: ['altana'] },
    });
    return { token, orgId, agentId };
  }

  const as = (token: string) => ({
    post: (path: string) => http().post(path).auth(token, { type: 'bearer' }),
    get: (path: string) => http().get(path).auth(token, { type: 'bearer' }),
    put: (path: string) => http().put(path).auth(token, { type: 'bearer' }),
    delete: (path: string) =>
      http().delete(path).auth(token, { type: 'bearer' }),
  });

  /** Connected, and the agent may see the wallet. */
  async function connect(
    me: { token: string; agentId: string },
    chains?: string[],
  ) {
    await as(me.token)
      .post('/integrations/altana/wallet')
      // Its agents start on the networks it's made on (testnets, here).
      .send({ address: WALLET, chains, enabled: chains })
      .expect(200);
    await as(me.token)
      .put(`/integrations/altana/grants/${me.agentId}`)
      .send({ permissions: ['view'] })
      .expect(200);
  }

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    return {
      /** Sends once no run is going, as the chat's composer does. */
      send: async (id: string, text: string) => {
        for (let i = 0; i < 200; i++) {
          const res = await http()
            .get(`${base}/${id}`)
            .auth(token, { type: 'bearer' });
          if (res.status === 404 || !res.body.running) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        return http()
          .post(`${base}/${id}/messages`)
          .auth(token, { type: 'bearer' })
          .send({ text, timeZone: 'Europe/Berlin' })
          .expect(202);
      },
      settled: async (id: string, n: number) => {
        for (let i = 0; i < 200; i++) {
          const { body } = await http()
            .get(`${base}/${id}`)
            .auth(token, { type: 'bearer' })
            .expect(200);
          const messages = body.messages as Message[];
          if (
            messages.length >= n &&
            messages.every((m) => m.metadata.status !== 'streaming')
          )
            return messages;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error('The thread never settled');
      },
      decide: (id: string, approvalId: string, body: object) =>
        http()
          .post(`${base}/${id}/approvals/${approvalId}`)
          .auth(token, { type: 'bearer' })
          .send(body)
          .expect(201),
    };
  }

  const outputs = (m: Message, tool: string) =>
    m.parts.filter((p) => p.type === `tool-${tool}`).map((p) => p.output);

  // Textile's API: cNGN at 1450 a USDT, 2 bps fee; the firm price as
  // `firmFactor` thousandths of it; `tamper` changes what it hands back.
  let firmFactor = 1000n;
  let tamper: 'swap-target' | undefined;
  let submitted: string[] = [];
  const textile = {
    configured: () => true,
    pairs: async () => [
      {
        sellToken: BNB_USDT.toLowerCase(),
        buyToken: CNGN.toLowerCase(),
        sellDecimals: 18,
        buyDecimals: 6,
        minSellAmount: '100000000000000',
        maxSellAmount: '10000000000000000000',
      },
      {
        sellToken: CNGN.toLowerCase(),
        buyToken: BNB_USDT.toLowerCase(),
        sellDecimals: 6,
        buyDecimals: 18,
        minSellAmount: '144816',
        maxSellAmount: '9600155905',
      },
    ],
    preview: async (b: { sellAmount: string }) => {
      const sell = BigInt(b.sellAmount);
      return {
        status: 'preview' as const,
        sellAmount: b.sellAmount,
        buyAmount: ((sell * 1450n) / 10n ** 12n).toString(),
        feeAmount: ((sell * 2n) / 10_000n).toString(),
        takerPays: b.sellAmount,
      };
    },
    request: async (
      _mainnet: boolean,
      b: { sellAmount: string; taker: string; chainId: number },
    ) => {
      const sell = BigInt(b.sellAmount);
      return {
        status: 'quoted' as const,
        rfqId: 'rfq-1',
        claimToken: 'claim-1',
        quote: {
          sellAmount: b.sellAmount,
          buyAmount: (
            (sell * 1450n * firmFactor) /
            1000n /
            10n ** 12n
          ).toString(),
          feeAmount: ((sell * 2n) / 10_000n).toString(),
          takerPays: b.sellAmount,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          reactor: REACTOR,
          spender: REACTOR,
          taker: b.taker,
        },
        transactions: {
          approval: {
            to: BNB_USDT,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [REACTOR, sell],
            }),
            value: '0',
            chainId: b.chainId,
          },
          swap: {
            to: tamper === 'swap-target' ? FRIEND : REACTOR,
            data: `${toFunctionSelector(EXECUTE)}${'00'.repeat(64)}`,
            value: '0',
            chainId: b.chainId,
          },
        },
      };
    },
    submit: async (
      _mainnet: boolean,
      _id: string,
      _claim: string,
      hash: string,
    ) => {
      submitted.push(hash);
    },
  };

  // Relay's API: 99.6% arrives, $0.041 in fees, in 2 seconds; `relayTamper`
  // changes the deposit it hands back, `relayFactor` the price.
  let relayFactor = 996n;
  let relayTamper: 'depositor' | 'target' | 'swap' | undefined;
  let relayQuotes: Record<string, unknown>[] = [];
  const relay = {
    configured: () => true,
    quote: async (b: {
      user: string;
      originChainId: number;
      destinationChainId: number;
      originCurrency: string;
      destinationCurrency: string;
      amount: string;
    }) => {
      relayQuotes.push(b);
      const units = BigInt(b.amount);
      if (b.originChainId === b.destinationChainId) {
        // A swap on one chain: 99.8% of it, through the approval proxy.
        const out = (units * 998n) / 1000n;
        relaySwap = {
          tokenIn: b.originCurrency,
          tokenOut: b.destinationCurrency,
          units,
          out,
        };
        const user = b.user as `0x${string}`;
        return {
          requestId: '0xswap',
          steps: [
            {
              id: 'approve',
              data: {
                to: b.originCurrency,
                data: encodeFunctionData({
                  abi: erc20Abi,
                  functionName: 'approve',
                  args: [RELAY_APPROVAL_PROXY, units],
                }),
                value: '0',
                chainId: b.originChainId,
              },
            },
            {
              id: 'swap',
              data: {
                to: RELAY_APPROVAL_PROXY,
                data: encodeFunctionData({
                  abi: PROXY_ABI,
                  args: [
                    [b.originCurrency as `0x${string}`],
                    [units],
                    [],
                    relayTamper === 'depositor' ? FRIEND : user,
                    user,
                    '0x',
                  ],
                }),
                value: '0',
                chainId: b.originChainId,
              },
            },
          ],
          fees: { platform: { usd: '0.001' } },
          details: { currencyOut: { amount: out.toString() } },
        };
      }
      const deposit = {
        to: relayTamper === 'target' ? FRIEND : RELAY_DEPOSITORY,
        data:
          relayTamper === 'swap' ||
          b.originCurrency.toLowerCase() === CELO_USDT.toLowerCase()
            ? `0xf9e4bab4${'00'.repeat(96)}`
            : encodeFunctionData({
                abi: DEPOSIT_ABI,
                args: [
                  (relayTamper === 'depositor'
                    ? FRIEND
                    : b.user) as `0x${string}`,
                  b.originCurrency as `0x${string}`,
                  units,
                  `0x${'cd'.repeat(32)}`,
                ],
              }),
        value: '0',
        chainId: b.originChainId,
      };
      return {
        requestId: '0xrequest',
        steps: [
          {
            id: 'approve',
            kind: 'transaction',
            data: {
              to: b.originCurrency,
              data: encodeFunctionData({
                abi: erc20Abi,
                functionName: 'approve',
                args: [RELAY_DEPOSITORY, units],
              }),
              value: '0',
              chainId: b.originChainId,
            },
          },
          { id: 'deposit', kind: 'transaction', data: deposit },
        ],
        fees: { platform: { usd: '0.04' }, app: { usd: '0' } },
        originGas: { usd: '0.001' },
        details: {
          currencyOut: { amount: ((units * relayFactor) / 1000n).toString() },
          timeEstimate: 2,
        },
      };
    },
    status: async () => ({ status: 'success' as const, txHashes: [TX] }),
  };

  beforeAll(async () => {
    // Base Sepolia is where Uniswap, Aave and Textile have test deployments:
    // turned on here, though it's coming soon in the app.
    process.env.ALTANA_SOON_CHAINS = '';
    const steps: ReplySteps = {
      run: (_id, fn) => fn(),
      waitForDecision: () => new Promise((r) => setTimeout(r, 25)),
      maxWaits: 400,
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .overrideProvider(AgentModels)
      .useValue({
        forAgent: async () => ({
          model,
          provider: 'ANTHROPIC',
          modelId: 'fake-model',
        }),
        fallbacksFor: async () => [],
      })
      .overrideProvider(ChatQueue)
      .useFactory({
        factory: (runner: ReplyRunner) => ({
          enqueue: async (req: ReplyRequest) => {
            runs.push(runner.run(req, steps));
          },
          decided: async () => undefined,
        }),
        inject: [ReplyRunner],
      })
      .overrideProvider(ChatRealtime)
      .useValue({
        publish: async (conversationId: string, snapshot: ReplySnapshot) => {
          published.push({ conversationId, snapshot });
        },
        publishRun: async () => undefined,
        replyStarted: () => undefined,
        token: async () => ({}),
      })
      .overrideProvider(AltanaChain)
      .useValue(chain)
      .overrideProvider(AaveChain)
      .useValue(aaveChain)
      .overrideProvider(UniswapChain)
      .useValue(uniswapChain)
      .overrideProvider(TextileApi)
      .useValue(textile)
      .overrideProvider(RelayApi)
      .useValue(relay)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    settled = [];
    submitted = [];
    firmFactor = 1000n;
    tamper = undefined;
    relayFactor = 996n;
    relayTamper = undefined;
    relayQuotes = [];
    simulated = 'ok';
    simulations = 0;
    sent = [];
    swaps = [];
    lent = [];
    position = NO_POSITION;
    owed = 0n;
    aaveMarkets = [BASE_USDC];
  });

  afterEach(async () => {
    await Promise.allSettled(runs.splice(0));
    answers = [];
  });

  afterAll(async () => {
    delete process.env.ALTANA_SOON_CHAINS;
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
  });

  it("starts a new wallet's agents on the main networks, with Base coming soon", async () => {
    process.env.ALTANA_SOON_CHAINS = 'base';
    try {
      const me = await account('mainnets');
      // Made on every network, nothing picked: the main networks that work.
      await as(me.token)
        .post('/integrations/altana/wallet')
        .send({
          address: WALLET,
          chains: [
            'celo_sepolia',
            'celo',
            'bnb_testnet',
            'bnb',
            'base_sepolia',
            'ethereum',
          ],
        })
        .expect(200);
      const { body } = await as(me.token)
        .get('/integrations/altana/settings')
        .expect(200);
      expect(
        body.chains.map(
          (c: { key: string; enabled: boolean; soon: boolean }) => [
            c.key,
            c.enabled,
            c.soon,
          ],
        ),
      ).toEqual([
        ['celo_sepolia', false, false],
        ['celo', true, false],
        ['bnb_testnet', false, false],
        ['bnb', true, false],
        ['base_sepolia', false, true],
        ['ethereum', true, false],
      ]);
      // Base can't be turned on yet.
      await as(me.token)
        .put('/integrations/altana/settings')
        .send({ chains: ['celo', 'base_sepolia'], assets: ['USDC'] })
        .expect(400)
        .expect((res) =>
          expect(res.body.message).toBe("That chain isn't available yet."),
        );
    } finally {
      process.env.ALTANA_SOON_CHAINS = '';
    }
  });

  it('lets the user choose chains and tokens, and grants an agent capped sessions on each, which it pays with until revoked', async () => {
    const me = await account('pay');
    await connect(me, ['celo_sepolia', 'base_sepolia']);
    const listed = await as(me.token).get('/integrations').expect(200);
    expect(listed.body).toEqual([
      expect.objectContaining({
        provider: 'altana',
        accountEmail: WALLET,
        network: 'Celo Sepolia, Base Sepolia',
      }),
    ]);
    // Each app's kind, and where each dapp runs.
    const { body: apps } = await as(me.token)
      .get('/integrations/apps')
      .expect(200);
    expect(apps).toContainEqual({
      key: 'gmail',
      name: 'Gmail',
      category: 'email',
    });
    expect(apps).toContainEqual(
      expect.objectContaining({
        key: 'textile',
        category: 'dapp',
        chains: expect.arrayContaining([
          { key: 'celo', name: 'Celo', family: 'celo', mainnet: true },
          {
            key: 'bnb_testnet',
            name: 'BNB Smart Chain testnet',
            family: 'bnb',
            mainnet: false,
          },
        ]),
      }),
    );

    // A new wallet: every chain it was made on, USDC and USDT.
    const { body: settings } = await as(me.token)
      .get('/integrations/altana/settings')
      .expect(200);
    expect(
      (
        settings.chains as {
          key: string;
          onWallet: boolean;
          enabled: boolean;
        }[]
      ).map((c) => [c.key, c.onWallet, c.enabled]),
    ).toEqual([
      ['celo_sepolia', true, true],
      ['celo', false, false],
      ['bnb_testnet', false, false],
      ['bnb', false, false],
      ['base_sepolia', true, true],
      ['ethereum', false, false],
    ]);
    expect(settings.assets).toEqual([
      { symbol: 'USDC', enabled: true },
      { symbol: 'USDT', enabled: true },
    ]);
    // A chain the wallet wasn't made on can't be turned on.
    await as(me.token)
      .put('/integrations/altana/settings')
      .send({ chains: ['bnb_testnet'], assets: ['USDC'] })
      .expect(400);
    await as(me.token)
      .put('/integrations/altana/settings')
      .send({ chains: ['celo_sepolia', 'base_sepolia'], assets: ['USDC'] })
      .expect(200);
    // One network per chain: its testnet or its mainnet.
    const other = await account('mainnet');
    await connect(other, ['celo_sepolia', 'celo']);
    await as(other.token)
      .put('/integrations/altana/settings')
      .send({ chains: ['celo_sepolia', 'celo'], assets: ['USDC'] })
      .expect(400);
    const { body: onMainnet } = await as(other.token)
      .put('/integrations/altana/settings')
      .send({ chains: ['celo'], assets: ['USDC'] })
      .expect(200);
    expect(
      (onMainnet.chains as { key: string; enabled: boolean }[])
        .filter((c) => c.enabled)
        .map((c) => c.key),
    ).toEqual(['celo']);
    // A wallet made from the chat with the networks picked there: those on,
    // one per chain.
    const picked = await account('picked');
    const { body: made } = await as(picked.token)
      .post('/integrations/altana/wallet')
      .send({
        address: WALLET,
        chains: [
          'celo_sepolia',
          'celo',
          'bnb_testnet',
          'bnb',
          'base_sepolia',
          'ethereum',
        ],
        enabled: ['celo', 'celo_sepolia', 'base_sepolia'],
      })
      .expect(200);
    expect(
      (made.settings.chains as { key: string; enabled: boolean }[])
        .filter((c) => c.enabled)
        .map((c) => c.key),
    ).toEqual(['celo', 'base_sepolia']);
    // A token of their own, read from its contract; not twice, not a non-token.
    await as(me.token)
      .post('/integrations/altana/tokens')
      .send({ chain: 'base_sepolia', address: MAK })
      .expect(200);
    await as(me.token)
      .post('/integrations/altana/tokens')
      .send({ chain: 'base_sepolia', address: MAK })
      .expect(409);
    await as(me.token)
      .post('/integrations/altana/tokens')
      .send({ chain: 'base_sepolia', address: FRIEND })
      .expect(400);
    await as(me.token)
      .post('/integrations/altana/tokens')
      .send({ chain: 'bnb_testnet', address: MAK })
      .expect(400);

    // The key to grant with the passkey, chain by chain: transfers of the
    // network's coin and the tokens on there only, each capped at the
    // wallet's daily cap (100 by default), which the account enforces.
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    expect(toGrant.sessions).toEqual([
      {
        chainId: 11142220,
        session: expect.objectContaining({
          walletAddress: WALLET,
          publicKey: toGrant.publicKey,
          permissions: {
            calls: [
              { signature: NATIVE_TRANSFER },
              { to: USDC, signature: 'transfer(address,uint256)' },
            ],
            spend: [
              { token: USDC, limit: '100000000', period: 'day' },
              { limit: DAILY_NATIVE, period: 'day' },
            ],
          },
        }),
      },
      {
        chainId: 84532,
        session: expect.objectContaining({
          permissions: {
            calls: [
              { signature: NATIVE_TRANSFER },
              { to: BASE_USDC, signature: 'transfer(address,uint256)' },
              { to: MAK, signature: 'transfer(address,uint256)' },
              // Uniswap and Aave run on Base Sepolia: approving them, the
              // router's swaps, and the Pool's supply and withdraw.
              { to: BASE_USDC, signature: 'approve(address,uint256)' },
              { to: MAK, signature: 'approve(address,uint256)' },
              { to: ROUTER, signature: EXACT_INPUT_SINGLE },
              { to: POOL, signature: SUPPLY },
              { to: POOL, signature: WITHDRAW },
              { to: POOL, signature: BORROW },
              { to: POOL, signature: REPAY },
              {
                to: TEXTILE.base_sepolia!.reactor,
                signature: EXECUTE,
              },
              {
                to: TEXTILE.base_sepolia!.reactor,
                signature: EXECUTE_BATCH,
              },
            ],
            spend: [
              { token: BASE_USDC, limit: '100000000', period: 'day' },
              // MAK has 2 decimals.
              { token: MAK, limit: '10000', period: 'day' },
              { limit: DAILY_NATIVE, period: 'day' },
            ],
          },
        }),
      },
    ]);
    const row = await prisma.walletSession.findUniqueOrThrow({
      where: { id: toGrant.id as string },
    });
    expect(row.encryptedKey).not.toContain(toGrant.keyAddress.slice(2));
    // Waiting for the passkey: the wallet has no key yet.
    expect(
      (await as(me.token).get('/integrations/altana/key').expect(200)).body,
    ).toEqual({ key: null, needs: 'new' });

    // Granted: the wallet's key, for every agent the user lets send.
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({ transactionHash: TX })
      .expect(200);
    expect(
      (await as(me.token).get('/integrations/altana/key').expect(200)).body,
    ).toEqual({
      key: expect.objectContaining({
        id: toGrant.id,
        status: 'active',
        covers: [
          { chain: 'Celo Sepolia', tokens: ['USDC'] },
          { chain: 'Base Sepolia', tokens: ['USDC', 'MAK'] },
        ],
      }),
      needs: null,
    });
    await as(me.token)
      .put(`/integrations/altana/grants/${me.agentId}`)
      .send({ permissions: ['view', 'send'] })
      .expect(200);

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const pay = (n: number, input: Record<string, string>) => ({
      id: `send-${n}`,
      name: 'altana_send',
      input,
    });
    answers = [
      { toolCalls: [{ id: 'bal-1', name: 'altana_get_balance', input: {} }] },
      {
        toolCalls: [
          pay(1, {
            chain: 'celo_sepolia',
            token: 'USDC',
            amount: '1.5',
            to: 'nope',
          }),
          pay(2, {
            chain: 'celo_sepolia',
            token: 'USDT',
            amount: '1',
            to: FRIEND,
          }),
          pay(3, {
            chain: 'bnb_testnet',
            token: 'USDC',
            amount: '1',
            to: FRIEND,
          }),
          pay(4, {
            chain: 'celo_sepolia',
            token: 'usdc',
            amount: '1.5',
            to: FRIEND,
          }),
          pay(5, {
            chain: 'base_sepolia',
            token: MAK,
            amount: '2.25',
            to: FRIEND,
          }),
          // The network's own coin, by its symbol.
          pay(6, {
            chain: 'celo_sepolia',
            token: 'celo',
            amount: '0.5',
            to: FRIEND,
          }),
        ],
      },
      'Approve them and they go.',
      'Both sent.',
    ];
    await c.send(id, 'Send my friend 1.5 USDC on Celo and 2.25 MAK on Base');
    const [, reply] = await c.settled(id, 2);
    expect(outputs(reply, 'altana_get_balance')[0]).toMatchObject({
      address: WALLET,
      chains: [
        {
          chain: 'celo_sepolia',
          network: 'testnet',
          balances: { CELO: '2.5', USDC: '12.5' },
          youMaySend: ['CELO', 'USDC'],
        },
        {
          chain: 'base_sepolia',
          balances: { ETH: '2.5', USDC: '12.5', MAK: '12.5' },
          youMaySend: ['ETH', 'USDC', 'MAK'],
        },
      ],
      yourSpendingLimit: 'None',
    });
    const [noAddress, notToken, notChain, onCelo, onBase, coin] = outputs(
      reply,
      'altana_send',
    );
    expect(noAddress).toEqual({
      error: expect.stringContaining("isn't an address"),
    });
    expect(notToken).toEqual({
      error:
        'On Celo Sepolia you can send: CELO, USDC, or any token by its contract address.',
    });
    expect(notChain).toEqual({
      error: expect.stringContaining(
        'celo_sepolia (Celo Sepolia), base_sepolia',
      ),
    });
    // Each payment waits for the user, as a checkout card: nothing sent yet.
    expect(onCelo).toMatchObject({
      action: 'altana_send',
      status: 'pending',
      title: 'Send 1.5 USDC',
      input: {
        checkout: {
          chain: {
            key: 'celo_sepolia',
            name: 'Celo Sepolia',
            family: 'celo',
            mainnet: false,
          },
          wallet: WALLET,
          token: { symbol: 'USDC', amount: '1.5' },
          to: FRIEND,
          balanceAfter: '11 USDC',
          networkFee: 'about 0.000215 CELO',
        },
      },
    });
    expect(onBase).toMatchObject({
      status: 'pending',
      title: 'Send 2.25 MAK',
    });
    expect(coin).toMatchObject({
      status: 'pending',
      title: 'Send 0.5 CELO',
      input: {
        checkout: {
          token: { symbol: 'CELO', amount: '0.5' },
          balanceAfter: '2 CELO',
        },
      },
    });
    expect(coin).not.toHaveProperty('input.checkout.needsKey');
    expect(sent).toEqual([]);
    for (const card of [onCelo, onBase, coin] as { approvalId: string }[])
      await c.decide(id, card.approvalId, { approved: true });
    const thread = await c.settled(id, 3);
    const [, , , approvedCelo, approvedBase, approvedCoin] = outputs(
      thread[1],
      'altana_send',
    );
    expect(approvedCelo).toMatchObject({
      status: 'approved',
      result: {
        sent: {
          amount: '1.5 USDC',
          to: FRIEND,
          chain: 'Celo Sepolia',
          link: `https://sepolia.celoscan.io/tx/${TX}`,
        },
      },
    });
    expect(approvedBase).toMatchObject({
      status: 'approved',
      result: {
        sent: {
          amount: '2.25 MAK',
          chain: 'Base Sepolia',
          link: `https://sepolia.basescan.org/tx/${TX}`,
        },
      },
    });
    expect(approvedCoin).toMatchObject({
      status: 'approved',
      result: { sent: { amount: '0.5 CELO', chain: 'Celo Sepolia' } },
    });
    // Paid with the wallet's key, exactly as granted on each chain.
    sent.sort(
      (a, b) =>
        (a.chain === 'celo_sepolia' ? -1 : 1) -
        (b.chain === 'celo_sepolia' ? -1 : 1),
    );
    expect(sent.map((p) => [p.chain, p.token.symbol, p.units])).toEqual(
      expect.arrayContaining([
        ['celo_sepolia', 'USDC', 1_500_000n],
        ['celo_sepolia', 'CELO', 500_000_000_000_000_000n],
        ['base_sepolia', 'MAK', 225n],
      ]),
    );
    expect(sent).toHaveLength(3);
    expect(sent[0].stored).toEqual(toGrant.sessions[0].session);
    expect(sent.at(-1)!.stored).toEqual(toGrant.sessions[1].session);
    expect(signerFromPrivateKey(sent[0].privateKey).address).toBe(
      toGrant.keyAddress,
    );

    // The custom token can go again.
    const { body: removed } = await as(me.token)
      .delete(`/integrations/altana/tokens/base_sepolia/${MAK}`)
      .expect(200);
    expect(removed.customTokens).toEqual([]);

    // A new key is set up beside it: the current one works until it's
    // granted, then it's retired (its secret destroyed), with no revoking.
    const { body: renewed } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    expect(
      (await as(me.token).get('/integrations/altana/key').expect(200)).body.key
        .id,
    ).toBe(toGrant.id);
    await as(me.token)
      .post(`/integrations/altana/key/${renewed.id as string}/granted`)
      .send({})
      .expect(200);
    expect(
      await prisma.walletSession.findUniqueOrThrow({
        where: { id: toGrant.id as string },
      }),
    ).toMatchObject({ status: 'REVOKED', encryptedKey: null });
    expect(
      (await as(me.token).get('/integrations/altana/key').expect(200)).body,
    ).toMatchObject({ key: { id: renewed.id, status: 'active' }, needs: null });
    // The user's grants are theirs: the key changing doesn't touch them.
    const grants = await as(me.token).get('/integrations/grants').expect(200);
    expect(grants.body[0].permissions).toEqual(['view', 'send']);

    // One never granted (the passkey cancelled): its secret goes.
    const { body: cancelled } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${cancelled.id as string}/revoked`)
      .expect(204);
    expect(
      await prisma.walletSession.findUniqueOrThrow({
        where: { id: cancelled.id as string },
      }),
    ).toMatchObject({ status: 'REVOKED', encryptedKey: null });
  });

  it("sets up the wallet's key on a payment's approval, adds a token named by its address, and keeps keys to their owner and wallet", async () => {
    const me = await account('nolimit');
    await connect(me);
    // Sending allowed, but the wallet's key isn't set up.
    await as(me.token)
      .put(`/integrations/altana/grants/${me.agentId}`)
      .send({ permissions: ['send'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'send-1',
            name: 'altana_send',
            input: {
              chain: 'celo_sepolia',
              token: 'USDC',
              amount: '1',
              to: FRIEND,
            },
          },
        ],
      },
      {
        toolCalls: [
          {
            id: 'send-2',
            name: 'altana_send',
            input: {
              chain: 'celo_sepolia',
              token: AAVE_USDC,
              amount: '1',
              to: FRIEND,
            },
          },
        ],
      },
      'Approve them with your passkey.',
      'OK.',
    ];
    await c.send(id, 'Pay my friend');
    const [, reply] = await c.settled(id, 2);
    // No key yet isn't a reason it can't: approving sets it up.
    const [bySymbol, byAddress] = outputs(reply, 'altana_send') as {
      approvalId: string;
      input: { checkout: object };
    }[];
    expect(bySymbol).toMatchObject({
      status: 'pending',
      input: { checkout: { needsKey: 'new' } },
    });
    expect(bySymbol.input.checkout).not.toHaveProperty('addToken');
    // A token not added to the app, by its address: approving adds it.
    expect(byAddress).toMatchObject({
      status: 'pending',
      input: {
        checkout: {
          token: { symbol: 'USDC', amount: '1' },
          needsKey: 'new',
          addToken: { chain: 'celo_sepolia', symbol: 'USDC' },
        },
      },
    });
    await c.decide(id, bySymbol.approvalId, { approved: false });
    await c.decide(id, byAddress.approvalId, { approved: false });
    await c.settled(id, 2);
    expect(sent).toEqual([]);

    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    // Someone else can't touch it.
    const other = await account('other');
    await as(other.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(404);
    await as(other.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/revoked`)
      .expect(404);

    // A different wallet: the old wallet's key goes.
    await as(me.token)
      .post('/integrations/altana/wallet')
      .send({ address: FRIEND })
      .expect(200);
    expect(
      await prisma.walletSession.count({ where: { id: toGrant.id as string } }),
    ).toBe(0);
  });
  it('shows the create-wallet card when the agent reaches for a wallet that was deleted', async () => {
    const me = await account('deleted');
    await connect(me);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'bal-1', name: 'altana_get_balance', input: {} }] },
      'You have 12.5 USDC.',
    ];
    await c.send(id, 'How much USDC do I have?');
    await c.settled(id, 2);

    await as(me.token).delete('/integrations/altana').expect(204);
    answers = [
      { toolCalls: [{ id: 'bal-2', name: 'altana_get_balance', input: {} }] },
      "I've asked you to create a wallet.",
    ];
    await c.send(id, 'Check again');
    const thread = await c.settled(id, 4);
    // Offered again, since it used it in this chat: calling it asks to create the wallet.
    expect(model.calls.at(-2)!.tools).toContain('altana_get_balance');
    expect(outputs(thread[3], 'altana_get_balance')[0]).toMatchObject({
      action: 'request_connect',
      status: 'pending',
      title: 'Connect Altana',
    });
    // "Not now": the reply finishes.
    const card = outputs(thread[3], 'altana_get_balance')[0] as {
      approvalId: string;
    };
    await c.decide(id, card.approvalId, { approved: false });
    await c.settled(id, 4);
  });
  it('keeps a key only on the networks the passkey granted it on', async () => {
    const me = await account('partial');
    await connect(me, ['celo_sepolia', 'base_sepolia']);
    await as(me.token)
      .put('/integrations/altana/settings')
      .send({ chains: ['celo_sepolia', 'base_sepolia'], assets: ['USDC'] })
      .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    const granted = (chainIds: unknown) =>
      as(me.token)
        .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
        .send({ chainIds });
    await granted(['base']).expect(400);
    await granted([]).expect(400);
    // None of its networks: nothing to keep.
    await granted([1]).expect(400);
    // Base Sepolia had no fee money: only Celo Sepolia went.
    await granted([11142220, 1]).expect(200);
    // Not on Base Sepolia: it needs renewing there.
    expect(
      (await as(me.token).get('/integrations/altana/key').expect(200)).body,
    ).toMatchObject({
      key: {
        status: 'active',
        covers: [{ chain: 'Celo Sepolia', tokens: ['USDC'] }],
      },
      needs: 'renew',
      why: "It doesn't cover everything agents may now use on Base Sepolia.",
    });
  });
  it("keeps the agent identity the passkey registered, once the registry says it is the wallet's", async () => {
    const me = await account('identity');
    await connect(me, ['celo_sepolia', 'celo', 'base_sepolia']);
    const networks = (body: { networks: { key: string }[] }) =>
      body.networks.map((n) => n.key);
    const { body: before } = await as(me.token)
      .get('/integrations/altana/identity')
      .expect(200);
    // Only the wallet's networks with a registry (Base has none).
    expect(before.wallet).toBe(WALLET);
    expect(networks(before)).toEqual(['celo_sepolia', 'celo']);
    expect(before.networks[1]).toMatchObject({ agentId: null, page: null });
    const registered = (body: object) =>
      as(me.token).post('/integrations/altana/identity').send(body);
    await registered({ chain: 'base_sepolia', agentId: '7' }).expect(400);
    await registered({ chain: 'celo', agentId: 'seven' }).expect(400);
    // Someone else's, or none at all.
    await registered({ chain: 'celo', agentId: '8' }).expect(400);
    await registered({ chain: 'celo', agentId: '9' }).expect(400);
    const { body: after } = await registered({
      chain: 'celo',
      agentId: '7',
      transactionHash: TX,
    }).expect(200);
    expect(after.networks).toEqual([
      expect.objectContaining({ key: 'celo_sepolia', agentId: null }),
      expect.objectContaining({
        key: 'celo',
        mainnet: true,
        agentId: '7',
        page: 'https://8004scan.io/agents/celo/7',
      }),
    ]);
    // Changing the settings keeps it.
    await as(me.token)
      .put('/integrations/altana/settings')
      .send({ chains: ['celo'], assets: ['USDT'] })
      .expect(200);
    const { body: kept } = await as(me.token)
      .get('/integrations/altana/identity')
      .expect(200);
    expect(kept.networks[1].agentId).toBe('7');
  });

  it('caps what the key may spend in a day, on-chain, token by token', async () => {
    const me = await account('cap');
    await connect(me, ['celo_sepolia']);
    const cap = (body: object) =>
      as(me.token).put('/integrations/altana/cap').send(body);
    for (const bad of ['0', '0.00', 'abc', '-5', '1.1234567', 100])
      await cap({ dailyCap: bad, caps: [] }).expect(400);
    await cap({ dailyCap: '10' }).expect(400);
    await cap({
      dailyCap: '10',
      caps: [{ symbol: 'USDT', dailyCap: '0' }],
    }).expect(400);
    await cap({ dailyCap: '10', caps: [{ symbol: '', dailyCap: '5' }] }).expect(
      400,
    );
    const grant = async () => {
      const { body } = await as(me.token)
        .post('/integrations/altana/key')
        .send({})
        .expect(201);
      await as(me.token)
        .post(`/integrations/altana/key/${body.id as string}/granted`)
        .send({})
        .expect(200);
      return body.sessions[0].session.permissions.spend;
    };
    const USDT = chainNamed('celo_sepolia')!.tokens.USDT!.address;
    expect(await grant()).toEqual([
      { token: USDC, limit: '100000000', period: 'day' },
      { token: USDT, limit: '100000000', period: 'day' },
      { limit: DAILY_NATIVE, period: 'day' },
    ]);
    // 1 USDT isn't 1 CELO: each its own, USDC the one for any other token.
    const { body: settings } = await cap({
      dailyCap: '25.5',
      caps: [
        { symbol: 'usdt', dailyCap: '20' },
        { symbol: 'CELO', dailyCap: '5' },
      ],
    }).expect(200);
    expect(settings.dailyCap).toBe('25.5');
    expect(settings.caps).toEqual([
      { symbol: 'CELO', dailyCap: '5' },
      { symbol: 'USDC', dailyCap: '25.5' },
      { symbol: 'USDT', dailyCap: '20' },
    ]);
    // The key granted before carries the old caps: it needs the passkey again.
    expect(
      (await as(me.token).get('/integrations/altana/key').expect(200)).body,
    ).toMatchObject({
      needs: 'renew',
      why: "Its daily caps aren't the ones set now.",
    });
    expect(await grant()).toEqual([
      { token: USDC, limit: '25500000', period: 'day' },
      { token: USDT, limit: '20000000', period: 'day' },
      { limit: '5000000000000000000', period: 'day' },
    ]);
    expect(
      (await as(me.token).get('/integrations/altana/key').expect(200)).body
        .needs,
    ).toBeNull();
  });

  it('checks every payment against the spending limit set in Settings', async () => {
    const me = await account('limits');
    await connect(me);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);
    await as(me.token)
      .put(`/integrations/altana/grants/${me.agentId}`)
      .send({ permissions: ['view', 'send'] })
      .expect(200);

    // A bad amount is refused; someone else's agent isn't found.
    await as(me.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: 'lots' })
      .expect(400);
    const other = await account('limits-other');
    await as(other.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: '1' })
      .expect(404);
    const { body: set } = await as(me.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: '2' })
      .expect(200);
    expect(set).toEqual({ limit: '2' });

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const pay = (n: number, amount: string) => ({
      toolCalls: [
        {
          id: `send-${n}`,
          name: 'altana_send',
          input: { chain: 'celo_sepolia', token: 'USDC', amount, to: FRIEND },
        },
      ],
    });
    // Two contracts not added to the app: a token, and an address that isn't one.
    const NOT_A_TOKEN = `0x${'1'.repeat(40)}`;
    answers = [
      {
        toolCalls: [
          {
            id: 'bal-1',
            name: 'altana_get_balance',
            input: { tokens: [AAVE_USDC, NOT_A_TOKEN] },
          },
        ],
      },
      {
        toolCalls: [
          {
            id: 'dep-1',
            name: 'altana_show_deposit',
            input: { chain: 'celo_sepolia', token: 'USDC' },
          },
          {
            id: 'dep-2',
            name: 'altana_show_deposit',
            input: { chain: 'ethereum' },
          },
        ],
      },
      pay(1, '2.5'),
      { toolCalls: [{ id: 'lim-1', name: 'altana_show_limits', input: {} }] },
      pay(2, '2'),
      'Approve it and it goes.',
      'Done.',
    ];
    await c.send(id, 'Pay my friend');
    const [, reply] = await c.settled(id, 2);
    const balance = outputs(reply, 'altana_get_balance')[0] as {
      chains: { notAddedToTheApp?: unknown }[];
      notFound?: string;
    };
    expect(balance).toMatchObject({ yourSpendingLimit: '2 a payment' });
    // Read on each network turned on, apart from the app's tokens.
    expect(balance.chains[0].notAddedToTheApp).toEqual([
      { address: AAVE_USDC, symbol: 'USDC', balance: '12.5' },
    ]);
    expect(balance.notFound).toContain(NOT_A_TOKEN);
    // The deposit card: the address, on a network the wallet takes deposits on.
    const [deposit, notOn] = outputs(reply, 'altana_show_deposit');
    expect(deposit).toMatchObject({
      shown: expect.any(String),
      address: WALLET,
      chain: { key: 'celo_sepolia', name: 'Celo Sepolia', mainnet: false },
      token: { symbol: 'USDC' },
      testFunds: expect.stringContaining('faucet'),
    });
    expect(notOn).toEqual({
      error: expect.stringContaining('The wallet takes deposits on:'),
    });
    const [tooBig, fits] = outputs(reply, 'altana_send');
    // The card with its limits, in the chat.
    expect(outputs(reply, 'altana_show_limits')[0]).toEqual({
      shown: expect.any(String),
      canSpend: true,
      spendingLimit: '2 a payment',
    });
    expect(tooBig).toEqual({
      error: expect.stringContaining('spending limit of 2 USDC a payment'),
    });
    expect(fits).toMatchObject({ status: 'pending', title: 'Send 2 USDC' });
    await c.decide(id, (fits as { approvalId: string }).approvalId, {
      approved: true,
    });
    const after = await c.settled(id, 3);
    // Busy from the answer until the run says it's done: the reply is
    // marked as being acted on, the follow-up shows up while it still is,
    // and only then is the mark cleared. Nothing is left marked.
    const live = published
      .filter((p) => p.conversationId === id)
      .map((p) => p.snapshot);
    const on = live.findIndex(
      (s) => s.messageId === reply.id && s.acting === true,
    );
    const next = live.findIndex(
      (s, i) => i > on && s.messageId === after[2].id,
    );
    const off = live.findIndex(
      (s, i) => i > on && s.messageId === reply.id && !s.acting,
    );
    expect(on).toBeGreaterThanOrEqual(0);
    expect(next).toBeGreaterThan(on);
    expect(off).toBeGreaterThan(next);
    expect(after.some((m) => m.metadata.acting)).toBe(false);
    // Only the one within the limit went on-chain, once approved.
    expect(sent.map((p) => p.units)).toEqual([2_000_000n]);
    const { body: list } = await as(me.token)
      .get('/integrations/altana/spending')
      .expect(200);
    expect(list).toEqual([{ agentId: me.agentId, canSend: true, limit: '2' }]);

    // Cleared: no limit.
    await as(me.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: null })
      .expect(200);
    expect(
      await prisma.spendingLimit.count({ where: { agentId: me.agentId } }),
    ).toBe(0);
  });

  it("checks a swap before making it on Uniswap, with the agent's key and within its limits", async () => {
    const me = await account('swap');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['altana', 'uniswap'] },
    });
    await connect(me, ['celo_sepolia', 'base_sepolia']);
    await as(me.token)
      .put(`/integrations/uniswap/grants/${me.agentId}`)
      .send({ permissions: ['quote', 'trade'] })
      .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);
    await as(me.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: '4' })
      .expect(200);

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const trade = (from: string, to: string, amount: string) => ({
      chain: 'base_sepolia',
      from,
      to,
      amount,
    });
    const call = (n: string, name: string, input: object) => ({
      toolCalls: [{ id: n, name, input }],
    });
    answers = [
      call('t-1', 'uniswap_list_tokens', { chain: 'base_sepolia' }),
      call('q-1', 'uniswap_get_quote', trade('USDC', 'ETH', '4')),
      // More than the wallet has, and over its spending limit.
      call('q-2', 'uniswap_get_quote', trade('USDC', 'WETH', '20')),
      call('s-1', 'uniswap_swap', trade('USDC', 'WETH', '5')),
      // A token not added to the wallet: approving adds it (declined below).
      call('s-2', 'uniswap_swap', trade('WETH', 'USDC', '1')),
      // No pool.
      call('s-3', 'uniswap_swap', trade('USDC', MAK, '1')),
      call('s-4', 'uniswap_swap', {
        ...trade('USDC', 'WETH', '4'),
        maxSlippagePercent: 0.5,
      }),
      'Approve the swap and it goes through.',
      'Swapped.',
    ];
    await c.send(id, 'Swap 4 USDC for ETH');
    const [, reply] = await c.settled(id, 2);
    expect(outputs(reply, 'uniswap_list_tokens')[0]).toEqual({
      chain: 'Base Sepolia',
      wallet: 'Altana',
      youCanSell: [
        { symbol: 'USDC', address: BASE_USDC, walletHolds: '12.5 USDC' },
      ],
      youCanBuy: [
        { symbol: 'USDC', address: BASE_USDC },
        { symbol: 'WETH', address: WETH },
      ],
      otherTokens: expect.any(String),
    });
    const [quote, tooMuch] = outputs(reply, 'uniswap_get_quote');
    expect(quote).toEqual({
      chain: 'Base Sepolia',
      wallet: 'Altana',
      sell: '4 USDC',
      get: 'about 0.00199 WETH',
      rate: '1 USDC ≈ 0.0004975 WETH',
      priceImpact: '0.5%',
      poolFee: '0.05%',
      maxSlippage: '1%',
      minimumReceived: '0.0019701 WETH',
      networkFee: 'about 0.00025 ETH',
      canSwap: true,
    });
    expect(tooMuch).toMatchObject({
      canSwap: false,
      whyNot: [
        'The wallet has only 12.5 USDC on Base Sepolia.',
        "That's over your spending limit of 4 USDC a payment. The user can change it: show them altana_show_limits.",
      ],
    });
    const [tooBig, notTheirs, noPool, swapped] = outputs(reply, 'uniswap_swap');
    expect(tooBig).toEqual({
      error: expect.stringContaining('spending limit of 4 USDC a payment'),
    });
    expect(notTheirs).toMatchObject({
      status: 'pending',
      input: {
        checkout: {
          sell: { symbol: 'WETH', amount: '1' },
          needsKey: 'renew',
          addToken: { chain: 'base_sepolia', address: WETH, symbol: 'WETH' },
        },
      },
    });
    expect(noPool).toEqual({
      error: 'Uniswap has no pool for USDC and MAK on Base Sepolia.',
    });
    // The checkout card: the whole quote, waiting for the user. Nothing yet.
    expect(swapped).toMatchObject({
      action: 'uniswap_swap',
      status: 'pending',
      title: 'Swap 4 USDC for WETH',
      input: {
        minOut: '1980050000000000',
        checkout: {
          chain: {
            key: 'base_sepolia',
            name: 'Base Sepolia',
            family: 'base',
            mainnet: false,
          },
          wallet: WALLET,
          sell: { symbol: 'USDC', amount: '4' },
          buy: { symbol: 'WETH', amount: '0.00199' },
          minimumReceived: '0.00198005 WETH',
          rate: '1 USDC ≈ 0.0004975 WETH',
          priceImpact: '0.5%',
          highImpact: false,
          maxSlippage: '0.5%',
          poolFee: '0.05%',
          networkFee: 'about 0.00025 ETH',
          spendingLimit: '4 a payment',
        },
      },
    });
    expect(swaps).toEqual([]);

    // Approved: one swap, into the wallet, at least the minimum shown.
    await c.decide(id, (notTheirs as { approvalId: string }).approvalId, {
      approved: false,
    });
    const { approvalId } = swapped as { approvalId: string };
    await c.decide(id, approvalId, { approved: true });
    const thread = await c.settled(id, 3);
    expect(swaps).toEqual([
      {
        chain: 'base_sepolia',
        tokenIn: expect.objectContaining({ address: BASE_USDC }),
        tokenOut: expect.objectContaining({ address: WETH }),
        fee: 500,
        amountIn: 4_000_000n,
        minOut: 1_980_050_000_000_000n,
        recipient: WALLET,
      },
    ]);
    expect(outputs(thread[1], 'uniswap_swap')[3]).toMatchObject({
      status: 'approved',
      result: {
        swapped: {
          chain: 'Base Sepolia',
          sold: '4 USDC',
          bought: 'about 0.00199 WETH',
          atLeast: '0.00198005 WETH',
          priceImpact: '0.5%',
          link: `https://sepolia.basescan.org/tx/${TX}`,
        },
      },
    });

    // The price falls below the minimum before it's approved: nothing is swapped.
    await Promise.allSettled(runs.splice(0));
    answers = [
      call('s-5', 'uniswap_swap', trade('USDC', 'WETH', '4')),
      'Approve it and it goes.',
      'The price moved.',
    ];
    await c.send(id, 'Swap 4 more');
    const [, , , , again] = await c.settled(id, 5);
    const moved = outputs(again, 'uniswap_swap')[0] as { approvalId: string };
    priceFactor = 900n;
    await c.decide(id, moved.approvalId, { approved: true });
    const after = await c.settled(id, 6);
    priceFactor = 995n;
    expect(outputs(after[4], 'uniswap_swap')[0]).toMatchObject({
      status: 'approved',
      error: expect.stringContaining('The price moved'),
    });
    expect(swaps).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it('asks for Uniswap access, or to create the wallet, like any other app', async () => {
    // A wallet, but no access to Uniswap: its functions are offered, and
    // calling one shows the access card.
    const me = await account('swap-ask');
    await connect(me);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const calls = model.calls.length;
    answers = [
      {
        toolCalls: [
          {
            id: 'q-1',
            name: 'uniswap_get_quote',
            input: {
              chain: 'base_sepolia',
              from: 'USDC',
              to: 'WETH',
              amount: '1',
            },
          },
        ],
      },
      "I've asked for access.",
    ];
    await c.send(id, 'What would 1 USDC get me in ETH?');
    const [, reply] = await c.settled(id, 2);
    expect(model.calls[calls].tools).toEqual(
      expect.arrayContaining([
        'uniswap_list_tokens',
        'uniswap_get_quote',
        'uniswap_swap',
        'request_access',
      ]),
    );
    const card = outputs(reply, 'uniswap_get_quote')[0] as {
      approvalId: string;
    };
    expect(card).toMatchObject({
      action: 'request_access',
      status: 'pending',
      // What the chat reads to make the agent's key first, for a swap.
      input: { integration: 'uniswap', permissions: ['quote'] },
    });
    await c.decide(id, card.approvalId, { approved: false });
    await c.settled(id, 2);
    // Its reply finished before the next chat's answers are queued.
    await Promise.allSettled(runs.splice(0));

    // No wallet: it asks to connect Uniswap, which creates the wallet.
    const fresh = await account('swap-connect');
    const f = chat(fresh.token, fresh.orgId, fresh.agentId);
    const fid = randomUUID();
    const before = model.calls.length;
    answers = [
      {
        toolCalls: [
          {
            id: 'c-1',
            name: 'request_connect',
            input: {
              integration: 'uniswap',
              permissions: ['quote', 'trade'],
              reason: 'to swap your USDC for ETH',
            },
          },
        ],
      },
      "I've asked you to set it up.",
    ];
    await f.send(fid, 'Swap 1 USDC for ETH');
    const [, asked] = await f.settled(fid, 2);
    expect(model.calls[before].tools).toContain('request_connect');
    const connectCard = outputs(asked, 'request_connect')[0] as {
      approvalId: string;
    };
    expect(connectCard).toMatchObject({
      action: 'request_connect',
      status: 'pending',
      title: 'Connect Uniswap',
      input: { integration: 'uniswap', permissions: ['quote', 'trade'] },
    });
    await f.decide(fid, connectCard.approvalId, { approved: false });
    await f.settled(fid, 2);
  });

  it('lets an agent with no key ask for a swap: approving it makes the key with the passkey', async () => {
    const me = await account('swap-nokey');
    await connect(me, ['base_sepolia']);
    await as(me.token)
      .put(`/integrations/uniswap/grants/${me.agentId}`)
      .send({ permissions: ['quote', 'trade'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const trade = {
      chain: 'base_sepolia',
      from: 'USDC',
      to: 'WETH',
      amount: '1',
    };
    answers = [
      { toolCalls: [{ id: 'q-1', name: 'uniswap_get_quote', input: trade }] },
      { toolCalls: [{ id: 's-1', name: 'uniswap_swap', input: trade }] },
      'Approve it with your passkey.',
    ];
    await c.send(id, 'Swap 1 USDC for WETH');
    const [, reply] = await c.settled(id, 2);
    // No key isn't a reason it can't: the passkey on approval makes one.
    expect(outputs(reply, 'uniswap_get_quote')[0]).toMatchObject({
      canSwap: true,
      passkey: expect.stringContaining('passkey'),
    });
    const card = outputs(reply, 'uniswap_swap')[0] as { approvalId: string };
    expect(card).toMatchObject({
      status: 'pending',
      input: { checkout: { needsKey: 'new' } },
    });
    await c.decide(id, card.approvalId, { approved: false });
    await c.settled(id, 2);
    expect(swaps).toEqual([]);
  });

  it("supplies to Aave and withdraws, each approved first, with the agent's key and within its limits", async () => {
    const me = await account('aave');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['altana', 'aave'] },
    });
    await connect(me, ['base_sepolia']);
    await as(me.token)
      .put(`/integrations/aave/grants/${me.agentId}`)
      .send({ permissions: ['lend'] })
      .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);
    await as(me.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: '4' })
      .expect(200);

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const lend = (token: string, amount: string) => ({
      chain: 'base_sepolia',
      token,
      amount,
    });
    const call = (n: string, name: string, input: object) => ({
      toolCalls: [{ id: n, name, input }],
    });
    answers = [
      call('m-1', 'aave_list_markets', { chain: 'base_sepolia' }),
      // More than the wallet has, and over its spending limit.
      call('s-1', 'aave_supply', lend('USDC', '20')),
      // Not a token of the wallet's here.
      call('s-2', 'aave_supply', lend('DAI', '1')),
      // More than it has in Aave.
      call('w-1', 'aave_withdraw', lend('USDC', '13')),
      call('s-3', 'aave_supply', lend('USDC', '3')),
      'Approve it and it goes in.',
      'Supplied.',
    ];
    await c.send(id, 'Put 3 USDC into Aave');
    const [, reply] = await c.settled(id, 2);
    expect(outputs(reply, 'aave_list_markets')[0]).toEqual({
      chain: 'Base Sepolia',
      wallet: 'Altana',
      position: {
        supplied: '$0',
        borrowed: '$0',
        canStillBorrow: 'about $0',
        healthFactor: 'No loan',
      },
      markets: [
        {
          symbol: 'USDC',
          address: BASE_USDC,
          supplyApy: '3.05%',
          borrowApy: '5.13%',
          countsAsCollateral:
            'yes: up to 82.5% of its value can be borrowed against',
          walletHolds: '12.5 USDC',
          supplied: '12.5 USDC',
          borrowed: '0 USDC',
          youMayUse: true,
        },
      ],
      note: expect.stringContaining('its own test tokens'),
    });
    const [tooMuch, notOurs, supply] = outputs(reply, 'aave_supply');
    expect(tooMuch).toEqual({
      error:
        "The wallet has only 12.5 USDC on Base Sepolia. That's over your spending limit of 4 USDC a payment. The user can change it: show them altana_show_limits. Nothing was supplied.",
    });
    expect(notOurs).toEqual({
      error: expect.stringContaining(
        `"DAI" isn't one of the wallet's tokens on Base Sepolia: use USDC, or any token by its contract address.`,
      ),
    });
    expect(outputs(reply, 'aave_withdraw')[0]).toEqual({
      error:
        'The wallet has only 12.5 USDC in Aave on Base Sepolia. Nothing was withdrawn.',
    });
    // The checkout card, waiting for the user. Nothing yet.
    expect(supply).toMatchObject({
      action: 'aave_supply',
      status: 'pending',
      title: 'Supply 3 USDC to Aave',
      input: {
        lending: lend('USDC', '3'),
        checkout: {
          kind: 'supply',
          chain: { key: 'base_sepolia', name: 'Base Sepolia', mainnet: false },
          wallet: WALLET,
          token: { symbol: 'USDC', amount: '3' },
          apy: '3.05%',
          suppliedAfter: '15.5 USDC',
          balanceAfter: '9.5 USDC',
          networkFee: 'about 0.0004 ETH',
          spendingLimit: '4 a payment',
        },
      },
    });
    expect(lent).toEqual([]);

    // Approved: supplied from the wallet, to its own position.
    await c.decide(id, (supply as { approvalId: string }).approvalId, {
      approved: true,
    });
    const thread = await c.settled(id, 3);
    expect(lent).toEqual([
      {
        kind: 'supply',
        chain: 'base_sepolia',
        token: expect.objectContaining({ address: BASE_USDC }),
        amount: 3_000_000n,
        to: WALLET,
      },
    ]);
    expect(outputs(thread[1], 'aave_supply')[2]).toMatchObject({
      status: 'approved',
      result: {
        supplied: {
          chain: 'Base Sepolia',
          amount: '3 USDC',
          link: `https://sepolia.basescan.org/tx/${TX}`,
        },
      },
    });

    // Withdrawing it all: everything there when it runs, back to the wallet.
    await Promise.allSettled(runs.splice(0));
    answers = [
      call('w-2', 'aave_withdraw', lend('USDC', 'all')),
      'Approve it and it comes back.',
      'Withdrawn.',
    ];
    await c.send(id, 'Take it all out');
    const [, , , , again] = await c.settled(id, 5);
    const withdraw = outputs(again, 'aave_withdraw')[0] as {
      approvalId: string;
    };
    expect(withdraw).toMatchObject({
      status: 'pending',
      title: 'Withdraw all USDC from Aave',
      input: {
        checkout: {
          kind: 'withdraw',
          token: { symbol: 'USDC', amount: '12.5' },
          suppliedAfter: '0 USDC',
          balanceAfter: '25 USDC',
        },
      },
    });
    expect(withdraw).not.toHaveProperty('input.checkout.spendingLimit');
    await c.decide(id, withdraw.approvalId, { approved: true });
    const after = await c.settled(id, 6);
    expect(lent[1]).toEqual({
      kind: 'withdraw',
      chain: 'base_sepolia',
      token: expect.objectContaining({ address: BASE_USDC }),
      amount: 2n ** 256n - 1n,
      to: WALLET,
    });
    expect(outputs(after[4], 'aave_withdraw')[0]).toMatchObject({
      status: 'approved',
      result: { withdrew: { amount: 'about 12.5 USDC' } },
    });
    expect(sent).toEqual([]);
    expect(swaps).toEqual([]);
  });

  it('borrows against what the wallet supplied and repays, never leaving the loan close to liquidation', async () => {
    const me = await account('aave-borrow');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['altana', 'aave'] },
    });
    await connect(me, ['base_sepolia']);
    await as(me.token)
      .put(`/integrations/aave/grants/${me.agentId}`)
      .send({ permissions: ['borrow'] })
      .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);
    await as(me.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: '100' })
      .expect(200);
    // $100 supplied, nothing owed: $80 can be borrowed.
    position = {
      collateral: usd(100),
      debt: 0n,
      availableBorrows: usd(80),
      liquidationThreshold: 8600n,
      healthFactor: 2n ** 256n - 1n,
    };

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const loan = (amount: string) => ({
      chain: 'base_sepolia',
      token: 'USDC',
      amount,
    });
    const call = (n: string, name: string, input: object) => ({
      toolCalls: [{ id: n, name, input }],
    });
    answers = [
      // Over what the collateral allows.
      call('b-1', 'aave_borrow', loan('90')),
      // Allowed, but $86 against $60 owed is too close to liquidation.
      call('b-2', 'aave_borrow', loan('60')),
      call('b-3', 'aave_borrow', loan('40')),
      'Approve it and it comes in.',
      'Borrowed.',
    ];
    await c.send(id, 'Borrow 40 USDC');
    const [, reply] = await c.settled(id, 2);
    const [tooMuch, risky, borrow] = outputs(reply, 'aave_borrow');
    expect(tooMuch).toEqual({
      error: expect.stringContaining(
        'The wallet can borrow only about $80 more on Aave on Base Sepolia.',
      ),
    });
    expect(risky).toEqual({
      error:
        "That would leave the loan's health factor at 1.43, and Aave liquidates below 1: it must stay at least 1.5. Borrow less, or supply more first. Nothing was borrowed.",
    });
    expect(borrow).toMatchObject({
      action: 'aave_borrow',
      status: 'pending',
      title: 'Borrow 40 USDC from Aave',
      input: {
        checkout: {
          kind: 'borrow',
          token: { symbol: 'USDC', amount: '40' },
          apy: '5.13%',
          borrowedAfter: '40 USDC',
          balanceAfter: '52.5 USDC',
          health: { now: 'No loan', after: '2.15' },
          spendingLimit: '100 a payment',
        },
      },
    });
    expect(lent).toEqual([]);
    await c.decide(id, (borrow as { approvalId: string }).approvalId, {
      approved: true,
    });
    await c.settled(id, 3);
    expect(lent).toEqual([
      {
        kind: 'borrow',
        chain: 'base_sepolia',
        token: expect.objectContaining({ address: BASE_USDC }),
        amount: 40_000_000n,
        to: WALLET,
      },
    ]);

    // Owing $40 now: repaying some of it, and not more than the wallet has.
    position = {
      ...position,
      debt: usd(40),
      availableBorrows: usd(40),
      healthFactor: 2_150_000_000_000_000_000n,
    };
    owed = 40_000_000n;
    await Promise.allSettled(runs.splice(0));
    answers = [
      call('r-1', 'aave_repay', loan('all')),
      call('r-2', 'aave_repay', loan('10')),
      'Approve it and it is paid.',
      'Repaid.',
    ];
    await c.send(id, 'Repay 10');
    const [, , , , again] = await c.settled(id, 5);
    const [notEnough, repay] = outputs(again, 'aave_repay');
    expect(notEnough).toEqual({
      error:
        'The wallet has only 12.5 USDC on Base Sepolia, and this needs 40 USDC. Nothing was repaid.',
    });
    expect(repay).toMatchObject({
      title: 'Repay 10 USDC to Aave',
      input: {
        checkout: {
          kind: 'repay',
          borrowedAfter: '30 USDC',
          balanceAfter: '2.5 USDC',
          health: { now: '2.15', after: '2.86' },
        },
      },
    });
    await c.decide(id, (repay as { approvalId: string }).approvalId, {
      approved: true,
    });
    const after = await c.settled(id, 6);
    expect(lent[1]).toEqual({
      kind: 'repay',
      chain: 'base_sepolia',
      token: expect.objectContaining({ address: BASE_USDC }),
      amount: 10_000_000n,
      allowance: 10_000_000n,
      to: WALLET,
    });
    expect(outputs(after[4], 'aave_repay')[1]).toMatchObject({
      status: 'approved',
      result: { repaid: { amount: '10 USDC' } },
    });
    expect(sent).toEqual([]);
  });

  it("finds Aave's own USDC by its symbol, and renews the key for a token added after it", async () => {
    const me = await account('aave-usdc');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['altana', 'aave'] },
    });
    await connect(me, ['base_sepolia']);
    await as(me.token)
      .put(`/integrations/aave/grants/${me.agentId}`)
      .send({ permissions: ['lend'] })
      .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);
    // Aave's market is for its own test USDC, which the user adds after.
    aaveMarkets = [AAVE_USDC];
    await as(me.token)
      .post('/integrations/altana/tokens')
      .send({ chain: 'base_sepolia', address: AAVE_USDC })
      .expect(200);

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const lend = { chain: 'base_sepolia', token: 'USDC', amount: '3' };
    answers = [
      {
        toolCalls: [
          {
            id: 'm-1',
            name: 'aave_list_markets',
            input: { chain: 'base_sepolia' },
          },
        ],
      },
      { toolCalls: [{ id: 's-1', name: 'aave_supply', input: lend }] },
      'Approve it with your passkey.',
    ];
    await c.send(id, 'Supply 3 USDC');
    const [, reply] = await c.settled(id, 2);
    expect(outputs(reply, 'aave_list_markets')[0]).toMatchObject({
      markets: [{ symbol: 'USDC', address: AAVE_USDC, youMayUse: false }],
      noAaveMarket: [`USDC (${BASE_USDC})`],
    });
    // Its market's USDC, which the key doesn't cover yet: approving renews it.
    const card = outputs(reply, 'aave_supply')[0] as { approvalId: string };
    expect(card).toMatchObject({
      status: 'pending',
      input: {
        checkout: { token: { symbol: 'USDC', amount: '3' }, needsKey: 'renew' },
      },
    });
    await c.decide(id, card.approvalId, { approved: false });
    await c.settled(id, 2);
    expect(lent).toEqual([]);
  });
  it('swaps currencies on Textile FX, approved first, at a firm price checked before it is sent', async () => {
    const me = await account('textile');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['altana', 'textile'] },
    });
    await connect(me, ['bnb_testnet']);
    await as(me.token)
      .put(`/integrations/textile/grants/${me.agentId}`)
      .send({ permissions: ['trade'] })
      .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);
    await as(me.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: '5' })
      .expect(200);

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const trade = {
      chain: 'bnb_testnet',
      from: 'USDT',
      to: 'cNGN',
      amount: '2',
    };
    const call = (n: string, name: string, input: object) => ({
      toolCalls: [{ id: n, name, input }],
    });
    answers = [
      call('p-1', 'textile_list_pairs', { chain: 'bnb_testnet' }),
      call('q-1', 'textile_get_quote', trade),
      call('s-1', 'textile_swap', trade),
      'Approve it and it goes through.',
      'Swapped.',
    ];
    await c.send(id, 'Swap 2 USDT for naira');
    const [, reply] = await c.settled(id, 2);
    expect(outputs(reply, 'textile_list_pairs')[0]).toMatchObject({
      chain: 'BNB Smart Chain testnet',
      pairs: [
        { sell: 'USDT', buy: 'cNGN', least: '0.0001 USDT' },
        { sell: 'cNGN', buy: 'USDT' },
      ],
    });
    expect(outputs(reply, 'textile_get_quote')[0]).toMatchObject({
      sell: '2 USDT',
      get: 'about 2900 cNGN',
      rate: '1 USDT ≈ 1450 cNGN',
      textileFee: '0.0004 USDT, included',
      minimumReceived: '2871 cNGN',
      canSwap: true,
    });
    const card = outputs(reply, 'textile_swap')[0] as { approvalId: string };
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Swap 2 USDT for cNGN',
      input: {
        minOut: '2871000000',
        checkout: {
          app: 'textile',
          sell: { symbol: 'USDT', amount: '2' },
          buy: { symbol: 'cNGN', amount: '2900' },
          minimumReceived: '2871 cNGN',
          spendingLimit: '5 a payment',
        },
      },
    });
    expect(settled).toEqual([]);

    // Approved: a firm quote now, its approval and settlement sent as one
    // batch, and the transaction reported to Textile.
    await c.decide(id, card.approvalId, { approved: true });
    const thread = await c.settled(id, 3);
    expect(settled).toEqual([
      {
        chain: 'bnb_testnet',
        calls: [
          expect.objectContaining({ to: BNB_USDT }),
          expect.objectContaining({ to: REACTOR }),
        ],
      },
    ]);
    expect(submitted).toEqual([TX]);
    expect(outputs(thread[1], 'textile_swap')[0]).toMatchObject({
      status: 'approved',
      result: {
        swapped: {
          sold: '2 USDT',
          bought: '2900 cNGN',
          link: `https://testnet.bscscan.com/tx/${TX}`,
        },
      },
    });

    // Textile hands back a settlement to another contract: nothing is sent.
    // Then the firm price comes in under the least approved: nothing either.
    for (const [n, what] of [
      [2, 'swap-target'],
      [3, 'price'],
    ] as const) {
      await Promise.allSettled(runs.splice(0));
      answers = [call(`s-${n}`, 'textile_swap', trade), 'Approve it.', 'OK.'];
      await c.send(id, 'Again');
      const turns = await c.settled(id, 3 * n - 1);
      const again = outputs(turns.at(-1)!, 'textile_swap')[0] as {
        approvalId: string;
      };
      if (what === 'swap-target') tamper = 'swap-target';
      else firmFactor = 980n;
      await c.decide(id, again.approvalId, { approved: true });
      const after = await c.settled(id, 3 * n);
      tamper = undefined;
      firmFactor = 1000n;
      expect(outputs(after.at(-2)!, 'textile_swap')[0]).toMatchObject({
        status: 'approved',
        error: expect.stringContaining(
          what === 'price' ? 'The price moved' : "didn't match",
        ),
      });
    }
    expect(settled).toHaveLength(1);
  });

  it('bridges USDC off Celo with Relay, approved first, its deposit checked before it is sent', async () => {
    const me = await account('relay');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['altana', 'relay'] },
    });
    await connect(me, ['celo']);
    await as(me.token)
      .put(`/integrations/relay/grants/${me.agentId}`)
      .send({ permissions: ['bridge'] })
      .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);
    await as(me.token)
      .put(`/integrations/altana/spending/${me.agentId}`)
      .send({ limit: '5' })
      .expect(200);

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const move = (to: string, extra: object = {}) => ({
      from: 'celo',
      to,
      asset: 'USDC',
      amount: '2',
      ...extra,
    });
    const call = (n: string, name: string, input: object) => ({
      toolCalls: [{ id: n, name, input }],
    });
    answers = [
      call('q-1', 'relay_bridge_quote', move('ethereum')),
      // No Privy wallet: nowhere of the user's own on Solana.
      call('q-2', 'relay_bridge_quote', move('solana')),
      call('q-3', 'relay_bridge_quote', move('base', { recipient: 'nope' })),
      call('q-4', 'relay_bridge_quote', move('ethereum', { amount: '6' })),
      call('s-1', 'relay_bridge_send', move('base', { recipient: FRIEND })),
      'Approve it and it goes.',
      'Bridged.',
    ];
    await c.send(id, 'Move 2 USDC from Celo');
    const [, reply] = await c.settled(id, 2);
    const [toEthereum, toSolana, badAddress, overLimit] = outputs(
      reply,
      'relay_bridge_quote',
    );
    // To its own wallet, the same address on Ethereum.
    expect(toEthereum).toEqual({
      from: 'Celo',
      wallet: 'Altana',
      to: 'Ethereum',
      send: '2 USDC',
      arrives: 'about 1.992 USDC',
      atLeast: '1.97208 USDC',
      fees: '$0.04',
      time: 'about 2 seconds',
      recipient: WALLET,
      canBridge: true,
    });
    expect(relayQuotes[0]).toMatchObject({
      user: WALLET,
      recipient: WALLET,
      originChainId: 42220,
      destinationChainId: 1,
      originCurrency: CELO_USDC,
      amount: '2000000',
      slippageTolerance: '100',
    });
    expect(toSolana).toEqual({
      error: expect.stringContaining('no wallet of their own on Solana'),
    });
    expect(badAddress).toEqual({ error: `"nope" isn't a Base address.` });
    expect(overLimit).toMatchObject({
      canBridge: false,
      whyNot: [expect.stringContaining('spending limit of 5 USDC')],
    });
    const card = outputs(reply, 'relay_bridge_send')[0] as {
      approvalId: string;
    };
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Bridge 2 USDC to Base',
      input: {
        minOut: '1972080',
        checkout: {
          app: 'relay',
          walletApp: 'altana',
          from: { key: 'celo', name: 'Celo', family: 'celo', mainnet: true },
          to: { key: 'base', name: 'Base', family: 'base' },
          wallet: WALLET,
          recipient: FRIEND,
          send: { symbol: 'USDC', amount: '2' },
          receive: { symbol: 'USDC', amount: '1.992' },
          minimumReceived: '1.97208 USDC',
          fees: '$0.04',
          spendingLimit: '5 a payment',
        },
      },
    });
    expect(settled).toEqual([]);

    // Approved: quoted again, makbots' own approval of exactly 2 USDC to the
    // depository and Relay's deposit, as one batch; then it has arrived.
    await c.decide(id, card.approvalId, { approved: true });
    const thread = await c.settled(id, 3);
    expect(settled).toEqual([
      {
        chain: 'celo',
        calls: [
          {
            to: CELO_USDC,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [RELAY_DEPOSITORY, 2_000_000n],
            }),
          },
          expect.objectContaining({ to: RELAY_DEPOSITORY }),
        ],
      },
    ]);
    expect(outputs(thread[1], 'relay_bridge_send')[0]).toMatchObject({
      status: 'approved',
      result: {
        bridged: {
          from: 'Celo',
          to: 'Base',
          sent: '2 USDC',
          status: 'arrived',
          recipient: FRIEND,
          link: `https://celoscan.io/tx/${TX}`,
          tracking: 'https://relay.link/transaction/0xrequest',
        },
      },
    });

    // Relay hands back a deposit for someone else, to another contract, or a
    // swap; then the price falls under the least approved: nothing is sent.
    for (const [n, what] of [
      [2, 'depositor'],
      [3, 'target'],
      [4, 'swap'],
      [5, 'price'],
    ] as const) {
      await Promise.allSettled(runs.splice(0));
      answers = [
        call(
          `s-${n}`,
          'relay_bridge_send',
          move('base', { recipient: FRIEND }),
        ),
        'Approve it.',
        'OK.',
      ];
      await c.send(id, 'Again');
      const turns = await c.settled(id, 3 * n - 1);
      const again = outputs(turns.at(-1)!, 'relay_bridge_send')[0] as {
        approvalId: string;
      };
      if (what === 'price') relayFactor = 980n;
      else relayTamper = what;
      await c.decide(id, again.approvalId, { approved: true });
      const after = await c.settled(id, 3 * n);
      relayTamper = undefined;
      relayFactor = 996n;
      expect(outputs(after.at(-2)!, 'relay_bridge_send')[0]).toMatchObject({
        status: 'approved',
        error: expect.stringContaining(
          what === 'price' ? 'The price moved' : "isn't a plain deposit",
        ),
      });
    }
    expect(settled).toHaveLength(1);
  });

  it('finds the best swap across the apps, then swaps through Relay, checked and run before it is signed', async () => {
    const me = await account('best-swap');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['altana', 'uniswap', 'relay', 'textile'] },
    });
    await connect(me, ['celo']);
    for (const app of ['uniswap', 'relay'])
      await as(me.token)
        .put(`/integrations/${app}/grants/${me.agentId}`)
        .send({ permissions: ['trade'] })
        .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const trade = { chain: 'celo', from: 'USDT', to: 'USDC', amount: '4' };
    const call = (n: string, name: string, input: object) => ({
      toolCalls: [{ id: n, name, input }],
    });
    answers = [
      call('b-1', 'find_best_swap', trade),
      call('b-2', 'find_best_swap', { ...trade, chain: 'sui' }),
      call('s-1', 'relay_swap', trade),
      'Relay gets you the most; approve it and it goes.',
      'Swapped.',
    ];
    await c.send(id, 'Swap 4 USDT for USDC on Celo, the best way');
    const [, reply] = await c.settled(id, 2);
    const [best, nowhere] = outputs(reply, 'find_best_swap');
    // Relay gets the most; Uniswap a little less; Textile has no such pair.
    expect(best).toMatchObject({
      best: 'Relay (Altana wallet)',
      options: [
        {
          app: 'Relay',
          get: 'about 3.992 USDC',
          minimumReceived: '3.95208 USDC',
          fees: '$0.001, included',
          canSwap: true,
          youHaveAccess: true,
          swapWith: 'relay_swap',
        },
        {
          app: 'Uniswap',
          get: 'about 3.988 USDC',
          comparedToBest: '0.10% less than the best',
          canSwap: true,
          youHaveAccess: true,
          swapWith: 'uniswap_swap',
        },
      ],
      unavailable: [{ app: 'Textile', why: expect.any(String) }],
    });
    expect(nowhere).toEqual({
      error: expect.stringContaining('No swap app runs on "sui"'),
    });
    const card = outputs(reply, 'relay_swap')[0] as { approvalId: string };
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Swap 4 USDT for USDC',
      input: {
        minOut: '3952080',
        checkout: {
          app: 'relay',
          walletApp: 'altana',
          chain: { key: 'celo', name: 'Celo' },
          sell: { symbol: 'USDT', amount: '4' },
          buy: { symbol: 'USDC', amount: '3.992' },
          minimumReceived: '3.95208 USDC',
          balanceAfter: '8.5 USDT',
          fee: '$0.001',
        },
      },
    });
    expect(settled).toEqual([]);

    // Approved: Relay's call checked, run first, then sent with makbots' own
    // approval of exactly 4 USDT to Relay's proxy.
    await c.decide(id, card.approvalId, { approved: true });
    const thread = await c.settled(id, 3);
    expect(simulations).toBe(1);
    expect(settled).toEqual([
      {
        chain: 'celo',
        calls: [
          {
            to: CELO_USDT,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [RELAY_APPROVAL_PROXY, 4_000_000n],
            }),
          },
          expect.objectContaining({ to: RELAY_APPROVAL_PROXY }),
        ],
      },
    ]);
    expect(outputs(thread[1], 'relay_swap')[0]).toMatchObject({
      status: 'approved',
      result: {
        swapped: {
          chain: 'Celo',
          sold: '4 USDT',
          bought: 'about 3.992 USDC',
          atLeast: '3.95208 USDC',
          link: `https://celoscan.io/tx/${TX}`,
        },
      },
    });

    // Refunds to someone else; the run gets too little, or takes another
    // token; it can't be run at all: nothing is sent.
    for (const [n, what, says] of [
      [2, 'refund', "isn't what was approved"],
      [3, 'short', "didn't check out"],
      [4, 'drain', "didn't check out"],
      [5, 'down', "Couldn't check the swap"],
    ] as const) {
      await Promise.allSettled(runs.splice(0));
      answers = [call(`s-${n}`, 'relay_swap', trade), 'Approve it.', 'OK.'];
      await c.send(id, 'Again');
      const turns = await c.settled(id, 3 * n - 1);
      const again = outputs(turns.at(-1)!, 'relay_swap')[0] as {
        approvalId: string;
      };
      if (what === 'refund') relayTamper = 'depositor';
      else simulated = what;
      await c.decide(id, again.approvalId, { approved: true });
      const after = await c.settled(id, 3 * n);
      relayTamper = undefined;
      simulated = 'ok';
      expect(outputs(after.at(-2)!, 'relay_swap')[0]).toMatchObject({
        status: 'approved',
        error: expect.stringContaining(says),
      });
    }
    expect(settled).toHaveLength(1);
  });

  it("bridges Celo USDT to Base as USDC, swapping it first when Relay can't move it straight across, the whole batch run before it is signed", async () => {
    const me = await account('hop');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['altana', 'relay'] },
    });
    await connect(me, ['celo']);
    await as(me.token)
      .put(`/integrations/relay/grants/${me.agentId}`)
      .send({ permissions: ['bridge'] })
      .expect(200);
    const { body: toGrant } = await as(me.token)
      .post('/integrations/altana/key')
      .send({})
      .expect(201);
    await as(me.token)
      .post(`/integrations/altana/key/${toGrant.id as string}/granted`)
      .send({})
      .expect(200);

    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const move = {
      from: 'celo',
      to: 'base',
      asset: 'USDT',
      amount: '4',
      recipient: FRIEND,
    };
    const call = (n: string, name: string, input: object) => ({
      toolCalls: [{ id: n, name, input }],
    });
    answers = [
      call('q-1', 'relay_bridge_quote', move),
      call('s-1', 'relay_bridge_send', move),
      'It swaps to USDC on Celo first; approve it.',
      'Bridged.',
    ];
    await c.send(id, 'Send 4 USDT from Celo to Base');
    const [, reply] = await c.settled(id, 2);
    // Relay would swap on the way: swapped on Celo first (99.8%, the least
    // at 0.3% bridged), then 99.6% of that arrives.
    const route =
      'Swaps 4 USDT to USDC on Celo first, then bridges 3.98002 USDC';
    const leftOver = 'about 0.011976 USDC stays in the wallet on Celo';
    expect(outputs(reply, 'relay_bridge_quote')[0]).toEqual({
      from: 'Celo',
      wallet: 'Altana',
      to: 'Base',
      send: '4 USDT',
      arrives: 'about 3.9641 USDC',
      atLeast: '3.92446 USDC',
      fees: '$0.04',
      time: 'about 2 seconds',
      route,
      leftOver,
      recipient: FRIEND,
      canBridge: true,
    });
    const card = outputs(reply, 'relay_bridge_send')[0] as {
      approvalId: string;
    };
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Bridge 4 USDT to Base',
      input: {
        plan: { asset: 'USDT', receive: 'USDC' },
        checkout: {
          send: { symbol: 'USDT', amount: '4' },
          receive: { symbol: 'USDC', amount: '3.9641' },
          route,
          leftOver,
        },
      },
    });

    // Approved: the swap and the deposit in one batch, after a run of it all.
    await c.decide(id, card.approvalId, { approved: true });
    const thread = await c.settled(id, 3);
    expect(simulations).toBe(1);
    expect(settled).toEqual([
      {
        chain: 'celo',
        calls: [
          {
            to: CELO_USDT,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [RELAY_APPROVAL_PROXY, 4_000_000n],
            }),
          },
          expect.objectContaining({ to: RELAY_APPROVAL_PROXY }),
          {
            to: CELO_USDC,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [RELAY_DEPOSITORY, 3_980_024n],
            }),
          },
          expect.objectContaining({ to: RELAY_DEPOSITORY }),
        ],
      },
    ]);
    expect(outputs(thread[1], 'relay_bridge_send')[0]).toMatchObject({
      status: 'approved',
      result: {
        bridged: { sent: '4 USDT', to: 'Base', status: 'arrived', leftOver },
      },
    });

    // The swap would get less than what's bridged: nothing is sent.
    await Promise.allSettled(runs.splice(0));
    answers = [call('s-2', 'relay_bridge_send', move), 'Approve it.', 'OK.'];
    await c.send(id, 'Again');
    const turns = await c.settled(id, 5);
    const again = outputs(turns.at(-1)!, 'relay_bridge_send')[0] as {
      approvalId: string;
    };
    simulated = 'short';
    await c.decide(id, again.approvalId, { approved: true });
    const after = await c.settled(id, 6);
    simulated = 'ok';
    expect(outputs(after.at(-2)!, 'relay_bridge_send')[0]).toMatchObject({
      status: 'approved',
      error: expect.stringContaining("didn't check out"),
    });
    expect(settled).toHaveLength(1);
  });
});
