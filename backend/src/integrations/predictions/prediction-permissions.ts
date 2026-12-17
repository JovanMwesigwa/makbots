/**
 * The prediction venues and the prediction_* tools their integrations
 * allow. Kept apart (no imports) so the integration definitions can read
 * them without pulling in the tools and the registry.
 */
/**
 * Limitless, on or off. Off for now (its live bets aren't finished): it's
 * not an app, a venue, a tool's choice or a rule in the wallet's policy.
 * Its code stays (../limitless); turning it on brings it all back.
 */
export const LIMITLESS_ON = false;

export const PREDICTION_VENUE_KEYS: readonly string[] = LIMITLESS_ON
  ? ['polymarket', 'limitless']
  : ['polymarket'];

/** The venues by name, for the agent: "Polymarket, Limitless". */
export const PREDICTION_VENUE_NAMES = LIMITLESS_ON
  ? 'Polymarket, Limitless'
  : 'Polymarket';

/**
 * The prediction_* tools each venue's integration can allow, by its
 * permission keys: read, paper, trade (real bets) and funds. A venue lists
 * the permissions it has (Limitless: no funds).
 */
export const PREDICTION_PERMISSIONS = {
  read: [
    'prediction_search',
    'prediction_opportunities',
    'prediction_market',
    'prediction_compare',
    'prediction_best_price',
  ],
  paper: [
    'prediction_paper_buy',
    'prediction_paper_sell',
    'prediction_positions',
  ],
  trade: [
    'prediction_account',
    'prediction_bet',
    'prediction_sell',
    'prediction_set_rules',
  ],
  funds: ['prediction_deposit'],
} as const;
