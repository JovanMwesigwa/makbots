import { describe, expect, it } from 'vitest';
import { slashToolPrefixes } from './slash-commands.js';

describe('slashToolPrefixes', () => {
  it('keeps trading and prediction shortcuts to their own app', () => {
    expect(slashToolPrefixes('/ideas SOL')).toEqual(['hyperliquid_']);
    expect(slashToolPrefixes('/odds sports 5')).toEqual(['prediction_']);
    expect(slashToolPrefixes('/compare bitcoin')).toEqual(['prediction_']);
    expect(slashToolPrefixes('/opportunities 4h')).toEqual(['hyperliquid_']);
    expect(slashToolPrefixes('/opportunities predictions sports')).toEqual([
      'prediction_',
    ]);
    expect(slashToolPrefixes('/trending perps 5')).toEqual(['hyperliquid_']);
    expect(slashToolPrefixes('/trending predictions')).toEqual(['prediction_']);
    expect(slashToolPrefixes('/trending')).toEqual([
      'hyperliquid_',
      'prediction_',
    ]);
  });

  it('leaves other shortcuts and plain messages alone', () => {
    expect(slashToolPrefixes('/balance base')).toBeNull();
    expect(slashToolPrefixes('/schedule check BTC every day')).toBeNull();
    expect(slashToolPrefixes('what are the odds on SOL?')).toBeNull();
  });
});
