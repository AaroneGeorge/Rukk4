# Attacks

Every way we could think of to make Rukka pay the wrong party, and the refusal each one meets.

- **F**: a Foundry test in `contracts/test/attacks/` (mock ENS, offline): `make test`.
- **K**: a fork test against real Sepolia ENS: `make test-fork`.
- **L**: a real Sepolia transaction, sent with a fixed gas limit so it is mined and reverts. `make verify` checks that it reverted, that it is the same call as the stored simulation, and that the simulation still reverts today with the same error.
- **S**: a row on the site's `/attacks` page with a **Re-run in my browser** button.
- **B**: a `bun test` in `agents/` and a live call to the public agent.

The live attacks target permanent exhibit cheques that are never touched again (one payable in 2099, one open and long-dated, one cashed, one stopped, one past its stale date, one to a consent fixture name, one to a preference fixture name that lists the same token at index 0 and 1), so each refusal can be re-checked at the latest block without an archive node. Their ids are in [`proofs/exhibits.json`](../proofs/exhibits.json).

<!-- attacks:start -->
| # | Attack | Refusal | Shown as | Test | Live on Sepolia |
|---|---|---|---|---|---|
| 1 | Emailed "our details changed, pay this address instead" | `no payee address input` | B,S | `an address mail gets no-address, even from the owner`, `test_attack_01_noFunctionTakesAPayeeAddress` |  |
| 2 | A wrong account cashes the cheque | `NotAListedAccount` | F,K,L,S | `test_attack_02_fork_wrongAccountCashes`, `test_attack_02_wrongAccountCashes` | [reverted tx](https://sepolia.etherscan.io/tx/0x6f8e37237e7f3cfb36d3508c89b9e178259373582d7a65419d02223ed95d0d2c) |
| 3 | Listed account with no consent proof | `ConsentMissing` | F,L,S | `test_attack_03_fork_listedWithoutProof`, `test_attack_03_listedWithoutProof` | [reverted tx](https://sepolia.etherscan.io/tx/0x90dfbf24518299b49d9c65fcd6691d8e84ba9b1ff055894a0d6edf475c8c3d13) |
| 4 | Forged consent, signed by another key | `ConsentInvalid` | F,L,S | `test_attack_04_forgedConsent` | [reverted tx](https://sepolia.etherscan.io/tx/0x37faf61d416ff210abde7938dace58ee408a7c06b06e8674a2c0b55a54f14d1c) |
| 5 | Consent copied from another name | `ConsentInvalid` | F,L,S | `test_attack_05_fork_proofSignedForAnotherName`, `test_attack_05_consentReplayedFromAnotherNameOrChain` | [reverted tx](https://sepolia.etherscan.io/tx/0xf6809be278397473d4de5e341a569ce8b62d6a939ff0928cb12ae5dacd0d2fd6) |
| 6a | Consent expired | `ConsentExpired` | F | `test_attack_06_consentExpiredOrTooLong` |  |
| 6b | Consent valid for more than two years | `ConsentInvalid` | F | `test_attack_06_consentExpiredOrTooLong` |  |
| 7 | Cash after a stop | `ChequeStopped` | F,L,S | `test_attack_07_cashAfterStop` | [reverted tx](https://sepolia.etherscan.io/tx/0x486e42a52c846ef986c971afb0791e619989eca7ce3a264582ecd8dfaf3b2054) |
| 8 | Double cash | `AlreadyCashed` | F,L,S | `test_attack_08_doubleCash` | [reverted tx](https://sepolia.etherscan.io/tx/0x44c03fc0bc8000a69dca6c5fbdc33d2b65b28a700b2bd4460691d191752a5522) |
| 9 | Cash a stale cheque | `ChequeStale` | F,L,S | `test_attack_09_cashStaleCheque` | [reverted tx](https://sepolia.etherscan.io/tx/0xee4b21595eb767ad196f0ea1dd9425e9f596ec4f4cf698d3de6d8177728d0cd3) |
| 10 | Early cash, before the date | `NotYetPayable` | F,L,S | `test_attack_10_earlyCash` | [reverted tx](https://sepolia.etherscan.io/tx/0xae33f43729fb5302f97d05ff2da9a7f44422f3de40edaa41bade471c3816b317) |
| 11 | Agent presents a wrong policy hash | `PolicyMismatch` | F,L,S | `test_attack_11_wrongOrOutdatedPolicyHash` | [reverted tx](https://sepolia.etherscan.io/tx/0x6df4a3985ef128ee8fa7c8d99644bd93cb3b2a04d49ef668a3f1886e353b3082) |
| 12 | Agent rewrites its own policy on ENS | `EACUnauthorizedAccountRoles` | K,L,S | `test_attack_12_fork_agentKeyCannotRewritePolicy`, `test_attack_12_fork_cashierKeyRefusedOnItsOwnPolicy` | [reverted tx](https://sepolia.etherscan.io/tx/0x6f5765319a6a4dfb914c16d3ce795e6ee4fb757424a68fcd50ffb75842b93ad6) |
| 13a | Cheque over the per-cheque cap | `OverChequeCap` | F,L,S | `test_attack_13_overChequeCapOrDailyTotal` | [reverted tx](https://sepolia.etherscan.io/tx/0xebfa06861ddf6de508fef93218ad6baecbf269ac716e863dc874b8dd8e962023) |
| 13b | Cheque over the day's total | `OverDailyCap` | F | `test_attack_13_overChequeCapOrDailyTotal` |  |
| 14 | Scout writes with no stop window | `StopWindowTooShort` | F,L | `test_attack_14_scoutWritesWithoutStopWindow` | [reverted tx](https://sepolia.etherscan.io/tx/0xc25d92a8b772a2c4dbb0cc63bb5baf8d0b75a1480ae0746a8ac1301820719817) |
| 15 | Forged A2A notice (signer not on the name) | `NoticeSignerNotListed` | B,S | `a signer that is not listed is refused` |  |
| 16 | Replayed A2A notice | `NoticeReplayed` | B,S | `the same (from, nonce) twice is a replay` |  |
| 17 | Cheque to an off-chain (CCIP-read) name | `NameNotReadableOnChain` | F,K,L,S | `test_attack_17_fork_offchainName`, `test_attack_17_offchainName` | [reverted tx](https://sepolia.etherscan.io/tx/0x66bf4de04a7f80c3ae0a1d6e2a67a4a29508ae47ed71f5c26b16717c9ba6c277) |
| 18 | Malicious resolver: reverts, burns gas, returns garbage or a huge blob | `NameNotReadableOnChain` | F | `test_attack_18_maliciousResolver`, `test_attack_18_tooLittleGasCannotFakeAFailedRead` |  |
| 19 | The payee's former address record (never a listed account) tries to cash after the name changed | `NotAListedAccount` | F,L,S | `test_attack_19_nameChangedAfterWriting` | [reverted tx](https://sepolia.etherscan.io/tx/0x6c223e55c56ced1a4ce238486b9bf4f6a6b347e9b373d33ddc83547a7dceef68) |
| 20 | Preference index for a coin the cheque cannot pay | `CoinNotHeld` | F,L,S | `test_attack_20_preferenceIndexForACoinNotHeld` | [reverted tx](https://sepolia.etherscan.io/tx/0x1df6469f8831afbf7bba724866d840da1b78b824c50da3bf9318278c178ef067) |
| 21a | Caller picks a later preference entry (fixture listing the same token at index 0 and 1) | `NotEarliestPreference` | F,L | `test_attack_21_laterEntryOrSkippedPreference` | [reverted tx](https://sepolia.etherscan.io/tx/0x5e28b269c50e8896142b9ee2f8b1979a4c796e006b7d38c6a5d166d0c3e5ed70) |
| 21b | Caller skips the preference | `PreferenceIgnored` | F,L | `test_attack_21_laterEntryOrSkippedPreference` | [reverted tx](https://sepolia.etherscan.io/tx/0xfedef0e7f8e242c409016c65b5053bc0e6193f640509a2a981d9a0f4c593d4c8) |
| 22 | Malformed preference record with an index | `PreferenceMalformed` | F | `test_attack_22_malformedPreferenceWithAnIndex` |  |
| 23 | Reentrancy through a malicious token | `ReentrancyGuardReentrantCall` | F | `test_attack_23_reentrancyThroughAMaliciousToken` |  |
| 24 | A bot copies a cash transaction | `NotAListedAccount` | F,L,S | `test_attack_24_frontRunACash` | [reverted tx](https://sepolia.etherscan.io/tx/0xabc23368c8fd6b553f482297a5b2317bd2d9f0a4e7dd91178a627e62e3f11857) |
| 25 | Drawer front-runs a cash with a stop after the date | `TooLateToStop` | F,L,S | `test_attack_25_drawerStopsAfterTheDate` | [reverted tx](https://sepolia.etherscan.io/tx/0x20b1eeeb5fec36a727602841811807d4c398d2f66dde40d35f5e1697f5d90ca9) |
| 26a | A stranger stops someone's cheque | `NotTheDrawer` | F,L | `test_attack_26_strangerStopsOrReclaims` | [reverted tx](https://sepolia.etherscan.io/tx/0x7d13946240dccfede96e13257bcc0dbe3807e9e988d7592d241325aacb65b1e0) |
| 26b | Reclaim before the stale date | `NotStaleYet` | F,L | `test_attack_26_strangerStopsOrReclaims` | [reverted tx](https://sepolia.etherscan.io/tx/0xa17b68c1ad810b2bb0378c3a18364ddef44495b43caca171a99acf2cfc13fd78) |
| 27 | Lookalike, non-normalised name typed on the site | `refused with the normalised spelling` | S | `ENSIP-15 normalisation` |  |
| 28 | Desk abuse: many cheques for one name | `DeskLimit` | B,F | `the per-day total is capped`, `test_attack_28_deskAbuseHitsTheDailyCap` |  |
<!-- attacks:end -->

Re-check: `make attack` (forge tests, then a live re-simulation of each refusal) or `make verify`.
