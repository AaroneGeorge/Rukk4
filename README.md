# Rukka

> **Rukka is a cheque for AI agents, payable to an ENS name and never to an address. The money moves only if the casher is an account that name lists with signed consent, and it goes to the name's address record on that day. A Sepolia contract reads ENS and enforces this itself.**

<!-- links:start -->
<!-- links:end -->

## For judges: 5 minutes

1. **(30 s)** Open `/attacks` on the site and press **Re-run in my browser**: every refusal is simulated against Sepolia now.
2. **(60 s)** Open `/write`, type any Sepolia ENS name and read what the contract will read (resolver, address, accounts that may cash and their consent, the coin it will pick). Press **Ask the desk** (no wallet) or write your own cheque.
3. **(60 s)** Open the cheque. On Etherscan the `write` call holds a name and no address. Press **Cash** from your wallet: refused, with the reason.
4. **(90 s)** Re-check every claim below from public chain data, with Node 20 and no keys:

<!-- clone:start -->
<!-- clone:end -->

5. **(30 s)** Etherscan → Read Contract → `inspect(<DNS-encoded name>)`: the same read the contract does when it pays.

## What it is

1. An agent (or anyone) writes a cheque to a name with an amount, a date and a memo hash. Test dollars are locked. The cheque has no address field.
2. At cash time the contract asks ENS three things: who may cash (ENSIP-28 consent, verified on-chain), where the money goes (the address record today), and which coin (ENSIP-31, index passed by the caller, validated on-chain).
3. The drawer can stop it before its date. An uncashed cheque follows the name. After its stale date the drawer takes the money back.
4. Our agents are subnames. Each one's policy sits on its name; the contract reads it, checks the hash the cheque carries and enforces the caps. The agent's key cannot edit the policy record: ENS refuses it.
5. Scouts find other teams' agents through their ENS records, call them for a real answer and pay by cheque. Every claim has a proof; `make verify` re-checks them with no keys.

```
 drawer ──write(name, token, amount, dates, memo)──▶  Rukka (Sepolia)        no address anywhere
                                                         │
 casher ──cash(id, prefIndex)──────────────────────────▶ │ reads ENS through the Universal Resolver:
                                                         │   accounts[11155111] + consent proof   (ENSIP-28)  who may cash
                                                         │   addr record                                       where it goes today
                                                         │   payment-preference                   (ENSIP-31)  which coin
                                                         ▼
                                    token transfer to the name's address record, never to msg.sender
```

## Why a cheque when x402 is instant

- It can be **stopped until its date**.
- It is **escrow for work you cannot verify instantly**.
- It **follows the name**: the payee moves its address or coin on its own name, and the same uncashed cheque pays the new place.

## Claims and proofs

Every row is re-checked by `make verify` from public chain data. The table is generated from [`proofs/claims.json`](proofs/claims.json) and [`proofs/attacks.json`](proofs/attacks.json); a claim without a proof is not in it.

<!-- claims:start -->
<!-- claims:end -->

## ENS prize checklist

The prize text, phrase by phrase, and where each part lives.

<!-- checklist:start -->
<!-- checklist:end -->

## Honest limits

- The contract cannot know whether work was done, or who sent an email. It enforces names, consent, caps, dates and the stop. Nothing else.
- Sepolia only, test tokens. No mainnet.
- A name behind an off-chain (CCIP-read) resolver cannot be read by a contract; such a cheque is refused at write.
- Coins: ERC-20 on Sepolia only. Entries for other chains (most are Hedera testnet) are skipped and the payee is paid in the cheque's token. "Same asset" between the two test USDC tokens is our decision, at a fixed 1:1 from a small till; on mainnet that needs a real swap or price.
- The till is a fixed 1:1 swap between the two tender tokens, so anyone with free MockUSDC can draw Circle test USDC out of it. We stock it with only a small amount.
- The contract does not normalise names; the site does (ENSIP-15).
- Consent proves the account agreed to be listed, not that name and account have one owner (ENSIP-28 says the same).
- Mail checks prove a domain, not an agent. The mail door can at most write a capped, stoppable cheque to a name.
- The desk is a demo tap. `dukaan.eth` is our own fixture and is labelled so. Outside-cash numbers are exact, not rounded up.
- Scout sample sizes are small; the "which scout does better" numbers are shown with their counts.

