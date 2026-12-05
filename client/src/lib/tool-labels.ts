/** What a tool call does, in words: "Checked token prices" (or "Checking…" while it runs). */
export const TOOL_LABELS: Record<string, [running: string, done: string]> = {
  remember: ["Asking to remember…", "Asked to remember"],
  request_access: ["Asking for access…", "Asked for access"],
  request_connect: ["Asking to connect an app…", "Asked to connect an app"],
  hand_off: ["Handing over…", "Handed over"],
  task_details: ["Looking back at a task…", "Looked back at a task"],
  schedule_create: ["Proposing a schedule…", "Proposed a schedule"],
  schedule_list: ["Checking your schedules…", "Checked your schedules"],
  schedule_pause: ["Pausing a schedule…", "Paused a schedule"],
  schedule_resume: ["Resuming a schedule…", "Resumed a schedule"],
  schedule_delete: ["Asking to delete a schedule…", "Asked to delete a schedule"],
  calendar_list_events: ["Checking your calendar…", "Checked your calendar"],
  calendar_busy_times: ["Finding free time…", "Checked when you're free"],
  calendar_create_event: ["Asking to add an event…", "Asked to add an event"],
  calendar_offer_times: ["Offering times…", "Offered times"],
  calendar_update_event: ["Asking to change an event…", "Asked to change an event"],
  calendar_delete_event: ["Asking to delete an event…", "Asked to delete an event"],
  gmail_send_email: ["Writing an email…", "Asked to send an email"],
  github_list_repos: ["Looking at your repositories…", "Looked at your repositories"],
  github_read_file: ["Reading code…", "Read code"],
  github_search_code: ["Searching code…", "Searched code"],
  github_list_commits: ["Checking commits…", "Checked commits"],
  github_list_issues: ["Looking at issues and PRs…", "Looked at issues and PRs"],
  github_read_issue: ["Reading an issue…", "Read an issue"],
  github_read_pull_request: ["Reading a pull request…", "Read a pull request"],
  github_list_runs: ["Checking builds…", "Checked builds"],
  wallet_get_balance: ["Checking the wallet…", "Checked the wallet"],
  wallet_send: ["Preparing a payment…", "Asked to send money"],
  altana_get_balance: ["Checking the wallet…", "Checked the wallet"],
  altana_send: ["Preparing a payment…", "Asked to send a payment"],
  altana_show_limits: ["Showing its limits…", "Showed its limits"],
  altana_show_deposit: ["Showing where to deposit…", "Showed where to deposit"],
  uniswap_list_tokens: ["Checking tokens…", "Checked tokens"],
  uniswap_get_quote: ["Checking the price…", "Checked the price"],
  uniswap_swap: ["Preparing a swap…", "Asked to swap tokens"],
  aave_list_markets: ["Checking lending rates…", "Checked lending rates"],
  aave_supply: ["Preparing to lend…", "Asked to supply tokens"],
  aave_withdraw: ["Preparing a withdrawal…", "Asked to withdraw tokens"],
  aave_borrow: ["Preparing a loan…", "Asked to borrow tokens"],
  aave_repay: ["Preparing a repayment…", "Asked to repay a loan"],
  textile_list_pairs: ["Checking currency pairs…", "Checked currency pairs"],
  textile_get_quote: ["Checking the FX price…", "Checked the FX price"],
  textile_swap: ["Preparing a currency swap…", "Asked to swap currencies"],
}

export function toolLabel(name: string, running: boolean): string {
  const labels = TOOL_LABELS[name]
  if (labels) return running ? labels[0] : labels[1]
  const words = name.replace(/[_-]+/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}
