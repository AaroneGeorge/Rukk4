# Limits

What Rukka does not do, and what we decided where the specifications leave a choice.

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

## What we found while building

- **EIP-7702 accounts.** ENSIP-28 says an account with code is checked with ERC-1271. An EOA that delegated its code under EIP-7702 has code, so its plain `ecrecover` proof is refused unless its delegate implements ERC-1271. We follow the spec.
- **Proofs signed for another name.** A consent proof signs the node. When a name is moved or renamed, the old proof no longer verifies, and the contract refuses it (`ConsentInvalid`). Our census met two such names among other teams' agents ([spikes/RESULTS.md](../spikes/RESULTS.md), spike 2).
- **EAC grants are per resolver, not per name.** A key granted the right to write `rukka.status` may write that key on every name the same resolver serves. That is why every agent name has its own resolver: the grant then reaches one name only.
- **Gas.** A cash makes up to five ENS reads through the Universal Resolver (the Sepolia address, the default address as a fallback, the account list, the casher's proof and the payment preference), each with a gas cap of 500,000 and a result cap of 8 KB. A refused call is sent with a fixed gas limit (so it is mined), and `make verify` checks that a refused transaction did not simply run out of gas.
- **ENS redeploys.** ENSv2 on Sepolia may be redeployed. Nothing in Rukka hard-codes a registry or a resolver: the contract reads through the Universal Resolver proxy, and the site finds the contract through the `rukka.chequebook` record on the root name, and `make verify` checks that record against the deployment.
