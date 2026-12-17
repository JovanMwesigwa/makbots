import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { PredictionLive } from './prediction-live.js';
import { PredictionSettler, SETTLE_ON_READ_MS } from './prediction-settle.js';
import type { PredictionVenues } from './prediction-venues.js';
import type { Predictions } from './predictions.service.js';

function setup({
  due = 1,
  paperNext = null as number | null,
  liveLeft = 0,
} = {}) {
  const count = vi.fn().mockResolvedValue(due);
  const paper = vi.fn().mockResolvedValue(paperNext);
  const live = vi.fn().mockResolvedValue(liveLeft);
  const settler = new PredictionSettler(
    { predictionPosition: { count } } as unknown as PrismaService,
    { keys: () => ['polymarket', 'limitless'] } as unknown as PredictionVenues,
    { settle: paper } as unknown as Predictions,
    { settle: live } as unknown as PredictionLive,
  );
  return { settler, count, paper, live };
}

describe('PredictionSettler', () => {
  it('settles paper and live, and says to check again while live ones are left', async () => {
    const { settler, paper, live } = setup({ liveLeft: 1 });
    expect(await settler.settle('u1')).toEqual(expect.any(Number));
    expect(paper).toHaveBeenCalledWith('u1');
    expect(live).toHaveBeenCalledWith('u1');
  });

  it('returns null with nothing left open', async () => {
    const { settler } = setup();
    expect(await settler.settle('u1')).toBeNull();
  });

  it('runs one settle per user at a time (no market redeemed twice)', async () => {
    const { settler, paper } = setup();
    await Promise.all([settler.settle('u1'), settler.settle('u1')]);
    expect(paper).toHaveBeenCalledTimes(1);
    await settler.settle('u1');
    expect(paper).toHaveBeenCalledTimes(2);
  });

  it('settles on read when a bet is past its end date, at most once a minute', async () => {
    const { settler, paper } = setup();
    await settler.beforeRead('u1', 1_000_000);
    await settler.beforeRead('u1', 1_000_000 + SETTLE_ON_READ_MS - 1);
    expect(paper).toHaveBeenCalledTimes(1);
    await settler.beforeRead('u1', 1_000_000 + SETTLE_ON_READ_MS);
    expect(paper).toHaveBeenCalledTimes(2);
  });

  it("doesn't settle on read when no bet's market can be decided yet", async () => {
    const { settler, paper } = setup({ due: 0 });
    await settler.beforeRead('u1');
    expect(paper).not.toHaveBeenCalled();
  });

  it("doesn't fail the read when settling fails", async () => {
    const { settler, paper } = setup();
    paper.mockRejectedValueOnce(new Error('Gamma is down'));
    await expect(settler.beforeRead('u1')).resolves.toBeUndefined();
  });
});
