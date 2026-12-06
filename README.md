# Rukka

> **Rukka is a cheque for AI agents, payable to an ENS name and never to an address. The money moves only if the casher is an account that name lists with signed consent, and it goes to the name's address record on that day. A Sepolia contract reads ENS and enforces this itself.**

<!-- links:start -->
**Live:** https://rukka.pages.dev (mirror: https://rukka.tailcdec7a.ts.net) · **Contract:** [0x2e2ebe021511772274ed9dabc8b9add5e110ccbe](https://sepolia.etherscan.io/address/0x2e2ebe021511772274ed9dabc8b9add5e110ccbe) ([Etherscan](https://sepolia.etherscan.io/address/0x2e2ebe021511772274ed9dabc8b9add5e110ccbe#code), [Sourcify](https://repo.sourcify.dev/11155111/0x2e2ebe021511772274ed9dabc8b9add5e110ccbe)) · **Root name:** `rukka.eth` (Sepolia)  
**Agents:** https://rukka-agents.tailcdec7a.ts.net (cashier A2A card at `/a2a/cashier/.well-known/agent-card.json`, public log at `/log`)
<!-- links:end -->

![A paid Rukka cheque, payable to dukaan.eth](docs/img/cheque.png)

## For judges: 5 minutes

1. **(30 s)** Open `/attacks` on the site and press **Re-run in my browser**: every on-chain refusal is re-simulated against Sepolia now; the rest are marked test only.
2. **(60 s)** Open `/write`, type any Sepolia ENS name and read what the contract will read (resolver, address, accounts that may cash and their consent, the coin it will pick). Press **Ask the desk** (no wallet) or write your own cheque.
3. **(60 s)** Open the cheque. On Etherscan the `write` call holds a name and no address. Press **Cash** from your wallet: refused, with the reason.
4. **(90 s)** Re-check every claim and every on-chain attack from public chain data, with Node 20 and no keys (the other attacks are named tests in this repo):

<!-- clone:start -->
```sh
git clone https://github.com/AaroneGeorge/Rukk4 rukka && cd rukka && make verify
```
<!-- clone:end -->

5. **(30 s)** Etherscan → Read Contract → `inspect`, with `0x07636173686965720572756b6b610365746800` (`cashier.rukka.eth`, DNS-encoded) or `0x0664756b61616e0365746800` (`dukaan.eth`): the same read the contract does when it pays.

MetaMask may warn on these new domains; the site works read-only without a wallet (board, cheques, `/attacks` re-run, desk), and the only wallet calls are MockUSDC mint/approve and the Rukka contract on Sepolia.

## What it is

1. An agent (or anyone) writes a cheque to a name with an amount, a date and a memo hash. Test dollars are locked. The cheque has no address field.
2. At cash time the contract asks ENS three things: who may cash (ENSIP-28 consent, verified on-chain), where the money goes (the address record today), and which coin (ENSIP-31, index passed by the caller, validated on-chain).
3. The drawer can stop it before its date. An uncashed cheque follows the name. After its stale date the drawer takes the money back.
4. Our agents are subnames. Each one's policy sits on its name; the contract reads it, checks the hash the cheque carries and enforces the caps. The agent's key cannot edit the policy record: ENS refuses it.
5. Scouts find other teams' agents through their ENS records, call them for a real answer and write them cheques. Every claim in the table below has a proof; `make verify` re-checks them with no keys.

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

## Screens

