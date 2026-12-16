import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { FakeModel, type FakeAnswer } from '@nestjs/ai/testing';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AgentModels } from '../src/ai/agent-models.service.js';
import { AppModule } from '../src/app.module.js';
import {
  ChatQueue,
  type ReplyRequest,
} from '../src/conversations/chat-queue.js';
import { ChatRealtime } from '../src/conversations/chat-realtime.js';
import {
  ReplyRunner,
  type ReplySteps,
} from '../src/conversations/reply-runner.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  TradeOrderQueue,
  type TradeOrderCheck,
} from '../src/trading/trade-order-queue.js';
import { TradeOrdersService } from '../src/trading/trade-orders.service.js';
import {
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
} from 'viem';
import { AAVE } from '../src/integrations/aave/aave-network.js';
import { AaveChain } from '../src/integrations/aave/aave.chain.js';
import { UniswapChain } from '../src/integrations/uniswap/uniswap.chain.js';
import { RelayApi } from '../src/integrations/relay/relay.api.js';
import {
  JupiterApi,
  type JupiterOrderParams,
} from '../src/integrations/jupiter/jupiter.api.js';
import {
  RELAY_APPROVAL_PROXY,
  RELAY_DEPOSITORY,
} from '../src/integrations/relay/relay-network.js';
import { EvmChains } from '../src/integrations/wallet/evm-chains.js';
import {
  ZeroXApi,
  type ZeroXAsk,
} from '../src/integrations/zerox/zerox.api.js';
import {
  ALLOWANCE_HOLDER,
  ZEROX_NATIVE,
} from '../src/integrations/zerox/zerox-network.js';
import {
  CowApi,
  type CowOrder,
  type CowOrderCreation,
  type CowQuoteRequest,
} from '../src/integrations/cow/cow.api.js';
import {
  COW_SETTLEMENT,
  COW_VAULT_RELAYER,
} from '../src/integrations/cow/cow-network.js';
import { POLYMARKET_EXCHANGES } from '../src/integrations/polymarket/polymarket-network.js';

interface Part {
  type: string;
  text?: string;
  output?: Record<string, unknown>;
}
interface Message {
  role: string;
  parts: Part[];
  metadata: { status: string };
}
interface PrivyCall {
  method: string;
  url: URL;
  body: Record<string, unknown> | undefined;
  headers: Headers;
}

const ENV_KEYS = ['APP_URL'];
/** The user's own Privy app (bring your own keys). */
const APP_ID = 'user-privy-app-1';
const APP_SECRET = 'privy_app_secret_users_own_1234';
const BAD_SECRET = 'privy_app_secret_wrong_00000000';
const ADDRESS = '0x1111111111111111111111111111111111111111';
const FRIEND = '0x2222222222222222222222222222222222222222';
const USDC_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const SOL_ADDRESS = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const SUI_ADDRESS =
  '0x7d20dcdb2bca4f508ea9613994683eb4e76e9c4ed371169677c1be02aaf0b58e';
const TRON_ADDRESS = 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8';
/** What the fake Privy's wallets hold. */
const HELD = [
  {
    wallet: 'wallet-1',
    chain: 'base',
    asset: 'eth',
    raw_value: '10000000000000000',
    raw_value_decimals: 18,
    display_values: { eth: '0.01' },
  },
  {
    wallet: 'wallet-1',
    chain: 'base',
    asset: 'usdc',
    raw_value: '40000000',
    raw_value_decimals: 6,
    display_values: { usdc: '40' },
  },
  // On Arbitrum: USDC, none of its coin for the fee.
  {
    wallet: 'wallet-1',
    chain: 'arbitrum',
    asset: 'usdc',
    raw_value: '20000000',
    raw_value_decimals: 6,
    display_values: { usdc: '20' },
  },
  {
    wallet: 'sol-wallet-1',
    chain: 'solana',
    asset: 'sol',
    raw_value: '1500000000',
    raw_value_decimals: 9,
    display_values: { sol: '1.5' },
  },
  {
    wallet: 'wallet-1',
    chain: 'base_sepolia',
    asset: 'eth',
    raw_value: '2000000000000000',
    raw_value_decimals: 18,
    display_values: { eth: '0.002' },
  },
  {
    wallet: 'wallet-1',
    chain: 'base_sepolia',
    asset: 'usdc',
    raw_value: '12500000',
    raw_value_decimals: 6,
    display_values: { usdc: '12.5' },
  },
];
const SOL_FRIEND = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T';
const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const NATIVE = '0x0000000000000000000000000000000000000000';
const PROXY_ABI = parseAbi([
  'function transferAndMulticall(address[] tokens, uint256[] amounts, (address target, bool allowFailure, uint256 value, bytes callData)[] calls, address refundTo, address nftRecipient, bytes metadata)',
]);
const DEPOSIT_ABI = parseAbi([
  'function depositErc20(address depositor, address token, uint256 amount, bytes32 id)',
]);

/**
 * Relay, as its API answers: a swap on one chain through its approval
 * proxy (99.8%), a bridge as a deposit into its depository (99.5%).
 */
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const FAKE_JUP = 'JUPfake1111111111111111111111111111111111111';
const SCAM_MINT = 'Scam111111111111111111111111111111111111111';

/**
 * Jupiter, faked at its API: prices from `jupiterRate` (USDC base units per
 * SOL), its default slippage 0.5%, too little for 400 SOL; the order's
 * transaction comes back to /execute signed by the Privy wallet.
 */
const jupiterOrders: JupiterOrderParams[] = [];
const jupiterExecuted: { signed: string; requestId: string }[] = [];
let jupiterRate = 125_000_000n;
const jupiter = {
  search: async (query: string) =>
    query === 'JUP'
      ? [
          {
            id: FAKE_JUP,
            symbol: 'JUP',
            name: 'Jup',
            decimals: 6,
            isVerified: false,
          },
          {
            id: JUP_MINT,
            symbol: 'JUP',
            name: 'Jupiter',
            decimals: 6,
            isVerified: true,
            organicScore: 98,
          },
        ]
      : query === SCAM_MINT
        ? [
            {
              id: SCAM_MINT,
              symbol: 'FREE',
              name: 'Free',
              decimals: 6,
              audit: { isSus: true },
            },
          ]
        : [],
  order: async (p: JupiterOrderParams) => {
    jupiterOrders.push(p);
    const n = jupiterOrders.length;
    const amount = BigInt(p.amount);
    const out =
      p.inputMint === SOL_MINT
        ? (amount * jupiterRate) / 1_000_000_000n
        : amount * 3n;
    const bps = p.slippageBps ?? 50;
    const enough = amount < 400_000_000_000n;
    return {
      inAmount: p.amount,
      outAmount: out.toString(),
      otherAmountThreshold: ((out * BigInt(10_000 - bps)) / 10_000n).toString(),
      ...(p.slippageBps !== undefined && { slippageBps: p.slippageBps }),
      priceImpact: -0.01,
      feeBps: 10,
      signatureFeeLamports: 5000,
      prioritizationFeeLamports: 95_000,
      router: 'metis',
      transaction: !p.taker ? null : enough ? `dW5zaWduZWQt${n}` : '',
      ...(!enough && { errorCode: 1, errorMessage: 'Insufficient funds' }),
      requestId: `req-${n}`,
    };
  },
  execute: async (signed: string, requestId: string) => {
    jupiterExecuted.push({ signed, requestId });
    return {
      status: 'Success',
      signature: '5wapSignature',
      code: 0,
      totalInputAmount: '200000000',
      totalOutputAmount: '24951234',
    };
  },
};

let lastSwap = { tokenIn: '', tokenOut: '', units: 0n, out: 0n };

/** 0x on Base: about 0.0007 ETH a dollar (zeroxRate, in wei a USDC unit); off unless a test turns it on. */
const ZEROX_SETTLER = '0x5555555555555555555555555555555555555555';
const EXEC_ABI = parseAbi([
  'function exec(address operator, address token, uint256 amount, address target, bytes data) payable returns (bytes)',
]);
let zeroxOn = false;
let zeroxRate = 700_000_000n;
const zeroxAsks: (ZeroXAsk & { firm: boolean })[] = [];
const zeroxQuote = (ask: ZeroXAsk, firm: boolean) => {
  zeroxAsks.push({ ...ask, firm });
  const units = BigInt(ask.sellAmount);
  const out = units * zeroxRate;
  lastSwap = {
    tokenIn: ask.sellToken,
    tokenOut: ask.buyToken === ZEROX_NATIVE ? NATIVE : ask.buyToken,
    units,
    out,
  };
  return Promise.resolve({
    liquidityAvailable: true,
    buyAmount: out.toString(),
    minBuyAmount: (
      (out * BigInt(10_000 - ask.slippageBps)) /
      10_000n
    ).toString(),
    sellAmount: ask.sellAmount,
    gas: '200000',
    issues: {
      allowance: { actual: '0', spender: ALLOWANCE_HOLDER },
      balance: null,
    },
    fees: {
      integratorFee: null,
      zeroExFee: { amount: '7500', token: ask.sellToken, type: 'volume' },
      gasFee: null,
    },
    tokenMetadata: {
      buyToken: { buyTaxBps: '0', sellTaxBps: '0' },
      sellToken: { buyTaxBps: '0', sellTaxBps: '0' },
    },
    ...(firm && {
      transaction: {
        to: ALLOWANCE_HOLDER,
        data: encodeFunctionData({
          abi: EXEC_ABI,
          args: [
            ZEROX_SETTLER,
            ask.sellToken as `0x${string}`,
            units,
            ZEROX_SETTLER,
            '0x',
          ],
        }),
        gas: '200000',
        value: '0',
      },
    }),
  });
};
const zerox = {
  configured: () => zeroxOn,
  price: (ask: ZeroXAsk) => zeroxQuote(ask, false),
  quote: (ask: ZeroXAsk) => zeroxQuote(ask, true),
};

