/**
 * Shortcuts the user picks from the chat's "/" menu (the client's
 * lib/slash-commands.tsx lists the same ones): a message starting with one
 * is sent as typed ("/deposit base"), and the agent's instructions say
 * what each means, so it does it straight away with its tools. Shortcuts
 * that only open something in the app (/orders, /playbooks) never reach
 * the agent.
 */
export const SLASH_COMMANDS: { usage: string; does: string }[] = [
  {
    usage: '/deposit [network] [token]',
    does: "show the deposit card (the show_deposit tool of the user's wallet on that network) for that network and token. No network given: ask which, in one line.",
  },
  {
    usage: '/balance [network]',
    does: "show the wallet's balances (its get_balance tool), on that network, or on each one it has if none is given.",
  },
  {
    usage: '/send <amount> <token> to <address> [network]',
    does: 'send it with the wallet on that network, which asks the user to approve it.',
  },
  {
    usage: '/swap <amount> <token> to <token> [network]',
    does: 'find the best deal (find_best_swap), then ask to swap at it.',
  },
  {
    usage: '/limit <amount> <token> to <token> at <price> [network]',
    does: 'place a CoW Protocol limit order (cow_place_order with limitPrice). The price may be given either way round ("at 2500" to buy WETH with USDC means 2,500 USDC a WETH): turn it into limitPrice, the least to get for 1 of the token sold, in the token bought.',
  },
  {
    usage: '/schedule <what> <when>',
    does: 'put that job on a schedule, at that time.',
  },
];

/** What the agent's instructions say about shortcuts. */
export function slashCommandsSection(): string {
  return [
    'A message that starts with "/" is a shortcut the user picked from a menu. Do it straight away with your tools, without asking first or explaining what you\'re about to do; ask only for something it needs that\'s missing (an address to send to, say). If you lack the tool it needs, say which app to connect or ask for access, as usual.',
    ...SLASH_COMMANDS.map((c) => `- ${c.usage}: ${c.does}`),
  ].join('\n');
}
