/**
 * The prediction venues and the prediction_* tools their integrations
 * allow. Kept apart (no imports) so the integration definitions can read
 * them without pulling in the tools and the registry.
 */
export const PREDICTION_VENUE_KEYS = ['polymarket', 'limitless'] as const;

/**
 * The prediction_* tools each venue's integration can allow, by its
 * permission keys: read, paper, trade (real bets) and funds. A venue lists
 * the permissions it has (Limitless: no trade or funds yet).
 */
export const PREDICTION_PERMISSIONS = {
  read: ['prediction_search', 'prediction_opportunities', 'prediction_market'],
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
