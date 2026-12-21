/**
 * A trading session's risk level, 0 (careful) to 100 (aggressive), as the
 * start form uses it: the limits it fills in, and what the backend then
 * enforces at that level. riskGuards mirrors the backend's
 * (trading-sessions/session-book.ts): keep the two the same.
 */

/** The five limits a level fills in. Per trade times stop stays under the level's loss cap. */
export function riskPreset(level: number) {
  return {
    maxLeverage: 1 + Math.round(level / 25),
    maxTradePercent: Math.floor(20 + level * 0.3),
    stopLossPercent: Math.floor(10 + level * 0.2),
    maxOpenPositions: 1 + Math.round(level / 33),
    maxDrawdownPercent: Math.round(10 + level * 0.3),
  }
}

const round = (n: number) => Math.round(n * 100) / 100

/** What the backend lets through at a level (see session-book.ts). */
export function riskGuards(level: number) {
  return {
    maxLossPercent: round(2 + level * 0.13),
    maxAtrPercent: level >= 80 ? null : round(1 + level * 0.025),
    withTrendOnly: level < 40,
  }
}

/** The level's name. */
export function riskName(level: number) {
  return level < 25 ? "Very careful" : level < 50 ? "Careful" : level < 75 ? "Balanced" : "Aggressive"
}
