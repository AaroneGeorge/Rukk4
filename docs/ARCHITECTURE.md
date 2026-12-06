# Architecture

## The contract

`contracts/src/Rukka.sol` is one deployed contract with no owner, no admin and no upgrade path. Its constructor takes the Universal Resolver address and the tender tokens (ENS MockUSDC and Circle test USDC, both 6 decimals). The deployment is in [`contracts/deployments/11155111.json`](../contracts/deployments/11155111.json).

A cheque stores the payee as a DNS-encoded ENS name. It has no address field. The node is derived from the name when needed.

| Function | Who | What |
|---|---|---|
| `write(payee, token, amount, payableFrom, staleAfter, memoHash)` | anyone | personal cheque; the tokens are pulled from the caller |
| `writeAs(drawer, funder, policyHash, payee, amount, payableFrom, staleAfter, memoHash)` | an ENSIP-28 account of the drawer name | agent cheque on the float `funder` put behind the drawer name, within the policy on that name |
| `cash(id, prefIndex)` | an ENSIP-28 account of the payee name | pays the payee name's address record |
| `stop(id)` | writer or funder | before the cheque's date only |
| `reclaim(id)` | writer or funder | after the stale date only |
| `fund`, `defund` | anyone | float behind a drawer name, per funder |
| `stockTill` | anyone | tender tokens for ENSIP-31 payouts in the other test USDC; no way out |
| `inspect`, `consentOf`, `policyOf`, `quoteCash`, `getCheque` | views | exactly what the contract reads and decides, for the site, the agents and `make verify` |

### Reading ENS

Every read goes through the Universal Resolver proxy `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` as `resolve(dnsName, call)`, inside `try/catch`, with a gas cap of 500,000 per read and a result cap of 8 KB, decoded by hand with length checks. A name behind an off-chain resolver reverts with `OffchainLookup`, which lands in the `catch`: the name is "not readable on-chain" and a cheque to it is refused at write.

At cash time the contract reads:

1. `addr(node, 0x80AA36A7)` (the ENSIP-11 coin type for Sepolia), else `addr(node)`: where the money goes today.
2. `data(node, "accounts[11155111]")` and `data(node, "accounts[11155111][0x<casher>]")`: whether the casher is listed, and its signed consent. The consent check is ENSIP-28 steps 1 to 4: listed (first 64 entries), proof present, `expiresAt` in the future and at most two years ahead, signature over `(node, 11155111, account, expiresAt)` under the domain `{name: "ENS Name Owned Accounts", version: "1", chainId}`; ERC-1271 for accounts with code, else `ecrecover`.
3. `data(node, "payment-preference")`: ENSIP-31, a list of ERC-7930 entries. The whole record is parsed; a malformed record is ignored. An entry is payable if it is an ERC-20 on Sepolia that is the cheque's token, or another tender token the till holds enough of. The caller passes the index; it must be the earliest payable entry, or `NO_PREFERENCE` when none is payable.

Order of checks in `cash`: status, dates, the name is readable, the casher's consent, an address record exists, the coin; then the effects; then the transfer to the address record, never to `msg.sender`.

### Agent cheques

An agent's policy is a data record `rukka.policy` on its own name: `abi.encode(token, maxPerCheque, maxPerDay, minStopWindow)`. `writeAs` checks the caller's consent on the drawer name, reads the policy, compares its hash with the one the cheque carries (`PolicyMismatch`), then enforces the per-cheque cap, the day's total, the stop window and the float.

The agent's key cannot change that record: on its resolver it holds a grant for `rukka.status` only, so a `setData("rukka.policy")` from its key reverts `EACUnauthorizedAccountRoles` in ENS itself.

## ENS layout

The root name and every agent are listed in [`ens/manifest.json`](../ens/manifest.json): the root `rukka.eth`, `cashier.rukka.eth` and the scouts, each with its own PermissionedResolver (EAC grants are per resolver), and the fixture payee `dukaan.eth`. Each agent name carries `agent-context`, `agent-endpoint[a2a]`, an ENSIP-25 `agent-registration[...]` link to its ERC-8004 entry, `accounts[11155111]` with a consent proof, `payment-preference` and `rukka.policy`. The root name carries `rukka.chequebook`, the contract address: the site finds the contract through it, and `make verify` checks it against the deployment.

## Agents

`agents/` runs the cashier and the scouts in one process. The cashier serves A2A (`/a2a/cashier`), the public desk and the mail door. Scouts find other teams' agents from their ENS records, keep only names that the contract's own `inspect` and `consentOf` say can cash, call each agent once, and pay for a real answer with `writeAs`. Every payment path takes a name; none takes an address.

## Site

`site/` is static. It resolves `rukka.chequebook` on the root name, then reads the contract and ENS over public RPCs. "What the contract will read" is the contract's own `inspect`, `consentOf` and `quoteCash` by `eth_call`.

## Proofs

- `attacks/exhibits.ts` writes permanent exhibit cheques once per contract address: open and long-dated, payable in 2099, stopped, cashed, past its stale date, one to a consent fixture name, and one to a preference fixture name whose ENSIP-31 record lists the same token at index 0 and 1. They are never touched again, so every refusal can be re-simulated at the latest block.
- `attacks/run-live.ts` sends each live attack as a real transaction with a fixed gas limit, so it is mined and reverts, and writes `proofs/attacks.json` with the transaction and the exact call to re-simulate.
- `attacks/claims.ts` writes `proofs/claims.json`; `attacks/readme.ts` renders the README tables from both files.
- `verify/verify.mjs` (Node 20, viem only, no keys) re-checks every claim and every on-chain attack from public chain data, and that every other attack has its named test. The same checks are exported by `verify/core.mjs` for the browser.
