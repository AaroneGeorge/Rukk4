# For judges

## Five minutes

1. Open `/attacks` on the site and press **Re-run in my browser**: every on-chain refusal is re-simulated against Sepolia now; the rest are marked test only.
2. Open `/write`, type any Sepolia ENS name and read what the contract will read. Press **Ask the desk** (no wallet) or write your own cheque.
3. Open the cheque. On Etherscan the `write` call holds a name and no address. Press **Cash** from your wallet: refused, with the reason.
4. Run `make verify` from a fresh clone (Node 20, no keys). It prints one PASS or FAIL line per claim and per attack and exits non-zero on any FAIL.
5. Etherscan → Read Contract → `inspect(<DNS-encoded name>)`: the same read the contract does when it pays.

## What `make verify` checks

- The contract is verified on Sourcify with an exact match, every verified source file is byte-identical to `contracts/src/` in this repo, and the runtime code hash is the one recorded in `proofs/claims.json`.
- The verified ABI has no state-changing function with an address input other than `token` or `funder`: there is nowhere to put a payee address.
- Every claim's transaction succeeded (or, for a refusal, reverted), was sent from and to the expected addresses where the claim names them, and emitted the expected events with the expected arguments: cheque events from Rukka, record and role events from the ENS resolvers, label events from our UserRegistry.
- Every cashed cheque paid the address the name resolved to at that block (the `ChequeCashed` event, the token `Transfer` in the same receipt, and an ENS read at that block).
- Every on-chain attack's transaction is mined and reverted without running out of gas, is the same call as the stored simulation, and that simulation still reverts today with the expected error.
- Every ENS record claimed resolves through the Universal Resolver.
- The cashier's name and its ERC-8004 entry point at each other (ENSIP-25 in both directions).
- Every other attack (off-chain or mock-ENS only) has its named test in this repo; run `make test` to run them.
- The cashier key holds the role for `rukka.status`, none for `rukka.policy`, and a policy write from it is refused today.

## Where to look

| What | Where |
|---|---|
| Claims and their proofs | [README](../README.md#claims-and-proofs), [`proofs/claims.json`](../proofs/claims.json) |
| Every attack and its refusal | [ATTACKS.md](ATTACKS.md), [`proofs/attacks.json`](../proofs/attacks.json) |
| What the contract reads and in which order | [ARCHITECTURE.md](ARCHITECTURE.md) |
| What it does not do | [LIMITS.md](LIMITS.md) |
