import { Injectable } from '@nestjs/common';
import { AgentFunction } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { currentReply, handedOver } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { NotConnectedError } from '../connections/connections.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { SwapSources, type SwapAsk, type SwapOffer } from './swap-sources.js';

/** How long one app's price may take before it's left out. */
const OFFER_TIMEOUT_MS = 25_000;

/**
 * find_best_swap: every swap app's price for the same swap at once, best
 * first, so the agent swaps where the user gets the most. Always there,
 * like find_integrations: apps the agent has no access to are priced too
 * (it asks for access when it swaps).
 */
@Injectable()
@Can.Anyone()
export class BestSwapTools {
  constructor(
    private readonly sources: SwapSources,
    private readonly grants: GrantsService,
  ) {}

  @AgentFunction({
    name: 'find_best_swap',
    description:
      "Prices a token swap on every app that swaps on that network (Uniswap, Relay, Textile…) from each of the user's wallets that's there (Altana, Privy) at once, without sending anything, best first: what each gets, the least, their fees, which wallet it swaps from, whether you can swap there (and why not) and whether you have access. Call it before any swap and use the best one you can: its swap function (without access, calling it asks the user). Tell the user which app and why, e.g. how much more they get than elsewhere.",
    inputSchema: objectSchema<SwapAsk>(
      {
        chain: {
          type: 'string',
          description: 'The network to swap on, e.g. "celo"',
          maxLength: 40,
        },
        from: {
          type: 'string',
          description:
            'The token to sell: its symbol (e.g. "USDT") or contract address',
          maxLength: 42,
        },
        to: {
          type: 'string',
          description: 'The token to buy: its symbol or contract address',
          maxLength: 42,
        },
        amount: {
          type: 'string',
          description:
            'How much of the token sold, as a plain number, e.g. "5"',
          maxLength: 40,
        },
      },
      ['chain', 'from', 'to', 'amount'],
    ),
  })
  async findBestSwap(ask: SwapAsk) {
    const done = handedOver();
    if (done) return done;
    const { userId, agentId } = currentReply();
    const sources = this.sources.on(ask.chain);
    if (!sources.length)
      return {
        error: `No swap app runs on "${ask.chain}". Swaps run on: ${this.sources.chains().join(', ') || 'no network yet'}.`,
      };
    const priced = await Promise.all(
      sources.map(async (source) => {
        const [offer, access] = await Promise.all([
          withTimeout(source.offer(userId, agentId, ask)).then(
            (o) => ({ ok: true as const, o }),
            (error: unknown) => ({ ok: false as const, why: reason(error) }),
          ),
          this.grants.allows(userId, agentId, source.swapTool),
        ]);
        return { source, offer, access };
      }),
    );
    const offers = priced
      .flatMap((p) => (p.offer.ok ? [{ ...p, o: p.offer.o }] : []))
      .sort(
        (a, b) => rank(b.o) - rank(a.o) || cmp(b.o.amountOut, a.o.amountOut),
      );
    const best = offers.find((p) => p.o.canSwap) ?? offers[0];
    const unavailable = priced.flatMap((p) =>
      p.offer.ok
        ? []
        : [
            {
              app: p.source.name,
              ...(p.source.wallet && { wallet: p.source.wallet }),
              why: p.offer.why,
            },
          ],
    );
    if (!best)
      return {
        options: [],
        unavailable,
        note: 'No app has a price for that swap right now.',
      };
    return {
      best: `${best.source.name} (${walletOf(best)} wallet)`,
      options: offers.map(({ source, o, access }) => ({
        app: source.name,
        wallet: walletOf({ source, o }),
        integration: source.app,
        get: o.get,
        minimumReceived: o.minimumReceived,
        ...(o.fees && { fees: o.fees }),
        ...(o.networkFee && { networkFee: o.networkFee }),
        ...(o.priceImpact && { priceImpact: o.priceImpact }),
        ...(same(o, best.o) &&
          o !== best.o && {
            comparedToBest: lessBy(o.amountOut, best.o.amountOut),
          }),
        canSwap: o.canSwap,
        ...(o.whyNot?.length && { whyNot: o.whyNot }),
        youHaveAccess: access,
        swapWith: source.swapTool,
        ...(o.swapInput && { addToSwapInput: o.swapInput }),
      })),
      ...(unavailable.length && { unavailable }),
      note: `Prices now, each app's own estimate. Swap with ${best.source.name} from the ${walletOf(best)} wallet (${best.source.swapTool}${best.o.swapInput ? `, adding ${JSON.stringify(best.o.swapInput)} to its input` : ''}) unless the user prefers another.`,
    };
  }
}

/** The wallet an offer swaps from: the offer's own (an app on both), else the app's. */
const walletOf = (p: { source: { wallet?: string }; o: SwapOffer }) =>
  p.o.wallet ?? p.source.wallet ?? "the user's";

/** Offers that can go through come first. */
const rank = (o: SwapOffer) => (o.canSwap ? 1 : 0);

const cmp = (a: bigint, b: bigint) => (a > b ? 1 : a < b ? -1 : 0);

/** Whether two offers are for the same token, so their amounts compare. */
const same = (a: SwapOffer, b: SwapOffer) =>
  a.tokenOut.address.toLowerCase() === b.tokenOut.address.toLowerCase();

/** "0.42% less than the best". */
function lessBy(amount: bigint, best: bigint): string {
  if (best === 0n || amount >= best) return 'as good as the best';
  const bps = Number(((best - amount) * 10_000n) / best);
  return `${(bps / 100).toFixed(2)}% less than the best`;
}

function reason(error: unknown): string {
  if (
    error instanceof ToolInputError ||
    error instanceof IntegrationApiError ||
    error instanceof NotConnectedError
  )
    return error.message;
  return "Couldn't get its price right now.";
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((_, reject) => {
    timer = setTimeout(
      () => reject(new IntegrationApiError(504, 'It took too long to answer.')),
      OFFER_TIMEOUT_MS,
    );
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}
