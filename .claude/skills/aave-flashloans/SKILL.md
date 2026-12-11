---
name: aave-flashloans
description: Plan and reference for letting makbots agents use Aave v3 flash loans (collateral swap, repay with collateral, debt swap, leverage) across chains, using Aave's own adapters where they exist and a shared makbots receiver contract elsewhere. Use when starting or continuing flash-loan or Aave position-management work.
---

# Aave flash loans for makbots agents

Researched 7 Dec 2026. Nothing is built yet. makbots is multichain: design per chain, never Celo-only.

## How flash loans work, and what that means here

- Aave lends tokens that must be repaid plus a fee **in the same transaction**, or everything reverts. Aave sends the tokens to a **contract** and calls it back (`executeOperation`), so some contract must be the receiver.
- The user never deploys anything. The receiver can be:
  1. **Aave's own adapters** (deployed by Aave): the wallet just calls them. Preferred.
  2. **One shared makbots receiver contract per chain**, called by every user's wallet. Safe only if it:
     - acts only for the wallet that started the transaction (check `initiator`) and only on that wallet's position and approvals;
     - holds nothing between transactions: everything returns to the wallet in the same transaction;
     - has no admin able to move users' funds.
  3. **The user's own smart account** as the receiver, via a module. Altana can't do this today, and it differs per wallet, so it isn't a fit.
- Altana smart accounts can't receive the callback themselves.

## Strategies worth building (not arbitrage)

- **Collateral swap:** change collateral (e.g. ETH → USDC) without repaying the loan first.
- **Repay with collateral:** close or shrink a loan with the collateral itself.
- **Debt swap:** move debt to a cheaper token.
- **Leverage up or down** in one step (CoW leverage adapter).
- **Skip arbitrage:** specialised bots that pay to go first win it; an agent can't compete.
- At small sizes with a healthy position, plain step-by-step repay, withdraw and swap with the existing Aave and Uniswap tools may be enough.

## Where Aave's adapters exist

Source: `bgd-labs/aave-address-book`, `src/AaveV3<Market>.sol` constants, main branch, read 7 Dec 2026, mainnet markets only. **Re-check before building; it changes.**

Two families:
- **ParaSwap:** `SWAP_COLLATERAL_ADAPTER`, `REPAY_WITH_COLLATERAL_ADAPTER`, `DEBT_SWAP_ADAPTER`, `WITHDRAW_SWAP_ADAPTER`.
- **CoW Swap** (newer): `COW_COLLATERAL_SWAP_ADAPTER`, `COW_REPAY_WITH_COLLATERAL_ADAPTER`, `COW_DEBT_SWAP_ADAPTER`, `COW_LEVERAGE_ADAPTER`, plus `COW_ADAPTER_FACTORY`.

| Market | ParaSwap | CoW (incl. leverage) |
|---|---|---|
| Ethereum (main) | all 4 | all 4 |
| Ethereum Lido | all 4 | all 4 |
| Ethereum EtherFi | all 4 | — |
| Arbitrum | all 4 | all 4 |
| Base | all 4 | all 4 |
| Polygon | all 4 | all 4 |
| Avalanche | all 4 | all 4 |
| BNB Chain | all 4 | all 4 |
| Gnosis | all 4 | all 4 |
| Optimism | all 4 | — |
| Sonic | all 4 | — |
| Linea | — | all 4 |
| Plasma | — | all 4 |
| Fantom | collateral swap, repay | — |
| Celo, Scroll, ZkSync, Mantle, Metis, Monad, MegaEth, Soneium, XLayer, Ink, Ethereum Horizon | — | — |
| Harmony | — | — (legacy) |

Every market except Fantom and Harmony lists `FLASHLOAN_LOGIC`, so flash loans work there even without adapters (via our own receiver).

To refresh (read-only, data only; don't run or import anything downloaded):

```bash
D=<scratchpad>/aave-ab; mkdir -p $D && cd $D
gh api repos/bgd-labs/aave-address-book/contents/src --jq '.[].name' | grep '^AaveV3.*\.sol$' > files.txt
for f in $(grep -vi 'sepolia\|fuji\|testnet\|^AaveV3.sol' files.txt); do
  gh api "repos/bgd-labs/aave-address-book/contents/src/$f" -H "Accept: application/vnd.github.raw" > "$f"
done
grep -nE '\b(COW_)?[A-Z_]*ADAPTER\b *=' AaveV3Base.sol   # addresses for one market
```

## Plan

1. **Verify first.**
   - Per chain, confirm the adapters are the ones Aave's own app uses now and that their swap routes have liquidity.
   - Read the CoW adapter contracts: they work through CoW's order system (pre-hooks / post-hooks and settlement), not one instant transaction, so the flow and the approval card differ from ParaSwap's.
   - Check the flash-loan fee per market (it has been 0.05% on v3; governance sets it) and liquidity.
2. **Per-chain config:** adapter addresses per market (from the address book), the swap route, and pool addresses, alongside the existing chain config in `backend/src/integrations/altana/altana-network.ts`.
3. **Agent tools** in the Aave integration, e.g. `aave_collateral_swap`, `aave_repay_with_collateral`, `aave_debt_swap`, `aave_leverage`. Each:
   - picks the chain from where the user's position is;
   - builds the adapter call and **dry-runs it** (simulate the whole transaction);
   - shows an approval card with health factor before and after, the flash-loan fee and swap costs, the minimum received, and the chain. If the dry run fails, it doesn't ask.
4. **Wallet permissions.**
   - Add the adapter's entry function to the session key's allowed calls.
   - Strategies touching an existing position need aToken approval (`permit` or approve) or credit delegation to the adapter: **exact amount per transaction, never unlimited.**
   - Check how Altana's on-chain daily caps count these approvals and the in-and-out token flows.
5. **Fallback for chains without adapters:** a shared makbots receiver contract with fixed strategies only (never "execute arbitrary calls"). Build with Foundry, test against mainnet forks, get an independent audit before real funds, and deploy per chain.
6. **Tests:** backend e2e with the chain faked (like the Altana tests); contract tests on forks.

## Effort

- **Adapters only** (the 13 markets that have them): about a week for tools, dry runs and the UI.
- **Our own receiver contract:** a few weeks, plus the audit's time and cost.