## Architecture

One contract, `contracts/src/Rukka.sol`: no owner, no admin, no upgrade. It reads ENS through the Universal Resolver proxy inside `try/catch` with a gas cap and a size cap, so a name behind an off-chain resolver, or a hostile resolver, is refused rather than trusted. The cheque stores the DNS-encoded name; the node is derived from it.

| Part | Where | What |
|---|---|---|
| Contract | `contracts/` | `Rukka.sol` and its libraries for DNS names, ENS reads, ENSIP-28 consent and ENSIP-31 preferences; unit, attack and fork tests |
| ENS | `ens/` | the root name, agent subnames, resolvers, records, consent proofs, EAC grants; `manifest.json` lists them all |
| SDK | `sdk/` | DNS encoding, ERC-7930 codec, consent signer and verifier, signed notices, typed client, error decoder |
| Agents | `agents/` | the cashier (A2A server, desk, mail door) and the scouts |
| Site | `site/` | static; reads Sepolia directly, finds the contract through ENS |
| Proofs | `attacks/`, `verify/`, `proofs/` | permanent exhibit cheques, the live attack runner, `make verify` |

The scouts use a small language model to answer one question about another agent's reply ("is this a real answer, yes or no"), and the cashier's mail door uses one to turn an email into a structured request. Plain code decides every payment after that, within the caps the contract enforces.

More: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/ATTACKS.md](docs/ATTACKS.md), [docs/JUDGES.md](docs/JUDGES.md), [docs/LIMITS.md](docs/LIMITS.md).

## Run it yourself

| Command | Keys | Does |
|---|---|---|
| `make verify` | none | re-checks every claim and every attack from public chain data (Node ≥ 20) |
| `make test` | none | `forge test` (unit and attack tests, mock ENS, offline) and `bun test` (sdk, agents) |
| `make test-fork` | none | fork tests against real Sepolia ENS and real third-party names |
| `make attack` | none | the forge attack tests, then a live re-simulation of each refusal |
| `make attack-live` | ours | sends every live attack as a real transaction and rewrites `proofs/attacks.json` |
| `make demo-seed` | ours | floats, till, exhibit cheques, the "follows the name" scene |
| `make deploy`, `make ens`, `make site`, `make agents` | ours | deploy and verify the contract; ENS setup; build and publish the site; deploy the agents |

Keys come from the environment (`OWNER_KEY`, `PAYEE_AGENT_KEY`, …). `SEPOLIA_RPC_URL` overrides the public RPC.

## Write or cash from your own agent

```js
import { createWalletClient, http, toHex } from 'viem';
import { packetToBytes } from 'viem/ens';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
const wallet = createWalletClient({ account: privateKeyToAccount(process.env.AGENT_KEY), chain: sepolia, transport: http() });
await wallet.writeContract({ address: RUKKA, abi, functionName: 'cash', args: [chequeId, prefIndex] });
```

`prefIndex` is the fourth value of `quoteCash(id, yourAccount)`. To write a cheque, approve the token, then call `write(toHex(packetToBytes('name.eth')), token, amount, payableFrom, staleAfter, memoHash)`. With Foundry:

```sh
cast call $RUKKA "quoteCash(uint256,address)(bytes4,address,address,uint256)" <id> <your account> --rpc-url $RPC
cast send $RUKKA "cash(uint256,uint256)" <id> <prefIndex> --rpc-url $RPC --private-key $AGENT_KEY
```

The casher must be an account the payee name lists with a consent proof. The money goes to the name's address record, whoever sends the transaction.

## Built with

OpenZeppelin Contracts v5 (MIT), Foundry (MIT/Apache-2.0), viem (MIT), wagmi (MIT), React (MIT), Vite (MIT), Bun (MIT), ENS contracts-v2 interfaces (MIT), and the ENSIP-25, 26, 28 and 31 specifications.

## Licence

[MIT](LICENSE)
