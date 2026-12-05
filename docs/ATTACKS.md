# Attacks

Every way we could think of to make Rukka pay the wrong party, and the refusal each one meets.

- **F**: a Foundry test in `contracts/test/attacks/` (mock ENS, offline): `make test`.
- **K**: a fork test against real Sepolia ENS: `make test-fork`.
- **L**: a real Sepolia transaction, sent with a fixed gas limit so it is mined and reverts. `make verify` checks that it reverted, that it is the same call as the stored simulation, and that the simulation still reverts today with the same error.
- **S**: a row on the site's `/attacks` page with a **Re-run in my browser** button.
- **B**: a `bun test` in `agents/` and a live call to the public agent.

The live attacks target permanent exhibit cheques that are never touched again (one payable in 2099, one open and long-dated, one cashed, one stopped, one past its stale date, one to a consent fixture name), so each refusal can be re-checked at the latest block without an archive node. Their ids are in [`proofs/exhibits.json`](../proofs/exhibits.json).

<!-- attacks:start -->
<!-- attacks:end -->

Re-check: `make attack` (forge tests, then a live re-simulation of each refusal) or `make verify`.
