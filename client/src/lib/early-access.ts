/**
 * Early access (pilot testing). While it's on, a small "Early access"
 * note shows at the top of the app, and live trading can't be picked in
 * the forms (a trading session's money, a playbook's mode). Only the
 * choices are off: everything behind them still works. Set both false
 * when it opens up.
 */
export const EARLY_ACCESS = true

/** Live trading is shown but can't be picked. */
export const LIVE_TRADING_OFF = EARLY_ACCESS

/** Said on hover over a live option that can't be picked. */
export const LIVE_TRADING_WHY = "Live trading isn't open yet in early access"