/** CoW Protocol on Base: about 0.0004 WETH a USDC, after a 0.02 USDC network cost. */
const WETH_BASE = '0x4200000000000000000000000000000000000006';
const cowQuotes: (CowQuoteRequest & { chain: string })[] = [];
const cowPlaced: (CowOrderCreation & { chain: string })[] = [];
const cowCancelled: { orderUids: string[]; signature: string }[] = [];
let cowOrders: CowOrder[] = [];
const cow = {
  quote: async (chain: string, b: CowQuoteRequest) => {
    cowQuotes.push({ ...b, chain });
    const fee = 20_000n;
    const sell = BigInt(b.sellAmountBeforeFee) - fee;
    return {
      quote: {
        sellAmount: sell.toString(),
        buyAmount: (sell * 400_000_000n).toString(),
        feeAmount: fee.toString(),
        validTo: 1_900_000_000,
      },
      id: 42,
      verified: true,
      protocolFeeBps: '2',
    };
  },
  place: async (chain: string, b: CowOrderCreation) => {
    cowPlaced.push({ ...b, chain });
    return `0x${'ab'.repeat(56)}`;
  },
  order: async (_chain: string, uid: string) => {
    const found = cowOrders.find((o) => o.uid === uid);
    if (!found) throw new Error('No such order.');
    return found;
  },
  // Orders are per network: these are on Base.
  orders: async (chain: string) => (chain === 'base' ? cowOrders : []),
  cancel: async (
    _chain: string,
    b: { orderUids: string[]; signature: string },
  ) => {
    cowCancelled.push(b);
  },
};
/** What the Privy wallet lets CoW's vault relayer take now. */
let cowAllowance = 0n;
/** Order checks planned with Inngest (run by hand here). */
const checks: TradeOrderCheck[] = [];

const relayQuotes: Record<string, unknown>[] = [];
const relay = {
  configured: () => true,
  quote: async (b: {
    user: string;
    recipient: string;
    originChainId: number;
    destinationChainId: number;
    originCurrency: string;
    destinationCurrency: string;
    amount: string;
  }) => {
    relayQuotes.push(b);
    const units = BigInt(b.amount);
    const user = b.user as `0x${string}`;
    const approve = (spender: `0x${string}`) => ({
      id: 'approve',
      data: {
        to: b.originCurrency,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [spender, units],
        }),
        value: '0',
        chainId: b.originChainId,
      },
    });
    if (b.originChainId === b.destinationChainId) {
      // Buying ETH: about 0.0007 ETH a dollar.
      const out =
        b.destinationCurrency === NATIVE
          ? units * 700_000_000n
          : (units * 998n) / 1000n;
      lastSwap = {
        tokenIn: b.originCurrency,
        tokenOut: b.destinationCurrency,
        units,
        out,
      };
      return {
        requestId: '0xswap',
        steps: [
          approve(RELAY_APPROVAL_PROXY),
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
                  user,
                  user,
                  '0x',
                ],
              }),
              value: '0',
              chainId: b.originChainId,
            },
          },
        ],
        fees: { platform: { usd: '0.002' } },
        details: { currencyOut: { amount: out.toString() } },
      };
    }
    return {
      requestId: '0xrequest',
      steps: [
        approve(RELAY_DEPOSITORY),
        {
          id: 'deposit',
          data: {
            to: RELAY_DEPOSITORY,
            data: encodeFunctionData({
              abi: DEPOSIT_ABI,
              args: [
                user,
                b.originCurrency as `0x${string}`,
                units,
                `0x${'cd'.repeat(32)}`,
              ],
            }),
            value: '0',
            chainId: b.originChainId,
          },
        },
      ],
      fees: { platform: { usd: '0.03' } },
      details: {
        currencyOut: { amount: ((units * 995n) / 1000n).toString() },
        timeEstimate: 3,
      },
    };
  },
  status: async () => ({ status: 'success' as const, txHashes: [] }),
};

/** The Privy wallet's networks, read as public nodes would: 40 USDC on Base, no ETH there. */
const confirmed: string[] = [];
const evm = {
  balances: async (
    network: { key: string },
    _wallet: string,
    tokens: { address: string }[],
  ) => ({
    native: 0n,
    tokens: Object.fromEntries(
      tokens.map((t) => [
        t.address.toLowerCase(),
        network.key === 'base' && t.address === USDC_BASE ? 40_000_000n : 0n,
      ]),
    ),
  }),
  tokenInfo: async () => {
    throw new Error('No token there.');
  },
  // Relay's swap, run: the USDC leaves, what's bought arrives.
  simulate: async () => ({
    ok: true,
    changes: {
      [lastSwap.tokenIn.toLowerCase()]: -lastSwap.units,
      [lastSwap.tokenOut === NATIVE
        ? '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
        : lastSwap.tokenOut.toLowerCase()]: lastSwap.out,
    },
  }),
  confirmed: async (_network: unknown, hash: string) => {
    confirmed.push(hash);
    return true;
  },
  allowance: async () => cowAllowance,
};

/** Aave on Base, read as a public node would: a USDC market, nothing supplied or owed yet. */
const A_USDC_BASE = '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB';
const aaveChain = {
  reserve: async (_client: unknown, _aave: unknown, asset: string) =>
    asset.toLowerCase() === USDC_BASE.toLowerCase()
      ? {
          aToken: A_USDC_BASE,
          debtToken: '0x59dca05b6c26dbd64b5381374aAaC5CD05644C28',
          liquidityRate: 3n * 10n ** 25n,
          borrowRate: 5n * 10n ** 25n,
          ltv: 7500n,
          liquidationThreshold: 7800n,
          borrowingEnabled: true,
          active: true,
          frozen: false,
          paused: false,
        }
      : null,
  account: async () => ({
    collateral: 0n,
    debt: 0n,
    availableBorrows: 0n,
    liquidationThreshold: 0n,
    healthFactor: 2n ** 256n - 1n,
  }),
  price: async () => 100_000_000n,
};

/** Uniswap on Base: 5 USDC gets 0.003 WETH, less than Relay's route. */
const uniswapChain = {
  quote: async () => ({
    amountOut: 3_000_000_000_000_000n,
    fee: 500,
    gasEstimate: 100_000n,
  }),
  quoteAt: async () => null,
};