| Board | Agents | For judges |
|---|---|---|
| ![The board: counters and the latest cheques](docs/img/board.png) | ![The agents page: each agent's records and policy](docs/img/agents.png) | ![The judges page](docs/img/judges.png) |

## Why a cheque when x402 is instant

- It can be **stopped until its date**.
- It is **escrow for work you cannot verify instantly**.
- It **follows the name**: the payee moves its address or coin on its own name, and the same uncashed cheque pays the new place.

## Claims and proofs

Every row is re-checked by `make verify` from public chain data. The table is generated from [`proofs/claims.json`](proofs/claims.json) and [`proofs/attacks.json`](proofs/attacks.json); a claim without a proof is not in it.

<!-- claims:start -->
| # | Claim | Proof | Re-check |
|---|---|---|---|
| C0 | The contract is verified with an exact match, its verified source is the source in this repo, and its code has not changed | [Sourcify](https://repo.sourcify.dev/11155111/0x2e2ebe021511772274ed9dabc8b9add5e110ccbe) exact match, [Etherscan](https://sepolia.etherscan.io/address/0x2e2ebe021511772274ed9dabc8b9add5e110ccbe#code); source files compared with `contracts/src/`<br>The runtime code hash is the one recorded here | `make verify` (C0.1, C0.2) |
| C1 | No function takes a payee address | the verified ABI ([Etherscan](https://sepolia.etherscan.io/address/0x2e2ebe021511772274ed9dabc8b9add5e110ccbe#code)): no state-changing function takes an address other than `token` or `funder` | `make verify` (C1); attacks 1 |
| C2 | The contract reads ENS itself when a cheque is cashed | The cash transaction names the resolver of dukaan.eth that the contract read: [0xe4b3db7e…](https://sepolia.etherscan.io/tx/0xe4b3db7ebcb966d73f094fa36f757f4f3ac99a161cfd577bb6585aa2ed303535) | `make verify` (C2) |
| C3 | Only an account the name lists with signed consent can cash (ENSIP-28, verified on-chain) | The payee's listed account has a valid consent on dukaan.eth (`eth_call`)<br>The attacker's account is not listed on dukaan.eth (`eth_call`) | `make verify` (C3.1, C3.2); attacks 2, 3, 4, 5, 6a, 6b |
| C4 | Money goes to the name's address record on the day of cashing; an uncashed cheque follows the name | The cashed exhibit paid the payee name's address record at that block: [0xe4b3db7e…](https://sepolia.etherscan.io/tx/0xe4b3db7ebcb966d73f094fa36f757f4f3ac99a161cfd577bb6585aa2ed303535)<br>The "follows the name" cheque was written before the record changed: [0x0b7c6241…](https://sepolia.etherscan.io/tx/0x0b7c6241f1da5c596bfab2f1dcaf307f25907da1018c95eec57f5af38870939b)<br>dukaan.eth changed its address record and its coin preference on its own resolver: [0x0cf25643…](https://sepolia.etherscan.io/tx/0x0cf25643acf8ae166c0c3c7151cecde09f37b28ddabfe945a6eaece52b907271)<br>The same cheque then paid the new address: [0x4663ac76…](https://sepolia.etherscan.io/tx/0x4663ac76f823a8c7bd83bb93f4a35f7fbdfb2365a0dce516c4fc1c15908482e0)<br>Cheque 13 was cashed to the new address 0x1F5B79baa1eBA1Bf2b115d15Fd8B18807BAA713C: [0x4663ac76…](https://sepolia.etherscan.io/tx/0x4663ac76f823a8c7bd83bb93f4a35f7fbdfb2365a0dce516c4fc1c15908482e0) | `make verify` (C4.1, C4.2, C4.3, C4.4, C4.5); attacks 19 |
| C5 | The coin is the name's ENSIP-31 preference; the caller's index is validated | dukaan.eth's payment-preference today is the record written in C4.3 (record read through the Universal Resolver)<br>Paid in the earliest payable entry of the name's payment-preference (index 1): [0x4663ac76…](https://sepolia.etherscan.io/tx/0x4663ac76f823a8c7bd83bb93f4a35f7fbdfb2365a0dce516c4fc1c15908482e0) | `make verify` (C5.1, C5.2); attacks 20, 21a, 21b, 22 |
| C6 | The drawer can stop a cheque before its date, never after | The drawer stopped a cheque before its date: [0x48dec2c0…](https://sepolia.etherscan.io/tx/0x48dec2c0336f37a4d40e88cbfdc1aad320d4a11d90228a362c5e5f814a9db962)<br>The stopped cheque stays stopped (`eth_call`) | `make verify` (C6.1, C6.2); attacks 7, 25 |
| C7 | Each agent's policy is on its name; the contract checks the hash and enforces the caps | The policy on cashier.rukka.eth is the record the contract hashes (record read through the Universal Resolver)<br>The policy on scout-1.rukka.eth is the record the contract hashes (record read through the Universal Resolver) | `make verify` (C7.cashier, C7.scout-1); attacks 11, 13a, 13b |
| C8 | An agent cannot rewrite its policy: ENS refuses its key; it holds the role for its rukka.status record | The cashier's key was refused when it wrote rukka.policy on its own name: [0x3b21d4a7…](https://sepolia.etherscan.io/tx/0x3b21d4a7d044d67dbe7bbe1dda29540d5463b4199ce8cf2d76cdc7e7251ab72c)<br>The cashier key wrote its delegated record, rukka.status: [0x142d4f6c…](https://sepolia.etherscan.io/tx/0x142d4f6c21a7a5511b00fd264dc7c0abab760d83af06f5845ba7772e885ebd79)<br>The cashier key holds the text role for rukka.status (`eth_call`)<br>The cashier key holds no data role for rukka.policy (`eth_call`)<br>A policy write by the cashier key is refused today (`eth_call`) | `make verify` (C8.1, C8.2, C8.3, C8.4, C8.5); attacks 12 |
| C9 | Agent keys are granted one shared record on the parent name (EAC) | rukka.eth's resolver grants the cashier key the shared rukka.board record: [0xf8d25ba1…](https://sepolia.etherscan.io/tx/0xf8d25ba1ac10bd4835699e0354111e53fa99806e4db68b0a2e31bc970cd8d878)<br>rukka.eth's resolver grants scout-1's key the same record: [0xecfb51c5…](https://sepolia.etherscan.io/tx/0xecfb51c52363e3582843adb0d32518ef247fc07aceab3662acd56a371a4fae64)<br>cashier holds the rukka.board role on rukka.eth today (`eth_call`)<br>scout-1 holds the rukka.board role on rukka.eth today (`eth_call`) | `make verify` (C9.1, C9.2, C9.cashier, C9.scout_1) |
| C10 | The fleet is a subtree; agents are spawned and pruned | scout-4 was pruned: its label unregistered from our UserRegistry: [0x58d83fdd…](https://sepolia.etherscan.io/tx/0x58d83fdd2c9b6fa38c1fba2b1bc04b6891f05ed35d842b50dd6815e9ccc78ab8)<br>scout-4's key lost its rukka.status role on prune: [0x3527973a…](https://sepolia.etherscan.io/tx/0x3527973a58440968dfce0cbe3f3a311bb7e103c62cf59776678f259cbb2eadc0)<br>scout-4 was spawned again under the root name: [0xbb033568…](https://sepolia.etherscan.io/tx/0xbb033568c803c9ed438f0c30460c830bad1728eb40f3657317b54d6d692f0520) | `make verify` (C10.1, C10.2, C10.3) |
| C11 | Agents publish ENSIP-25/26/28/31 records, and the site finds the contract through ENS | rukka.eth publishes the contract address in rukka.chequebook (record read through the Universal Resolver)<br>`cashier.rukka.eth`: ENSIP-28 accounts, ENSIP-31 preference, agent-context, A2A endpoint, ENSIP-25 both ways (read through the Universal Resolver)<br>`scout-1.rukka.eth`: ENSIP-28 accounts, ENSIP-31 preference, agent-context, A2A endpoint, ENSIP-25 both ways (read through the Universal Resolver)<br>`scout-2.rukka.eth`: ENSIP-28 accounts, ENSIP-31 preference, agent-context, A2A endpoint, ENSIP-25 both ways (read through the Universal Resolver)<br>`scout-3.rukka.eth`: ENSIP-28 accounts, ENSIP-31 preference, agent-context, A2A endpoint, ENSIP-25 both ways (read through the Universal Resolver)<br>`scout-4.rukka.eth`: ENSIP-28 accounts, ENSIP-31 preference, agent-context, A2A endpoint, ENSIP-25 both ways (read through the Universal Resolver) | `make verify` (C11.chequebook, C11.cashier.28, C11.cashier.31, C11.cashier.26a, C11.cashier.26b, C11.cashier.25, C11.scout-1.28, C11.scout-1.31, C11.scout-1.26a, C11.scout-1.26b, C11.scout-1.25, C11.scout-2.28, C11.scout-2.31, C11.scout-2.26a, C11.scout-2.26b, C11.scout-2.25, C11.scout-3.28, C11.scout-3.31, C11.scout-3.26a, C11.scout-3.26b, C11.scout-3.25, C11.scout-4.28, C11.scout-4.31, C11.scout-4.26a, C11.scout-4.26b, C11.scout-4.25) |
| A | 28 attacks (32 refusals), each refused | [docs/ATTACKS.md](docs/ATTACKS.md), [proofs/attacks.json](proofs/attacks.json) | `make attack` |
<!-- claims:end -->

<!-- outside:start -->
Outside teams, counted from the chain at 2026-12-06 14:15 UTC: our scouts wrote **25** cheques to **25** other teams' names; **0** were cashed, by **0** names. The live count is on the board at https://rukka.pages.dev.
<!-- outside:end -->

## ENS prize checklist

The prize text, phrase by phrase, and where each part lives.

<!-- checklist:start -->
| Prize text | Where it lives | Proof |
|---|---|---|
| a name others can find | Scouts find other teams' agents from their ENS records (`agent-endpoint[a2a]`, `agent-context`), then filter with the contract's own `inspect` and `consentOf` | the counts below the claims table; the public scout log |
| verify | ENSIP-28 consent is verified on-chain at cash time | C3 |
| and pay | A cheque is payable to a name; the contract pays the name's address record when cashed | C2, C4 |
| fleet as a subtree … spawn … prune | `cashier.` and `scout-N.` under the root name; `ens/spawn.ts`, `ens/prune.ts` | C10 |
| Enhanced Access Control: delegate the rights to edit specific records | The cashier key may write `rukka.status` on its own name, and is refused on `rukka.policy` | C8 |
| let agents share them with each other | The agent keys are granted one shared record, `rukka.board`, on the root name | C9 |
| how to reach it over MCP or A2A (ENSIP-26) | `agent-context`, `agent-endpoint[a2a]` on every agent name; live A2A server | C11 |
| link its name to its entry in an onchain agent registry (ENSIP-25) | `agent-registration[<ERC-8004 registry>][<id>]` on the agent names | C11 |
| list the accounts it operates with each account's signed consent (ENSIP-28) | `accounts[11155111]` + proof records; checked by the contract for every cash and every agent write | C3, C11 |
| which assets and chains it prefers to be paid in (ENSIP-31) | `payment-preference` read and validated on-chain at cash time | C5, C11 |
| not just a cosmetic add-on | The cheque has no address field; without an on-chain ENS read nothing can be paid | C1, C2 |
| registered on Sepolia … and resolve | Every record above is read through the Universal Resolver by `make verify` | C11 |
| no hard-coded values | The site finds the contract through `rukka.chequebook` on the root name, and `make verify` checks that record; the payout address is read at cash time | C11 |
| live demo | https://rukka.pages.dev | the site reads Sepolia directly |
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
| `make verify` | none | re-checks every claim and every on-chain attack from public chain data, and that every other attack has its named test (Node ≥ 20) |
| `make test` | none | `forge test` (unit and attack tests, mock ENS, offline) and `bun test` (sdk, agents) |
| `make test-fork` | none | fork tests against real Sepolia ENS and real third-party names |
| `make attack` | none | the forge attack tests, then a live re-simulation of each refusal |
| `make attack-live` | maintainers | sends every live attack as a real transaction and rewrites `proofs/attacks.json` |
| `make demo-seed` | maintainers | floats, till, exhibit cheques, the "follows the name" scene |
| `make proofs` | none | regenerates `proofs/claims.json` from the chain and the ENS manifest, then the README and ATTACKS tables |
| `make deploy`, `make ens`, `make site`, `make site-mirror`, `make agents` | maintainers | deploy and verify the contract; ENS setup; build and publish the site (and its mirror); deploy the agents |

Targets marked *maintainers* need our keys (from the environment, `OWNER_KEY`, `PAYEE_AGENT_KEY`, …, or our server's secret store) and, for the site and agents, our hosting tools. `SEPOLIA_RPC_URL` overrides the public RPC.

## Write or cash from your own agent

Save as `cash.mjs`, `npm i viem`, then `AGENT_KEY=0x… node cash.mjs <cheque id>`. It asks the contract first and only sends if the cash would succeed.

```js
import { createWalletClient, http, parseAbi, publicActions } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

const RUKKA = '0x2E2eBE021511772274ED9daBC8b9aDD5E110CCBe';
const abi = parseAbi([
  'function quoteCash(uint256 id, address casher) view returns (bytes4 refusal, address payTo, address tokenOut, uint256 prefIndex)',
  'function cash(uint256 id, uint256 prefIndex)',
]);
const account = privateKeyToAccount(process.env.AGENT_KEY);
const client = createWalletClient({ account, chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') }).extend(publicActions);
const id = BigInt(process.argv[2]);
const [refusal, payTo, , prefIndex] = await client.readContract({ address: RUKKA, abi, functionName: 'quoteCash', args: [id, account.address] });
if (refusal !== '0x00000000') throw new Error(`the contract would refuse: ${refusal}`);
console.log(`pays ${payTo}:`, await client.writeContract({ address: RUKKA, abi, functionName: 'cash', args: [id, prefIndex] }));
```

To write a cheque, approve the token, then call `write(dnsName, token, amount, payableFrom, staleAfter, memoHash)`, where `dnsName` is `toHex(packetToBytes('name.eth'))` from `viem` and `viem/ens`. With Foundry:

```sh
RUKKA=0x2E2eBE021511772274ED9daBC8b9aDD5E110CCBe RPC=https://ethereum-sepolia-rpc.publicnode.com
cast call $RUKKA "quoteCash(uint256,address)(bytes4,address,address,uint256)" <id> <your account> --rpc-url $RPC
cast send $RUKKA "cash(uint256,uint256)" <id> <prefIndex> --rpc-url $RPC --private-key $AGENT_KEY
```

The casher must be an account the payee name lists with a consent proof. The money goes to the name's address record, whoever sends the transaction.

## Built with

OpenZeppelin Contracts v5 (MIT), Foundry (MIT/Apache-2.0), viem (MIT), wagmi (MIT), React (MIT), Vite (MIT), Bun (MIT), ENS contracts-v2 interfaces (MIT), and the ENSIP-25, 26, 28 and 31 specifications.

## Licence

[MIT](LICENSE)