// The user's wallet for agents, in their own Privy app (bring your own keys):
// connecting it with their keys (made there, or found again), what's in it on
// each network, and paying from it once the user approves. Privy is faked at
// fetch; the reply runs in-process.
describe('Privy wallet (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const emails: string[] = [];
  let answers: FakeAnswer[] = [];
  const model = new FakeModel(() => answers.shift() ?? 'No answer queued.', {
    modelId: 'fake-model',
  });
  const runs: Promise<unknown>[] = [];
  const realFetch = globalThis.fetch;
  let privy: PrivyCall[] = [];
  /** The wallets Privy has, by external id. */
  let wallets: Record<string, { id: string; address: string }> = {};
  /** The policies in the user's Privy app. */
  let policies: { id: string; name: string; chain_type: string }[] = [];
  /** Privy turns the keys down from now on (the secret was rotated). */
  let rotated = false;
  const env = { ...process.env };

  const http = () => request(app.getHttpServer());

  function fakePrivy() {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : input.toString(),
        );
        if (url.hostname !== 'api.privy.io') return realFetch(input, init);
        const method = init?.method ?? 'GET';
        const body =
          typeof init?.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        const headers = new Headers(init?.headers);
        privy.push({ method, url, body, headers });
        const [id, secret] = Buffer.from(
          (headers.get('authorization') ?? '').replace('Basic ', ''),
          'base64',
        )
          .toString()
          .split(':');
        if (id !== APP_ID || secret !== APP_SECRET || rotated)
          return Response.json(
            { error: 'Invalid app ID or app secret' },
            { status: 401 },
          );

        if (url.pathname === '/v1/policies' && method === 'GET')
          return Response.json({ data: policies, next_cursor: null });
        if (url.pathname === '/v1/policies' && method === 'POST') {
          const policy = {
            id: `policy-${policies.length + 1}`,
            name: body!.name as string,
            chain_type: body!.chain_type as string,
          };
          policies.push(policy);
          return Response.json({ ...body, ...policy });
        }
        if (url.pathname.startsWith('/v1/policies/') && method === 'PATCH') {
          const policy = policies.find(
            (p) => url.pathname === `/v1/policies/${p.id}`,
          )!;
          return Response.json({ ...policy, ...body });
        }
        if (url.pathname === '/v1/wallets' && method === 'GET') {
          const found = wallets[url.searchParams.get('external_id') ?? ''];
          return Response.json({
            data: found ? [{ ...found, chain_type: 'ethereum' }] : [],
            next_cursor: null,
          });
        }
        if (url.pathname === '/v1/wallets/wallet-1' && method === 'PATCH')
          return Response.json({
            id: 'wallet-1',
            address: ADDRESS,
            chain_type: 'ethereum',
            ...body,
          });
        if (url.pathname === '/v1/wallets' && method === 'POST') {
          const wallet = {
            solana: { id: 'sol-wallet-1', address: SOL_ADDRESS },
            sui: { id: 'sui-wallet-1', address: SUI_ADDRESS },
            tron: { id: 'tron-wallet-1', address: TRON_ADDRESS },
          }[body!.chain_type as string] ?? { id: 'wallet-1', address: ADDRESS };
          wallets[body!.external_id as string] = wallet;
          return Response.json({ ...wallet, chain_type: 'ethereum' });
        }
        // As Privy: one asset per query value ("eth,usdc" is turned down),
        // and only what was asked for comes back.
        if (url.pathname.endsWith('/balance')) {
          const assets = url.searchParams.getAll('asset');
          if (assets.some((a) => a.includes(',')))
            return Response.json(
              { error: `[Input error] \`asset\`: Invalid enum value.` },
              { status: 400 },
            );
          const chain = url.searchParams.get('chain');
          return Response.json({
            balances: HELD.filter(
              (b) =>
                url.pathname === `/v1/wallets/${b.wallet}/balance` &&
                b.chain === chain &&
                assets.includes(b.asset),
            ).map(({ wallet: _wallet, ...b }) => b),
          });
        }
        if (url.pathname === '/v1/wallets/wallet-1/transfer/quote')
          return Response.json({
            ...body,
            estimated_input_amount: body!.amount,
            estimated_output_amount: '24.9',
            estimated_fees: [{ type: 'relayer', amount: '0.10' }],
            expires_at: 1_900_000_000,
          });
        if (url.pathname === '/v1/wallets/wallet-1/transfer')
          return Response.json({
            id: 'bridge-1',
            type: 'transfer',
            status: 'pending',
            wallet_id: 'wallet-1',
          });
        if (url.pathname === '/v1/wallets/wallet-1/actions/bridge-1')
          return Response.json({
            id: 'bridge-1',
            type: 'transfer',
            status: 'succeeded',
            wallet_id: 'wallet-1',
            steps: [
              {
                type: 'evm_transaction',
                status: 'confirmed',
                transaction_hash: '0xbridge',
              },
              { type: 'external_transaction', status: 'confirmed' },
            ],
          });
        if (url.pathname === '/v1/wallets/sol-wallet-1/transfer')
          return Response.json({
            id: 'action-1',
            type: 'transfer',
            status: 'pending',
            wallet_id: 'sol-wallet-1',
            source_chain: 'solana',
            destination_address: (body!.destination as { address: string })
              .address,
            destination_amount: null,
            created_at: new Date().toISOString(),
          });
        if (url.pathname === '/v1/wallets/sol-wallet-1/actions/action-1')
          return Response.json({
            id: 'action-1',
            type: 'transfer',
            status: 'succeeded',
            wallet_id: 'sol-wallet-1',
            steps: [
              {
                type: 'svm_transaction',
                status: 'confirmed',
                transaction_hash: '5olanaHash',
              },
            ],
          });
        // As a Privy app set for wallets to pay fees in tokens: on
        // Arbitrum (no ETH) a plain send has too little for the fee, and
        // sponsorship needs to know the token; with USDC named, it's sent,
        // with its hash a moment later.
        if (
          url.pathname === '/v1/wallets/wallet-1/rpc' &&
          body!.caip2 === 'eip155:42161'
        ) {
          if (!body!.sponsor)
            return Response.json(
              { error: 'Wallet has insufficient funds for gas' },
              { status: 400 },
            );
          if (!body!.sponsor_options)
            return Response.json(
              {
                error:
                  'sponsor_options is required for user-pays gas sponsorship',
              },
              { status: 400 },
            );
          return Response.json({
            method: 'eth_sendTransaction',
            data: { hash: '', transaction_id: 'tx-1', caip2: body!.caip2 },
          });
        }
        // Signing a Solana transaction (Jupiter's), without sending it.
        if (
          url.pathname === '/v1/wallets/sol-wallet-1/rpc' &&
          body!.method === 'signTransaction'
        )
          return Response.json({
            method: 'signTransaction',
            data: {
              encoding: 'base64',
              signed_transaction: `signed:${(body!.params as { transaction: string }).transaction}`,
            },
          });
        // Signing typed data (a CoW order), without sending anything.
        if (
          url.pathname === '/v1/wallets/wallet-1/rpc' &&
          body!.method === 'eth_signTypedData_v4'
        )
          return Response.json({
            method: 'eth_signTypedData_v4',
            data: { encoding: 'hex', signature: `0x${'5e'.repeat(65)}` },
          });
        if (url.pathname === '/v1/wallets/wallet-1/rpc')
          return Response.json({
            method: 'eth_sendTransaction',
            data: { hash: '0xabc', caip2: 'eip155:84532' },
          });
        if (url.pathname === '/v1/transactions/tx-1')
          return Response.json({
            id: 'tx-1',
            caip2: 'eip155:42161',
            created_at: 1_900_000_000,
            status: 'broadcasted',
            transaction_hash: '0xsponsored',
            wallet_id: 'wallet-1',
          });
        return Response.json({ error: 'Not found' }, { status: 404 });
      });
  }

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
      data: { tools: ['wallet'] },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    return { token, orgId, agentId, userId: user.id };
  }

  const connect = (token: string, appSecret = APP_SECRET) =>
    http()
      .put('/integrations/wallet/keys')
      .auth(token, { type: 'bearer' })
      .send({ appId: APP_ID, appSecret });

  function chat(token: string, orgId: string, agentId: string) {
    const base = `/organisations/${orgId}/agents/${agentId}/conversations`;
    return {
      base,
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
    };
  }

  const output = (m: Message, tool: string) =>
    m.parts.find((p) => p.type === `tool-${tool}`)?.output;

  beforeAll(async () => {
    process.env.APP_URL = 'http://app.test';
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
      .overrideProvider(RelayApi)
      .useValue(relay)
      .overrideProvider(JupiterApi)
      .useValue(jupiter)
      .overrideProvider(ZeroXApi)
      .useValue(zerox)
      .overrideProvider(CowApi)
      .useValue(cow)
      .overrideProvider(TradeOrderQueue)
      .useValue({ plan: async (c: TradeOrderCheck) => void checks.push(c) })
      .overrideProvider(AaveChain)
      .useValue(aaveChain)
      .overrideProvider(UniswapChain)
      .useValue(uniswapChain)
      .overrideProvider(EvmChains)
      .useValue(evm)
      .overrideProvider(ChatRealtime)
      .useValue({
        publish: async () => undefined,
        publishRun: async () => undefined,
        replyStarted: () => undefined,
        token: async () => ({}),
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    relayQuotes.length = 0;
    confirmed.length = 0;
    jupiterOrders.length = 0;
    jupiterExecuted.length = 0;
    jupiterRate = 125_000_000n;
    zeroxOn = false;
    zeroxRate = 700_000_000n;
    zeroxAsks.length = 0;
    cowQuotes.length = 0;
    cowPlaced.length = 0;
    cowCancelled.length = 0;
    cowOrders = [];
    cowAllowance = 0n;
    checks.length = 0;
    privy = [];
    wallets = {};
    policies = [];
    rotated = false;
    fakePrivy();
  });

  afterEach(async () => {
    await Promise.allSettled(runs.splice(0));
    answers = [];
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.organisation.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await app.close();
    for (const key of ENV_KEYS)
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
  });

  it("connects the user's own Privy app, makes the wallet there, and finds it again", async () => {
    const me = await account('connect');
    const { body } = await connect(me.token).expect(200);
    expect(body).toMatchObject({
      address: ADDRESS,
      appId: APP_ID,
      secretHint: APP_SECRET.slice(-4),
    });
    expect(JSON.stringify(body)).not.toContain(APP_SECRET);
    expect(body.networks.map((n: { key: string }) => n.key)).toEqual([
      'ethereum',
      'base',
      'arbitrum',
      'optimism',
      'polygon',
      'base_sepolia',
      'solana',
    ]);
    expect(body).toMatchObject({
      solanaAddress: SOL_ADDRESS,
      suiAddress: SUI_ADDRESS,
      tronAddress: TRON_ADDRESS,
    });

    // Every call went to the user's own app, with their keys.
    expect(privy.every((c) => c.headers.get('privy-app-id') === APP_ID)).toBe(
      true,
    );
    const policy = privy.find(
      (c) => c.url.pathname === '/v1/policies' && c.method === 'POST',
    )!;
    expect(policy.body).toMatchObject({
      chain_type: 'ethereum',
      rules: [
        {
          method: 'eth_sendTransaction',
          action: 'ALLOW',
          conditions: [
            {
              field: 'chain_id',
              operator: 'in',
              value: ['1', '8453', '42161', '10', '137', '84532'],
            },
          ],
        },
        // Privy Bridge: its transfer action needs a rule of its own.
        {
          method: 'transfer',
          action: 'ALLOW',
          conditions: [
            {
              field_source: 'action_request_body',
              field: 'source.chain',
              operator: 'in',
              value: ['ethereum', 'base', 'arbitrum', 'optimism', 'polygon'],
            },
          ],
        },
        // CoW Protocol: typed data only for its settlement contract, a rule
        // per network and address spelling (Privy takes only eq on chainId).
        ...[1, 8453, 42161, 137].flatMap((chainId) =>
          [COW_SETTLEMENT, COW_SETTLEMENT.toLowerCase()].map((contract) => ({
            method: 'eth_signTypedData_v4',
            action: 'ALLOW',
            conditions: [
              {
                field_source: 'ethereum_typed_data_domain',
                field: 'verifyingContract',
                operator: 'eq',
                value: contract,
              },
              {
                field_source: 'ethereum_typed_data_domain',
                field: 'chainId',
                operator: 'eq',
                value: String(chainId),
              },
            ],
          })),
        ),
        // Hyperliquid's account actions (approving makbots' trading key,
        // withdrawals): signed for Arbitrum's chain id, no contract.
        {
          method: 'eth_signTypedData_v4',
          action: 'ALLOW',
          conditions: [
            {
              field_source: 'ethereum_typed_data_domain',
              field: 'verifyingContract',
              operator: 'eq',
              value: '0x0000000000000000000000000000000000000000',
            },
            {
              field_source: 'ethereum_typed_data_domain',
              field: 'chainId',
              operator: 'eq',
              value: '42161',
            },
          ],
        },
        // Polymarket: signing in to its order book (its fixed message, no
        // contract), and orders to its three exchanges on Polygon. No
        // Deposit Wallet yet, so no rule for its batches.
        {
          name: 'Polymarket sign-in',
          method: 'eth_signTypedData_v4',
          conditions: [
            { field: 'chainId', value: '137' },
            {
              field_source: 'ethereum_typed_data_message',
              typed_data: { primary_type: 'ClobAuth' },
              field: 'message',
              operator: 'eq',
              value: 'This message attests that I control the given wallet',
            },
          ],
        },
        ...POLYMARKET_EXCHANGES.flatMap((exchange) =>
          [exchange, exchange.toLowerCase()].map((contract) => ({
            method: 'eth_signTypedData_v4',
            conditions: [
              { field: 'verifyingContract', value: contract },
              { field: 'chainId', value: '137' },
            ],
          })),
        ),
      ],
    });
    // Privy refuses rule names of 50 characters or more.
    const ruleNames = (policy.body as { rules: { name: string }[] }).rules.map(
      (r) => r.name,
    );
    expect(ruleNames.filter((n) => n.length >= 50)).toEqual([]);
    const made = privy.find(
      (c) => c.url.pathname === '/v1/wallets' && c.method === 'POST',
    )!;
    expect(made.body).toMatchObject({
      chain_type: 'ethereum',
      external_id: `makbots-${me.userId}`,
      policy_ids: ['policy-1'],
    });
    // Its Solana, Sui and Tron wallets, made alongside it.
    for (const chain of ['solana', 'sui', 'tron']) {
      const other = privy.find(
        (c) => c.method === 'POST' && c.body?.chain_type === chain,
      )!;
      expect(other.body).toMatchObject({
        external_id: `makbots-${me.userId}-${chain}`,
      });
      expect(other.headers.get('privy-idempotency-key')).toBe(
        `makbots-${chain}-${me.userId}`,
      );
    }
    expect(made.headers.get('privy-idempotency-key')).toBe(
      `makbots-wallet-${me.userId}`,
    );

    // The secret is kept encrypted, never as it was given.
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId, provider: 'privy' },
    });
    expect(row.encryptedAccessToken).toBeTruthy();
    expect(row.encryptedAccessToken).not.toContain(APP_SECRET);
    expect(JSON.stringify(row.settings)).not.toContain(APP_SECRET);

    const listed = await http()
      .get('/integrations')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(listed.body).toEqual([
      expect.objectContaining({ provider: 'privy', accountEmail: ADDRESS }),
    ]);

    // Disconnected and connected again: the same wallet, not a new one.
    await http()
      .delete('/integrations/privy')
      .auth(me.token, { type: 'bearer' })
      .expect(204);
    await http()
      .get('/integrations/wallet')
      .auth(me.token, { type: 'bearer' })
      .expect(404);
    privy = [];
    await connect(me.token).expect(200);
    expect(privy.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'GET /v1/wallets',
      // Its policy, found again and kept up to date: not a second one.
      'GET /v1/policies',
      'PATCH /v1/policies/policy-1',
      'PATCH /v1/wallets/wallet-1',
      'GET /v1/wallets',
      'GET /v1/wallets',
      'GET /v1/wallets',
    ]);
    const again = await http()
      .get('/integrations/wallet')
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(again.body).toMatchObject({ address: ADDRESS });
  });

  it("turns down keys Privy doesn't accept, saving nothing", async () => {
    const me = await account('bad-keys');
    const { body } = await connect(me.token, BAD_SECRET).expect(400);
    expect(body.message).toContain(
      "Privy didn't accept that app ID and secret",
    );
    expect(
      await prisma.connection.count({
        where: { userId: me.userId, provider: 'privy' },
      }),
    ).toBe(0);
    await http()
      .put('/integrations/wallet/keys')
      .auth(me.token, { type: 'bearer' })
      .send({ appId: 'x', appSecret: APP_SECRET })
      .expect(400);
  });

  it('shows the balance, and sends USDC once the user approves it', async () => {
    const me = await account('send');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/wallet/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['send'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'bal-1', name: 'wallet_get_balance', input: {} }] },
      {
        toolCalls: [
          {
            id: 'send-1',
            name: 'wallet_send',
            input: {
              network: 'base_sepolia',
              asset: 'USDC',
              amount: '50',
              to: FRIEND,
            },
          },
        ],
      },
      {
        toolCalls: [
          {
            id: 'send-pol',
            name: 'wallet_send',
            input: {
              network: 'base_sepolia',
              asset: 'POL',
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
            name: 'wallet_send',
            input: {
              network: 'base_sepolia',
              asset: 'usdc',
              amount: '5',
              to: FRIEND,
            },
          },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Send my friend 5 USDC');
    const [, reply] = await c.settled(id, 2);
    const balance = output(reply, 'wallet_get_balance')!;
    expect(balance).toMatchObject({
      address: ADDRESS,
      testFunds: expect.stringContaining('faucet'),
    });
    expect(balance.networks).toContainEqual({
      network: 'base_sepolia',
      name: 'Base Sepolia (test network)',
      balances: { ETH: '0.002', USDC: '12.5' },
      testnet: true,
    });
    expect(balance).toMatchObject({
      solanaAddress: SOL_ADDRESS,
      suiAddress: SUI_ADDRESS,
      tronAddress: TRON_ADDRESS,
    });
    expect(balance.networks).toContainEqual({
      network: 'solana',
      name: 'Solana',
      balances: { SOL: '1.5', USDC: '0' },
    });
    expect(balance.networks).toContainEqual({
      network: 'polygon',
      name: 'Polygon',
      balances: { POL: '0', USDC: '0' },
    });
    // More than it has: told, nothing asked.
    const parts = reply.parts.filter((p) => p.type === 'tool-wallet_send');
    expect(parts[0].output).toEqual({
      error: 'The wallet has only 12.5 USDC on Base Sepolia (test network).',
    });
    // Polygon's coin isn't Base Sepolia's.
    expect(parts[1].output).toEqual({
      error: 'On Base Sepolia (test network), send one of: ETH, USDC.',
    });
    const card = parts[2].output!;
    expect(card).toMatchObject({
      status: 'pending',
      action: 'wallet_send',
      title: 'Send 5 USDC',
    });
    // What the chat's payment card shows, the same for any wallet.
    expect(card.input).toMatchObject({
      checkout: {
        walletApp: 'wallet',
        chain: {
          key: 'base_sepolia',
          name: 'Base Sepolia (test network)',
          family: 'base',
          mainnet: false,
        },
        wallet: ADDRESS,
        token: { symbol: 'USDC', amount: '5' },
        to: FRIEND,
        balanceAfter: '7.5 USDC',
      },
    });
    expect(privy.some((c) => c.url.pathname.endsWith('/rpc'))).toBe(false);

    answers = ['Sent.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    const sent = thread[1].parts.filter((p) => p.type === 'tool-wallet_send');
    expect(sent[2].output).toMatchObject({
      status: 'approved',
      result: {
        sent: {
          network: 'Base Sepolia (test network)',
          asset: 'USDC',
          amount: '5',
          to: FRIEND,
          link: 'https://sepolia.basescan.org/tx/0xabc',
        },
      },
    });
    // The card's details weren't sent on as part of the payment.
    expect(
      (sent[2].output as { result: { sent: object } }).result.sent,
    ).not.toHaveProperty('checkout');
    const rpc = privy.filter((c) => c.url.pathname.endsWith('/rpc'));
    expect(rpc).toHaveLength(1);
    expect(rpc[0].body).toMatchObject({
      method: 'eth_sendTransaction',
      caip2: 'eip155:84532',
      params: {
        transaction: {
          to: USDC_SEPOLIA,
          chain_id: 84532,
          data: `0xa9059cbb${FRIEND.slice(2).padStart(64, '0')}${(5_000_000).toString(16).padStart(64, '0')}`,
        },
      },
    });
  });

  it("uses the Privy app's fee sponsorship when the wallet has none of the network's coin", async () => {
    const me = await account('gas');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/wallet/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['send'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'bal-1', name: 'wallet_get_balance', input: {} }] },
      {
        toolCalls: [
          {
            id: 'send-1',
            name: 'wallet_send',
            input: {
              network: 'arbitrum',
              asset: 'USDC',
              amount: '5',
              to: FRIEND,
            },
          },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Send my friend 5 USDC on Arbitrum');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'wallet_get_balance')).toMatchObject({
      networkFees: expect.stringContaining('fee-sponsorship'),
    });
    // No ETH on Arbitrum: asked anyway, the card saying how the fee is paid.
    const card = output(reply, 'wallet_send')!;
    expect(card).toMatchObject({ status: 'pending' });
    expect(card.input).toMatchObject({
      checkout: {
        token: { symbol: 'USDC', amount: '5' },
        networkFee: 'Privy fee sponsorship (no ETH in the wallet)',
        balanceAfter: '15 USDC',
      },
    });

    answers = ['Sent.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'wallet_send')).toMatchObject({
      status: 'approved',
      result: {
        sent: {
          network: 'Arbitrum',
          transaction: '0xsponsored',
          link: 'https://arbiscan.io/tx/0xsponsored',
        },
      },
    });
    // Plain, then app-paid, then paid in USDC, as the Privy app is set up.
    const rpc = privy.filter((c) => c.url.pathname.endsWith('/rpc'));
    expect(rpc.map((c) => [c.body!.sponsor, c.body!.sponsor_options])).toEqual([
      [undefined, undefined],
      [true, undefined],
      [true, { asset: 'usdc' }],
    ]);
  });

  it('swaps on the Privy wallet through Relay, found as the best deal, each step sent in turn once approved', async () => {
    const me = await account('privy-relay-swap');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['wallet', 'relay'] },
    });
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/relay/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['trade'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const trade = { chain: 'base', from: 'USDC', to: 'ETH', amount: '5' };
    answers = [
      { toolCalls: [{ id: 'b-1', name: 'find_best_swap', input: trade }] },
      { toolCalls: [{ id: 's-1', name: 'relay_swap', input: trade }] },
      'Approve it above.',
    ];
    await c.send(id, 'Get me some ETH on Base for 5 USDC');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'find_best_swap')).toMatchObject({
      best: 'Relay (Privy wallet)',
      options: [
        {
          app: 'Relay',
          wallet: 'Privy',
          get: 'about 0.0035 ETH',
          canSwap: true,
          youHaveAccess: true,
          swapWith: 'relay_swap',
        },
        // From the same wallet: Uniswap gets less.
        {
          app: 'Uniswap',
          wallet: 'Privy',
          get: 'about 0.003 WETH',
          canSwap: true,
          youHaveAccess: false,
        },
      ],
    });
    // Priced for the Privy wallet, buying the coin itself.
    expect(relayQuotes[0]).toMatchObject({
      user: ADDRESS,
      originChainId: 8453,
      originCurrency: USDC_BASE,
      destinationCurrency: NATIVE,
    });
    const card = output(reply, 'relay_swap')!;
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Swap 5 USDC for ETH',
    });
    expect(card.input).toMatchObject({
      checkout: {
        walletApp: 'wallet',
        app: 'relay',
        chain: { key: 'base', name: 'Base' },
        wallet: ADDRESS,
        sell: { symbol: 'USDC', amount: '5' },
        buy: { symbol: 'ETH', amount: '0.0035' },
        balanceAfter: '35 USDC',
      },
    });
    expect(privy.some((p) => p.url.pathname.endsWith('/rpc'))).toBe(false);

    answers = ['Swapped.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'relay_swap')).toMatchObject({
      status: 'approved',
      result: {
        swapped: {
          chain: 'Base',
          sold: '5 USDC',
          link: 'https://basescan.org/tx/0xabc',
        },
      },
    });
    // makbots' own approval of exactly 5 USDC to Relay's proxy, confirmed,
    // then Relay's checked swap.
    const rpc = privy.filter((p) => p.url.pathname.endsWith('/rpc'));
    expect(
      rpc.map((p) => {
        const tx = (p.body!.params as { transaction: Record<string, string> })
          .transaction;
        return [p.body!.caip2, tx.to, tx.data.slice(0, 10)];
      }),
    ).toEqual([
      ['eip155:8453', USDC_BASE, '0x095ea7b3'],
      ['eip155:8453', RELAY_APPROVAL_PROXY, '0xf9e4bab4'],
    ]);
    expect(confirmed).toEqual(['0xabc', '0xabc']);
  });

  it('swaps on Base through 0x from the Privy wallet once approved, tightening its slippage to keep the minimum approved', async () => {
    zeroxOn = true;
    const me = await account('privy-zerox-swap');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['wallet', 'zerox'] },
    });
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/zerox/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['trade'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const trade = { chain: 'base', from: 'USDC', to: 'ETH', amount: '5' };
    answers = [
      { toolCalls: [{ id: 'q-1', name: 'zerox_swap_quote', input: trade }] },
      { toolCalls: [{ id: 's-1', name: 'zerox_swap', input: trade }] },
      'Approve it above.',
    ];
    await c.send(id, 'Swap 5 USDC for ETH on Base with 0x');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'zerox_swap_quote')).toMatchObject({
      chain: 'Base',
      wallet: 'Privy',
      sell: '5 USDC',
      get: 'about 0.0035 ETH',
      minimumReceived: '0.003465 ETH',
      zeroExFee: '0.0075 USDC',
      canSwap: true,
    });
    // Priced for the Privy wallet, buying the coin itself (0x's address for it).
    expect(zeroxAsks[0]).toMatchObject({
      chainId: 8453,
      sellToken: USDC_BASE,
      buyToken: ZEROX_NATIVE,
      sellAmount: '5000000',
      taker: ADDRESS,
      slippageBps: 100,
      firm: false,
    });
    const card = output(reply, 'zerox_swap')!;
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Swap 5 USDC for ETH',
    });
    expect(card.input).toMatchObject({
      minOut: '3465000000000000',
      checkout: {
        walletApp: 'wallet',
        app: 'zerox',
        chain: { key: 'base', name: 'Base' },
        wallet: ADDRESS,
        sell: { symbol: 'USDC', amount: '5' },
        buy: { symbol: 'ETH', amount: '0.0035' },
        minimumReceived: '0.003465 ETH',
        balanceAfter: '35 USDC',
        fee: '0.0075 USDC',
      },
    });
    expect(privy.some((p) => p.url.pathname.endsWith('/rpc'))).toBe(false);

    // The price slips 0.5% before it's approved: still above the minimum,
    // but 0x's own on-chain minimum at 1% would be under it.
    zeroxRate = 696_500_000n;
    zeroxAsks.length = 0;
    answers = ['Swapped.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'zerox_swap')).toMatchObject({
      status: 'approved',
      result: {
        swapped: {
          chain: 'Base',
          sold: '5 USDC',
          atLeast: '0.003465 ETH',
          link: 'https://basescan.org/tx/0xabc',
        },
      },
    });
    // Asked again with only the room left above the minimum approved.
    expect(zeroxAsks.map((a) => [a.firm, a.slippageBps])).toEqual([
      [true, 100],
      [true, 50],
    ]);
    // makbots' own approval of exactly 5 USDC to AllowanceHolder, then 0x's checked swap.
    const rpc = privy.filter((p) => p.url.pathname.endsWith('/rpc'));
    const sent = rpc.map((p) => {
      const tx = (p.body!.params as { transaction: Record<string, string> })
        .transaction;
      return [p.body!.caip2 as string, tx.to, tx.data];
    });
    expect(
      sent.map(([chain, to, data]) => [chain, to, data.slice(0, 10)]),
    ).toEqual([
      ['eip155:8453', USDC_BASE, '0x095ea7b3'],
      ['eip155:8453', ALLOWANCE_HOLDER, '0x2213bc0b'],
    ]);
    expect(
      decodeFunctionData({ abi: erc20Abi, data: sent[0][2] as `0x${string}` })
        .args,
    ).toEqual([ALLOWANCE_HOLDER, 5_000_000n]);
  });

  it('refuses a 0x swap whose price fell under the minimum approved, sending nothing', async () => {
    zeroxOn = true;
    const me = await account('zerox-moved');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/zerox/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['trade'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 's-1',
            name: 'zerox_swap',
            input: { chain: 'base', from: 'USDC', to: 'ETH', amount: '5' },
          },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Swap 5 USDC for ETH on Base');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'zerox_swap')!;
    zeroxRate = 600_000_000n;
    answers = ['The price moved.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'zerox_swap')).toMatchObject({
      status: 'approved',
      error:
        'The price moved: it would now get about 0.003 ETH, under the 0.003465 ETH approved. Nothing was swapped. Ask again for a new price.',
    });
    expect(privy.some((p) => p.url.pathname.endsWith('/rpc'))).toBe(false);
  });

  it('places a CoW limit order on Base once approved: the token approved for open orders, then the order signed', async () => {
    const me = await account('cow-limit');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/cow/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['trade'] })
      .expect(200);
    // An open order already sells 5 USDC: the approval covers both.
    cowOrders = [openOrder(`0x${'cd'.repeat(56)}`, 5_000_000n)];
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const order = {
      chain: 'base',
      from: 'USDC',
      to: 'WETH',
      amount: '10',
      limitPrice: '0.0005',
    };
    answers = [
      { toolCalls: [{ id: 'q-1', name: 'cow_get_quote', input: order }] },
      { toolCalls: [{ id: 'o-1', name: 'cow_place_order', input: order }] },
      'Approve it above.',
    ];
    await c.send(id, 'Sell 10 USDC for WETH when WETH is at 2,000 USDC');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'cow_get_quote')).toMatchObject({
      chain: 'Base',
      sell: '10 USDC',
      marketGets: 'about 0.003992 WETH',
      networkCost: 'about 0.02 USDC, paid out of the trade',
      cowFee: '0.02% of the trade',
      order: {
        kind: 'limit',
        atLeast: '0.005 WETH',
        expires: 'in 7 days',
        fillsNow: false,
      },
      canPlace: true,
    });
    expect(cowQuotes[0]).toMatchObject({
      chain: 'base',
      sellToken: USDC_BASE,
      buyToken: WETH_BASE,
      from: ADDRESS,
      receiver: ADDRESS,
      kind: 'sell',
      sellAmountBeforeFee: '10000000',
    });
    const card = output(reply, 'cow_place_order')!;
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Limit order: sell 10 USDC for at least 0.005 WETH',
    });
    expect(card.input).toMatchObject({
      minOut: '5000000000000000',
      validFor: 7 * 24 * 3600,
      checkout: {
        walletApp: 'wallet',
        app: 'cow',
        chain: { key: 'base', name: 'Base' },
        wallet: ADDRESS,
        sell: { symbol: 'USDC', amount: '10' },
        buy: { symbol: 'WETH', amount: '0.005' },
        minimumReceived: '0.005 WETH',
        balanceAfter: '30 USDC',
        rate: '1 USDC ≈ 0.0005 WETH',
        order: { kind: 'limit', expires: 'in 7 days' },
      },
    });
    expect(cowPlaced).toHaveLength(0);
    expect(privy.some((p) => p.url.pathname.endsWith('/rpc'))).toBe(false);

    answers = ['Placed.'];
    const before = Math.floor(Date.now() / 1000);
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    const uid = `0x${'ab'.repeat(56)}`;
    expect(output(thread[1], 'cow_place_order')).toMatchObject({
      status: 'approved',
      result: {
        placed: {
          chain: 'Base',
          sell: '10 USDC',
          atLeast: '0.005 WETH',
          orderId: uid,
          link: `https://explorer.cow.fi/base/orders/${uid}`,
        },
      },
    });
    // The USDC approved to CoW's vault relayer for both open orders, then
    // the order signed (typed data, nothing sent).
    const rpc = privy.filter((p) => p.url.pathname.endsWith('/rpc'));
    expect(rpc.map((p) => p.body!.method)).toEqual([
      'eth_sendTransaction',
      'eth_signTypedData_v4',
    ]);
    const tx = (rpc[0].body!.params as { transaction: Record<string, string> })
      .transaction;
    expect(tx.to).toBe(USDC_BASE);
    expect(
      decodeFunctionData({ abi: erc20Abi, data: tx.data as `0x${string}` })
        .args,
    ).toEqual([COW_VAULT_RELAYER, 15_000_000n]);
    const typed = (
      rpc[1].body!.params as {
        typed_data: {
          domain: Record<string, unknown>;
          primary_type: string;
          message: Record<string, unknown>;
        };
      }
    ).typed_data;
    expect(typed).toMatchObject({
      primary_type: 'Order',
      domain: {
        name: 'Gnosis Protocol',
        version: 'v2',
        chainId: 8453,
        verifyingContract: COW_SETTLEMENT,
      },
      message: {
        sellToken: USDC_BASE,
        buyToken: WETH_BASE,
        receiver: ADDRESS,
        sellAmount: '10000000',
        buyAmount: '5000000000000000',
        feeAmount: '0',
        kind: 'sell',
        partiallyFillable: false,
      },
    });
    // Placed as signed, by the wallet, open for a week.
    expect(cowPlaced).toHaveLength(1);
    const placed = cowPlaced[0];
    expect(placed).toMatchObject({
      chain: 'base',
      ...typed.message,
      // The full app data, with its hash (what was signed).
      appData: '{"appCode":"makbots","metadata":{},"version":"1.3.0"}',
      signingScheme: 'eip712',
      signature: `0x${'5e'.repeat(65)}`,
      from: ADDRESS,
      appDataHash: typed.message.appData,
    });
    expect(placed.validTo - before).toBeGreaterThanOrEqual(7 * 24 * 3600);
    expect(placed.validTo - before).toBeLessThan(7 * 24 * 3600 + 60);

    // Tracked from the chat it was placed in, its first check in 2 minutes.
    const tracked = await prisma.tradeOrder.findFirstOrThrow({
      where: { externalId: uid },
    });
    expect(tracked).toMatchObject({
      provider: 'cow',
      chain: 'base',
      kind: 'limit',
      status: 'OPEN',
      agentId: me.agentId,
      conversationId: id,
      sellSymbol: 'USDC',
      sellAmount: '10000000',
      buySymbol: 'WETH',
      buyAmount: '5000000000000000',
    });
    expect(checks).toHaveLength(1);
    expect(checks[0].orderId).toBe(tracked.id);
    const firstIn = new Date(checks[0].at).getTime() - Date.now();
    expect(firstIn).toBeGreaterThan(60_000);
    expect(firstIn).toBeLessThanOrEqual(120_000);
    const listed = await http()
      .get(`/organisations/${me.orgId}/orders`)
      .auth(me.token, { type: 'bearer' })
      .expect(200);
    expect(listed.body).toMatchObject([
      {
        id: tracked.id,
        providerName: 'CoW Protocol',
        chainName: 'Base',
        kind: 'limit',
        status: 'open',
        sell: '10 USDC',
        atLeast: '0.005 WETH',
        limitPrice: '1 WETH ≈ 2,000 USDC',
        link: `https://explorer.cow.fi/base/orders/${uid}`,
        conversationId: id,
        agent: { id: me.agentId },
      },
    ]);

    // Still open on CoW: checked again soon.
    const orders = app.get(TradeOrdersService);
    cowOrders = [{ ...openOrder(uid, 10_000_000n) }];
    expect(await orders.check(tracked.id)).toEqual(expect.any(String));

    // It fills, for a little more than asked: the agent says so, once.
    cowOrders = [
      {
        ...openOrder(uid, 10_000_000n),
        status: 'fulfilled',
        executedSellAmount: '10000000',
        executedBuyAmount: '5200000000000000',
      },
    ];
    expect(await orders.check(tracked.id)).toBeNull();
    expect(await orders.check(tracked.id)).toBeNull();
    await expect(
      prisma.tradeOrder.findUniqueOrThrow({ where: { id: tracked.id } }),
    ).resolves.toMatchObject({
      status: 'FILLED',
      soldAmount: '10000000',
      boughtAmount: '5200000000000000',
      closedAt: expect.any(Date),
    });
    const notices = await prisma.message.findMany({
      where: {
        conversationId: id,
        metadata: { path: ['tradeOrderId'], equals: tracked.id },
      },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ role: 'ASSISTANT', status: 'DONE' });
    expect(notices[0].parts).toEqual([
      {
        type: 'text',
        text: `Your limit order on Base filled: sold 10 USDC for 0.0052 WETH (1 WETH ≈ 1,923.07 USDC). That's 0.0002 WETH more than the least you asked for. It's in your wallet. [See it on CoW Protocol](https://explorer.cow.fi/base/orders/${uid})`,
      },
    ]);
  });

  it('cancels a tracked CoW order from the app, and says when one expires', async () => {
    const me = await account('cow-orders');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/cow/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['trade'] })
      .expect(200);
    cowAllowance = 100_000_000n;
    const c = chat(me.token, me.orgId, me.agentId);
    const place = async (uid: string) => {
      const id = randomUUID();
      const order = {
        chain: 'base',
        from: 'USDC',
        to: 'WETH',
        amount: '5',
        limitPrice: '0.0005',
      };
      answers = [
        { toolCalls: [{ id: 'o-1', name: 'cow_place_order', input: order }] },
        'Approve it above.',
      ];
      cow.place = async (chain: string, b: CowOrderCreation) => {
        cowPlaced.push({ ...b, chain });
        return uid;
      };
      await c.send(id, 'Sell 5 USDC for WETH at 2,000');
      const [, reply] = await c.settled(id, 2);
      answers = ['Placed.'];
      await http()
        .post(
          `${c.base}/${id}/approvals/${output(reply, 'cow_place_order')!.approvalId as string}`,
        )
        .auth(me.token, { type: 'bearer' })
        .send({ approved: true })
        .expect(201);
      await c.settled(id, 3);
      return {
        conversationId: id,
        order: await prisma.tradeOrder.findFirstOrThrow({
          where: { externalId: uid },
        }),
      };
    };
    const placeAs = cow.place;
    try {
      const one = `0x${'a1'.repeat(56)}`;
      const two = `0x${'b2'.repeat(56)}`;
      const first = await place(one);
      const second = await place(two);

      // Cancelled from the app: signed by the wallet, closed, no notice.
      cowOrders = [openOrder(one, 5_000_000n), openOrder(two, 5_000_000n)];
      const cancelled = await http()
        .post(`/organisations/${me.orgId}/orders/${first.order.id}/cancel`)
        .auth(me.token, { type: 'bearer' })
        .expect(200);
      expect(cancelled.body).toMatchObject({
        id: first.order.id,
        status: 'cancelled',
      });
      expect(cowCancelled.at(-1)).toMatchObject({ orderUids: [one] });
      await http()
        .post(`/organisations/${me.orgId}/orders/${first.order.id}/cancel`)
        .auth(me.token, { type: 'bearer' })
        .expect(409);

      // Someone else's order can't be seen or cancelled.
      const other = await account('cow-orders-other');
      await http()
        .post(`/organisations/${me.orgId}/orders/${second.order.id}/cancel`)
        .auth(other.token, { type: 'bearer' })
        .expect(403);
      await http()
        .get(`/organisations/${other.orgId}/orders`)
        .auth(other.token, { type: 'bearer' })
        .expect(200)
        .expect([]);

      // The other expires on CoW: the agent says nothing was traded.
      cowOrders = [{ ...openOrder(two, 5_000_000n), status: 'expired' }];
      const orders = app.get(TradeOrdersService);
      expect(await orders.check(first.order.id)).toBeNull();
      expect(await orders.check(second.order.id)).toBeNull();
      const mine = await prisma.message.findMany({
        where: {
          conversationId: {
            in: [first.conversationId, second.conversationId],
          },
          metadata: { path: ['tradeOrderId'], not: Prisma.AnyNull },
        },
        select: { conversationId: true, parts: true, metadata: true },
      });
      expect(mine).toEqual([
        {
          conversationId: second.conversationId,
          metadata: { tradeOrderId: second.order.id },
          parts: [
            {
              type: 'text',
              text: `Your limit order on Base to sell 5 USDC for at least 0.0025 WETH expired without filling. Nothing was traded: the USDC stayed in your wallet. [See it on CoW Protocol](https://explorer.cow.fi/base/orders/${two})`,
            },
          ],
        },
      ]);
      const listed = await http()
        .get(`/organisations/${me.orgId}/orders`)
        .auth(me.token, { type: 'bearer' })
        .expect(200);
      expect(
        (listed.body as { id: string; status: string }[]).map((o) => [
          o.id,
          o.status,
        ]),
      ).toEqual([
        [second.order.id, 'expired'],
        [first.order.id, 'cancelled'],
      ]);
    } finally {
      cow.place = placeAs;
    }
  });

  it('places a CoW market order without a new approval, lists the orders, and cancels one', async () => {
    const me = await account('cow-market');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/cow/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['trade'] })
      .expect(200);
    cowAllowance = 100_000_000n;
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const order = { chain: 'base', from: 'USDC', to: 'WETH', amount: '5' };
    answers = [
      { toolCalls: [{ id: 'o-1', name: 'cow_place_order', input: order }] },
      'Approve it above.',
    ];
    await c.send(id, 'Sell 5 USDC for WETH on CoW');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'cow_place_order')!;
    // At the price now, less 0.5%, open for 30 minutes.
    expect(card.input).toMatchObject({
      minOut: '1982040000000000',
      validFor: 1800,
      checkout: {
        maxSlippage: '0.5%',
        order: { kind: 'market', expires: 'in 30 minutes' },
      },
    });
    answers = ['Placed.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    await c.settled(id, 3);
    // The wallet already lets CoW take enough: only the order is signed.
    expect(
      privy
        .filter((p) => p.url.pathname.endsWith('/rpc'))
        .map((p) => p.body!.method),
    ).toEqual(['eth_signTypedData_v4']);
    expect(cowPlaced[0]).toMatchObject({
      sellAmount: '5000000',
      buyAmount: '1982040000000000',
    });

    // Listed, then cancelled with a signed cancellation.
    const uid = `0x${'ef'.repeat(56)}`;
    cowOrders = [openOrder(uid, 5_000_000n)];
    privy = [];
    const id2 = randomUUID();
    answers = [
      { toolCalls: [{ id: 'l-1', name: 'cow_list_orders', input: {} }] },
      {
        toolCalls: [
          {
            id: 'x-1',
            name: 'cow_cancel_order',
            input: { chain: 'base', orderId: uid },
          },
        ],
      },
      'Cancelled.',
    ];
    await c.send(id2, 'Cancel my open CoW order');
    const [, listed] = await c.settled(id2, 2);
    expect(output(listed, 'cow_list_orders')).toMatchObject({
      orders: [
        {
          orderId: uid,
          chain: 'Base',
          status: 'open',
          sell: '5 USDC',
          atLeast: '0.002 WETH',
          link: `https://explorer.cow.fi/base/orders/${uid}`,
        },
      ],
    });
    expect(output(listed, 'cow_cancel_order')).toMatchObject({
      cancelled: uid,
    });
    expect(cowCancelled).toEqual([
      {
        orderUids: [uid],
        signature: `0x${'5e'.repeat(65)}`,
        signingScheme: 'eip712',
      },
    ]);
    const signed = privy.find((p) => p.url.pathname.endsWith('/rpc'))!;
    expect(
      (signed.body!.params as { typed_data: Record<string, unknown> })
        .typed_data,
    ).toMatchObject({
      primary_type: 'OrderCancellations',
      message: { orderUids: [uid] },
    });
  });

  function openOrder(uid: string, sell: bigint): CowOrder {
    return {
      uid,
      owner: ADDRESS.toLowerCase(),
      sellToken: USDC_BASE.toLowerCase(),
      buyToken: WETH_BASE,
      sellAmount: sell.toString(),
      buyAmount: '2000000000000000',
      validTo: 1_900_000_000,
      kind: 'sell',
      status: 'open',
      creationDate: '2026-12-11T10:00:00Z',
      executedSellAmount: '0',
      executedBuyAmount: '0',
    };
  }

  it('supplies USDC to Aave on Base from the Privy wallet, once approved: approval, then supply', async () => {
    const me = await account('privy-aave');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['wallet', 'aave'] },
    });
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/aave/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['lend'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const lend = { chain: 'base', token: 'USDC', amount: '1' };
    answers = [
      {
        toolCalls: [
          { id: 'm-1', name: 'aave_list_markets', input: { chain: 'base' } },
        ],
      },
      { toolCalls: [{ id: 's-1', name: 'aave_supply', input: lend }] },
      'Approve it above.',
    ];
    await c.send(id, 'Put 1 USDC into Aave on Base');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'aave_list_markets')).toMatchObject({
      chain: 'Base',
      wallet: 'Privy',
      markets: [
        {
          symbol: 'USDC',
          supplyApy: '3.05%',
          walletHolds: '40 USDC',
          supplied: '0 USDC',
          youMayUse: true,
        },
      ],
    });
    const card = output(reply, 'aave_supply')!;
    expect(card).toMatchObject({
      status: 'pending',
      title: 'Supply 1 USDC to Aave',
      input: {
        lending: { ...lend, wallet: 'privy' },
        checkout: {
          walletApp: 'wallet',
          kind: 'supply',
          chain: { key: 'base', name: 'Base', mainnet: true },
          wallet: ADDRESS,
          suppliedAfter: '1 USDC',
          balanceAfter: '39 USDC',
        },
      },
    });
    expect(privy.some((p) => p.url.pathname.endsWith('/rpc'))).toBe(false);

    answers = ['Supplied.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'aave_supply')).toMatchObject({
      status: 'approved',
      result: {
        supplied: {
          chain: 'Base',
          amount: '1 USDC',
          link: 'https://basescan.org/tx/0xabc',
        },
      },
    });
    // Exactly 1 USDC approved to Aave's Pool on Base, confirmed, then the
    // supply to the wallet's own position.
    const rpc = privy.filter((p) => p.url.pathname.endsWith('/rpc'));
    const txs = rpc.map(
      (p) =>
        (p.body!.params as { transaction: Record<string, `0x${string}`> })
          .transaction,
    );
    expect(txs.map((tx) => [tx.to, tx.data.slice(0, 10)])).toEqual([
      [USDC_BASE, '0x095ea7b3'],
      [AAVE.base!.pool, '0x617ba037'],
    ]);
    expect(
      decodeFunctionData({ abi: erc20Abi, data: txs[0].data }).args,
    ).toEqual([AAVE.base!.pool, 1_000_000n]);
    expect(confirmed).toEqual(['0xabc', '0xabc']);
  });

  it('bridges from the Privy wallet with Relay to its own Solana address, once approved', async () => {
    const me = await account('privy-relay-bridge');
    await prisma.agent.update({
      where: { id: me.agentId },
      data: { tools: ['wallet', 'relay'] },
    });
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/relay/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['bridge'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const move = { from: 'base', to: 'solana', asset: 'USDC', amount: '10' };
    answers = [
      {
        toolCalls: [
          {
            id: 'q-1',
            name: 'relay_bridge_quote',
            input: { ...move, to: 'arbitrum' },
          },
        ],
      },
      {
        toolCalls: [{ id: 'b-1', name: 'relay_bridge_send', input: move }],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Move 10 USDC from Base to my Solana wallet');
    const [, reply] = await c.settled(id, 2);
    // To Arbitrum: the same wallet's address there.
    expect(output(reply, 'relay_bridge_quote')).toMatchObject({
      from: 'Base',
      wallet: 'Privy',
      to: 'Arbitrum',
      arrives: 'about 9.95 USDC',
      recipient: ADDRESS,
      canBridge: true,
    });
    const card = output(reply, 'relay_bridge_send')!;
    expect(card.input).toMatchObject({
      plan: {
        wallet: 'privy',
        from: 'base',
        to: 'solana',
        recipient: SOL_ADDRESS,
      },
      checkout: {
        app: 'relay',
        walletApp: 'wallet',
        wallet: ADDRESS,
        recipient: SOL_ADDRESS,
        send: { symbol: 'USDC', amount: '10' },
        fees: '$0.03',
      },
    });

    answers = ['Bridged.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    expect(output(thread[1], 'relay_bridge_send')).toMatchObject({
      status: 'approved',
      result: {
        bridged: {
          from: 'Base',
          to: 'Solana',
          status: 'arrived',
          tracking: 'https://relay.link/transaction/0xrequest',
        },
      },
    });
    const rpc = privy.filter((p) => p.url.pathname.endsWith('/rpc'));
    expect(
      rpc.map(
        (p) =>
          (p.body!.params as { transaction: Record<string, string> })
            .transaction.to,
      ),
    ).toEqual([USDC_BASE, RELAY_DEPOSITORY]);
  });

  it('sends SOL on Solana once approved, making the non-EVM wallets first for an older connection', async () => {
    const me = await account('solana');
    await connect(me.token).expect(200);
    // Connected before Solana: no Solana wallet kept yet.
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId, provider: 'privy' },
    });
    const {
      solana: _solana,
      sui: _sui,
      tron: _tron,
      ...older
    } = row.settings as Record<string, unknown>;
    await prisma.connection.update({
      where: { id: row.id },
      data: { settings: older as object },
    });
    wallets = {};
    privy = [];
    await http()
      .put(`/integrations/wallet/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['send'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'sol-bad',
            name: 'wallet_send',
            input: { network: 'solana', asset: 'SOL', amount: '1', to: FRIEND },
          },
        ],
      },
      {
        toolCalls: [
          {
            id: 'sol-1',
            name: 'wallet_send',
            input: {
              network: 'solana',
              asset: 'sol',
              amount: '0.5',
              to: SOL_FRIEND,
            },
          },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Send 0.5 SOL to my friend');
    const [, reply] = await c.settled(id, 2);
    const parts = reply.parts.filter((p) => p.type === 'tool-wallet_send');
    expect(parts[0].output).toEqual({
      error: `"${FRIEND}" isn't a Solana address.`,
    });
    const card = parts[1].output!;
    expect(card).toMatchObject({ status: 'pending', title: 'Send 0.5 SOL' });
    // Made now (Sui and Tron too), and kept.
    expect(
      privy
        .filter((c) => c.method === 'POST' && c.url.pathname === '/v1/wallets')
        .map((c) => String(c.body?.chain_type))
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(['solana', 'sui', 'tron']);
    const kept = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId, provider: 'privy' },
    });
    expect(kept.settings).toMatchObject({
      solana: { id: 'sol-wallet-1', address: SOL_ADDRESS },
      sui: { id: 'sui-wallet-1', address: SUI_ADDRESS },
      tron: { id: 'tron-wallet-1', address: TRON_ADDRESS },
    });

    answers = ['Sent.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    const sent = thread[1].parts.filter((p) => p.type === 'tool-wallet_send');
    expect(sent[1].output).toMatchObject({
      status: 'approved',
      result: {
        sent: {
          network: 'Solana',
          asset: 'SOL',
          amount: '0.5',
          to: SOL_FRIEND,
          transaction: '5olanaHash',
          link: 'https://solscan.io/tx/5olanaHash',
        },
      },
    });
    const transfer = privy.find((c) => c.url.pathname.endsWith('/transfer'))!;
    expect(transfer.body).toMatchObject({
      source: { asset: 'sol', chain: 'solana' },
      amount: '0.5',
      destination: { address: SOL_FRIEND },
    });
  });

  it('shows the deposit card: the address for the network asked about', async () => {
    const me = await account('deposit');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/wallet/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['view'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 'dep-sol',
            name: 'wallet_show_deposit',
            input: { network: 'solana', token: 'usdc' },
          },
          {
            id: 'dep-tron',
            name: 'wallet_show_deposit',
            input: { network: 'tron' },
          },
          { id: 'dep-any', name: 'wallet_show_deposit', input: {} },
        ],
      },
      'Scan the card.',
    ];
    await c.send(id, 'I want to deposit some funds in my Solana');
    const [, reply] = await c.settled(id, 2);
    const cards = reply.parts
      .filter((p) => p.type === 'tool-wallet_show_deposit')
      .map((p) => p.output);
    expect(cards[0]).toMatchObject({
      shown: expect.any(String),
      walletApp: 'wallet',
      address: SOL_ADDRESS,
      chain: { key: 'solana', name: 'Solana', family: 'solana', mainnet: true },
      token: {
        symbol: 'USDC',
        address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      },
    });
    expect(cards[1]).toMatchObject({
      address: TRON_ADDRESS,
      chain: { key: 'tron', name: 'Tron' },
    });
    // No network named: the EVM address, and the networks it's on.
    expect(cards[2]).toMatchObject({ address: ADDRESS });
    expect(
      (cards[2] as { networks: { key: string }[] }).networks.map((n) => n.key),
    ).toEqual([
      'ethereum',
      'base',
      'arbitrum',
      'optimism',
      'polygon',
      'base_sepolia',
    ]);
  });

  it('bridges USDC from Base to the Solana wallet with Privy Bridge, once approved', async () => {
    const me = await account('bridge');
    await connect(me.token).expect(200);
    // Comes with the Privy wallet: connected with it.
    await http()
      .put(`/integrations/privy_bridge/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['bridge'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const usdc = { from: 'base', to: 'solana', asset: 'usdc', amount: '25' };
    answers = [
      {
        toolCalls: [
          { id: 'q-1', name: 'privy_bridge_quote', input: usdc },
          {
            id: 'b-same',
            name: 'privy_bridge_send',
            input: { ...usdc, to: 'base' },
          },
          {
            id: 'b-eth',
            name: 'privy_bridge_send',
            input: { ...usdc, asset: 'ETH' },
          },
          {
            id: 'b-much',
            name: 'privy_bridge_send',
            input: { ...usdc, amount: '400' },
          },
          { id: 'b-1', name: 'privy_bridge_send', input: usdc },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Move 25 USDC from Base to my Solana wallet');
    const [, reply] = await c.settled(id, 2);
    const quote = reply.parts.find(
      (p) => p.type === 'tool-privy_bridge_quote',
    )!.output;
    expect(quote).toMatchObject({
      from: 'Base',
      to: 'Solana',
      send: '25 USDC',
      receive: '24.9 USDC',
      fees: '$0.10',
      recipient: SOL_ADDRESS,
    });
    const quoted = privy.find((c) => c.url.pathname.endsWith('/quote'))!;
    expect(quoted.body).toEqual({
      amount: '25',
      source: { asset: 'usdc', chain: 'base' },
      destination: { address: SOL_ADDRESS, chain: 'solana', asset: 'usdc' },
    });
    const sends = reply.parts
      .filter((p) => p.type === 'tool-privy_bridge_send')
      .map((p) => p.output!);
    expect(sends[0]).toEqual({
      error: 'That is the same chain: send it with the wallet instead.',
    });
    expect(sends[1]).toEqual({
      error: 'ETH crosses only between Ethereum, Base, Arbitrum.',
    });
    expect(sends[2]).toEqual({
      error: 'The wallet has only 40 USDC on Base.',
    });
    const card = sends[3];
    expect(card).toMatchObject({
      status: 'pending',
      action: 'privy_bridge_send',
      title: 'Bridge 25 USDC',
    });
    // The bridge card, the same for any bridge.
    expect(card.input).toMatchObject({
      checkout: {
        app: 'privy_bridge',
        walletApp: 'wallet',
        from: { key: 'base', name: 'Base', family: 'base', mainnet: true },
        to: { key: 'solana', name: 'Solana', family: 'solana' },
        wallet: ADDRESS,
        recipient: SOL_ADDRESS,
        send: { symbol: 'USDC', amount: '25' },
        receive: { symbol: 'USDC', amount: '24.9' },
        fees: '$0.10',
      },
    });
    expect(privy.some((c) => c.url.pathname.endsWith('/transfer'))).toBe(false);

    answers = ['Bridged.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    const done = thread[1].parts.filter(
      (p) => p.type === 'tool-privy_bridge_send',
    );
    expect(done[3].output).toMatchObject({
      status: 'approved',
      result: {
        bridged: {
          from: 'Base',
          to: 'Solana',
          asset: 'USDC',
          amount: '25',
          recipient: SOL_ADDRESS,
          transaction: '0xbridge',
          link: 'https://basescan.org/tx/0xbridge',
          note: 'Arrived on Solana.',
        },
      },
    });
    const transfers = privy.filter((c) =>
      c.url.pathname.endsWith('/wallet-1/transfer'),
    );
    expect(transfers).toHaveLength(1);
    expect(transfers[0].body).toEqual(quoted.body);
  });

  it('swaps on Solana with Jupiter, found as the best deal, once approved: never under the minimum approved', async () => {
    const me = await account('jupiter');
    await connect(me.token).expect(200);
    // Comes with the Privy wallet: connected with it.
    await http()
      .put(`/integrations/jupiter/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['trade'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    const sol = { from: 'SOL', to: 'USDC', amount: '0.2' };
    answers = [
      {
        toolCalls: [
          {
            id: 'best',
            name: 'find_best_swap',
            input: { chain: 'solana', ...sol },
          },
          {
            id: 'q-jup',
            name: 'jupiter_get_quote',
            input: { from: 'USDC', to: 'JUP', amount: '1' },
          },
          {
            id: 's-scam',
            name: 'jupiter_swap',
            input: { ...sol, to: SCAM_MINT },
          },
          {
            id: 's-much',
            name: 'jupiter_swap',
            input: { ...sol, amount: '400' },
          },
          { id: 's-1', name: 'jupiter_swap', input: sol },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Swap 0.2 SOL for USDC');
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'find_best_swap')).toMatchObject({
      best: 'Jupiter (Privy wallet)',
      options: [
        {
          app: 'Jupiter',
          integration: 'jupiter',
          get: 'about 25 USDC',
          minimumReceived: '24.875 USDC',
          canSwap: true,
          youHaveAccess: true,
          swapWith: 'jupiter_swap',
        },
      ],
    });
    // A symbol many tokens share: the one Jupiter verified.
    expect(output(reply, 'jupiter_get_quote')).toMatchObject({
      chain: 'Solana',
      wallet: SOL_ADDRESS,
      sell: '1 USDC',
      get: 'about 3 JUP',
      canSwap: true,
    });
    expect(jupiterOrders[1]).toMatchObject({
      inputMint: USDC_MINT,
      outputMint: JUP_MINT,
      amount: '1000000',
      taker: SOL_ADDRESS,
    });
    const swaps = reply.parts
      .filter((p) => p.type === 'tool-jupiter_swap')
      .map((p) => p.output!);
    expect(swaps[0]).toEqual({
      error: `Jupiter flags FREE (${SCAM_MINT}) as suspicious, so it isn't swapped.`,
    });
    expect(swaps[1]).toEqual({
      error: "The wallet doesn't hold enough SOL on Solana. Nothing was asked.",
    });
    const card = swaps[2];
    expect(card).toMatchObject({
      status: 'pending',
      action: 'jupiter_swap',
      title: 'Swap 0.2 SOL for USDC',
    });
    expect(card.input).toMatchObject({
      minOut: '24875000',
      checkout: {
        app: 'jupiter',
        walletApp: 'wallet',
        chain: {
          key: 'solana',
          name: 'Solana',
          family: 'solana',
          mainnet: true,
        },
        wallet: SOL_ADDRESS,
        sell: { symbol: 'SOL', amount: '0.2' },
        buy: { symbol: 'USDC', amount: '25' },
        minimumReceived: '24.875 USDC',
        rate: '1 SOL ≈ 125 USDC',
        maxSlippage: '0.5%',
        priceImpact: '0.01%',
        fee: '0.1%',
        networkFee: 'about 0.0001 SOL',
      },
    });
    expect(jupiterExecuted).toHaveLength(0);

    // The price slips a little before it's approved: Jupiter's own slippage
    // would now allow less than approved, so the swap asks for a tighter one.
    jupiterRate = 124_750_000n;
    const before = jupiterOrders.length;
    answers = ['Swapped.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    const done = thread[1].parts.filter((p) => p.type === 'tool-jupiter_swap');
    expect(done[2].output).toMatchObject({
      status: 'approved',
      result: {
        swapped: {
          chain: 'Solana',
          sold: '0.2 SOL',
          bought: '24.9512 USDC',
          atLeast: '24.875 USDC',
          transaction: '5wapSignature',
          link: 'https://solscan.io/tx/5wapSignature',
        },
      },
    });
    const fresh = jupiterOrders.slice(before);
    expect(fresh.map((o) => o.slippageBps)).toEqual([undefined, 30]);
    // The tighter order is the one signed by the wallet and sent, once.
    expect(jupiterExecuted).toEqual([
      {
        signed: `signed:dW5zaWduZWQt${before + 2}`,
        requestId: `req-${before + 2}`,
      },
    ]);
    const signs = privy.filter(
      (c) => c.url.pathname === '/v1/wallets/sol-wallet-1/rpc',
    );
    expect(signs).toHaveLength(1);
    expect(signs[0].body).toMatchObject({
      method: 'signTransaction',
      chain_type: 'solana',
    });
  });

  it('refuses a Jupiter swap whose price fell under the minimum approved, sending nothing', async () => {
    const me = await account('jupiter-moved');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/jupiter/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['trade'] })
      .expect(200);
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      {
        toolCalls: [
          {
            id: 's-1',
            name: 'jupiter_swap',
            input: { from: 'SOL', to: 'USDC', amount: '0.2' },
          },
        ],
      },
      'Approve it above.',
    ];
    await c.send(id, 'Swap 0.2 SOL for USDC');
    const [, reply] = await c.settled(id, 2);
    const card = output(reply, 'jupiter_swap')!;
    jupiterRate = 120_000_000n;
    answers = ['The price moved.'];
    await http()
      .post(`${c.base}/${id}/approvals/${card.approvalId as string}`)
      .auth(me.token, { type: 'bearer' })
      .send({ approved: true })
      .expect(201);
    const thread = await c.settled(id, 3);
    // Approved, then refused when it ran: said to the user, nothing sent.
    expect(output(thread[1], 'jupiter_swap')).toMatchObject({
      status: 'approved',
      error:
        'The price moved: it would now get about 24 USDC, under the 24.875 USDC approved. Nothing was swapped. Ask again for a new price.',
    });
    expect(jupiterExecuted).toHaveLength(0);
    expect(
      privy.some((c) => c.url.pathname === '/v1/wallets/sol-wallet-1/rpc'),
    ).toBe(false);
  });

  it("brings an older connection's policy up to date on its own, once", async () => {
    const me = await account('policy');
    await connect(me.token).expect(200);
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId, provider: 'privy' },
    });
    expect(row.settings).toMatchObject({ policyVersion: 6 });
    // Connected before Privy Bridge, CoW, Hyperliquid and Polymarket: its policy has none of their rules yet.
    const { policyVersion: _version, ...older } = row.settings as Record<
      string,
      unknown
    >;
    await prisma.connection.update({
      where: { id: row.id },
      data: { settings: older as object },
    });
    privy = [];
    const view = () =>
      http()
        .get('/integrations/wallet')
        .auth(me.token, { type: 'bearer' })
        .expect(200);
    await view();
    expect(privy.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'GET /v1/policies',
      'PATCH /v1/policies/policy-1',
      'PATCH /v1/wallets/wallet-1',
    ]);
    expect(
      privy.find((c) => c.url.pathname === '/v1/policies/policy-1')?.body,
    ).toMatchObject({
      rules: [
        {},
        { method: 'transfer' },
        // A rule per CoW network and address spelling.
        ...Array.from({ length: 8 }, () => ({
          method: 'eth_signTypedData_v4',
        })),
        // Hyperliquid's account actions.
        { method: 'eth_signTypedData_v4', name: 'Hyperliquid account actions' },
        // Polymarket: sign-in, and a rule per exchange and address spelling.
        { name: 'Polymarket sign-in' },
        ...Array.from({ length: 6 }, () => ({
          method: 'eth_signTypedData_v4',
        })),
      ],
    });
    // Its wallets are untouched, and it's noted as current.
    const kept = await prisma.connection.findFirstOrThrow({
      where: { id: row.id },
    });
    expect(kept.settings).toMatchObject({
      policyVersion: 6,
      solana: { id: 'sol-wallet-1' },
      sui: { id: 'sui-wallet-1' },
      tron: { id: 'tron-wallet-1' },
    });
    // Once: current now, nothing more to do.
    privy = [];
    await view();
    expect(privy).toEqual([]);
  });

  it('syncs: makes the wallets a connection is missing, once', async () => {
    const me = await account('sync');
    await connect(me.token).expect(200);
    // Connected before Sui and Tron.
    const row = await prisma.connection.findFirstOrThrow({
      where: { userId: me.userId, provider: 'privy' },
    });
    const {
      sui: _sui,
      tron: _tron,
      ...older
    } = row.settings as Record<string, unknown>;
    await prisma.connection.update({
      where: { id: row.id },
      data: { settings: older as object },
    });
    wallets = {};
    privy = [];
    const sync = () =>
      http()
        .post('/integrations/wallet/sync')
        .auth(me.token, { type: 'bearer' });

    const synced = await sync().expect(200);
    expect(synced.body).toMatchObject({
      made: ['Sui', 'Tron'],
      solanaAddress: SOL_ADDRESS,
      suiAddress: SUI_ADDRESS,
      tronAddress: TRON_ADDRESS,
    });
    expect(
      privy
        .filter((c) => c.method === 'POST')
        .map((c) => String(c.body?.chain_type))
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(['sui', 'tron']);

    // Nothing left to make: no wallet made, only its policy brought up
    // to date (the one there, not a new one).
    privy = [];
    expect((await sync().expect(200)).body.made).toEqual([]);
    expect(privy.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'GET /v1/policies',
      'PATCH /v1/policies/policy-1',
      'PATCH /v1/wallets/wallet-1',
    ]);

    // Keys Privy no longer takes: the user is told, nothing saved.
    await prisma.connection.update({
      where: { id: row.id },
      data: { settings: older as object },
    });
    rotated = true;
    const refused = await sync().expect(400);
    expect(refused.body.message).toContain("Privy didn't accept");
  });

  it('tells the agent when Privy stops accepting the keys', async () => {
    const me = await account('rotated');
    await connect(me.token).expect(200);
    await http()
      .put(`/integrations/wallet/grants/${me.agentId}`)
      .auth(me.token, { type: 'bearer' })
      .send({ permissions: ['view'] })
      .expect(200);
    rotated = true;
    const c = chat(me.token, me.orgId, me.agentId);
    const id = randomUUID();
    answers = [
      { toolCalls: [{ id: 'bal-1', name: 'wallet_get_balance', input: {} }] },
      'The keys need entering again.',
    ];
    await c.send(id, "What's in my wallet?");
    const [, reply] = await c.settled(id, 2);
    expect(output(reply, 'wallet_get_balance')).toEqual({
      error: expect.stringContaining('Apps → Wallet'),
    });
  });
});
