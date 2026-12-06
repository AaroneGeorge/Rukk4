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
| 2 | A wrong account cashes the cheque | `NotAListedAccount` | F,K,L,S | `test_attack_02_fork_wrongAccountCashes`, `test_attack_02_wrongAccountCashes` | [reverted tx](https://sepolia.etherscan.io/tx/0x0001e91449c0d525b7a6c0282849feb6e1c57dcbc751faf04b98fd18ed5e9bff) |
| 3 | Listed account with no consent proof | `ConsentMissing` | F,L,S | `test_attack_03_fork_listedWithoutProof`, `test_attack_03_listedWithoutProof` | [reverted tx](https://sepolia.etherscan.io/tx/0x1adbb132a8fec5119607b143579b298e084c7520f98e67444f34a498f287aa86) |
| 4 | Forged consent, signed by another key | `ConsentInvalid` | F,L,S | `test_attack_04_forgedConsent` | [reverted tx](https://sepolia.etherscan.io/tx/0xcd2dfa4a8a7be09adfc589c2bd5e832497dd1ac467ee66e4cf920cebc6385e89) |
| 5 | Consent copied from another name | `ConsentInvalid` | F,L,S | `test_attack_05_fork_proofSignedForAnotherName`, `test_attack_05_consentReplayedFromAnotherNameOrChain` | [reverted tx](https://sepolia.etherscan.io/tx/0xf554a4c0dd2c86645b258014a83f9313da4fd4abbae0a41945210ae3f659b0f0) |
| 6a | Consent expired | `ConsentExpired` | F | `test_attack_06_consentExpiredOrTooLong` |  |
| 6b | Consent valid for more than two years | `ConsentInvalid` | F | `test_attack_06_consentExpiredOrTooLong` |  |
| 7 | Cash after a stop | `ChequeStopped` | F,L,S | `test_attack_07_cashAfterStop` | [reverted tx](https://sepolia.etherscan.io/tx/0x1918b79f46f2018092fbe243ac13757a97d3c4df37ce7837f902d5a233d2fa2e) |
| 8 | Double cash | `AlreadyCashed` | F,L,S | `test_attack_08_doubleCash` | [reverted tx](https://sepolia.etherscan.io/tx/0x0161468eb01f675ae92ff0c7ec342e3e865b6500db7d05cea026cf56c054013b) |
| 9 | Cash a stale cheque | `ChequeStale` | F,L,S | `test_attack_09_cashStaleCheque` | [reverted tx](https://sepolia.etherscan.io/tx/0x1b802cb250eb0d2fbbb93ba6d97793630338ff6569459e549de311ade186cf65) |
| 10 | Early cash, before the date | `NotYetPayable` | F,L,S | `test_attack_10_earlyCash` | [reverted tx](https://sepolia.etherscan.io/tx/0x8855faa2e8bcab517f2c534835526f5d8e6f06453423af1f3b08de20f5e5341a) |
| 11 | Agent presents a wrong policy hash | `PolicyMismatch` | F,L,S | `test_attack_11_wrongOrOutdatedPolicyHash` | [reverted tx](https://sepolia.etherscan.io/tx/0x1169ee3a3637986078417462698da64fd726e67603d12b8724d2d4128beb9f7e) |
| 12 | Agent rewrites its own policy on ENS | `EACUnauthorizedAccountRoles` | K,L,S | `test_attack_12_fork_agentKeyCannotRewritePolicy`, `test_attack_12_fork_cashierKeyRefusedOnItsOwnPolicy` | [reverted tx](https://sepolia.etherscan.io/tx/0xb21c7e26ab25df99e46666f7d20f11dc6b8762610ac8974e68abd0922fd1b663) |
| 13a | Cheque over the per-cheque cap | `OverChequeCap` | F,L,S | `test_attack_13_overChequeCapOrDailyTotal` | [reverted tx](https://sepolia.etherscan.io/tx/0x08038f6a0ea93bfe706fe05487c01032278b5bece1698f8c7c0445294ef1bca2) |
| 13b | Cheque over the day's total | `OverDailyCap` | F | `test_attack_13_overChequeCapOrDailyTotal` |  |
| 14 | Scout writes with no stop window | `StopWindowTooShort` | F,L | `test_attack_14_scoutWritesWithoutStopWindow` | [reverted tx](https://sepolia.etherscan.io/tx/0x6a7251d49af75a0b6ec0d0406e4f153cda4297decb38fdc8b75a48487a950da8) |
| 15 | Forged A2A notice (signer not on the name) | `NoticeSignerNotListed` | B,S | `a signer that is not listed is refused` |  |
| 16 | Replayed A2A notice | `NoticeReplayed` | B,S | `the same (from, nonce) twice is a replay` |  |
| 17 | Cheque to an off-chain (CCIP-read) name | `NameNotReadableOnChain` | F,K,L,S | `test_attack_17_fork_offchainName`, `test_attack_17_offchainName` | [reverted tx](https://sepolia.etherscan.io/tx/0x81704e40d3edff8688138944060b48cad6d93cd6e975dfc5dc86692bc51694a7) |
| 18 | Malicious resolver: reverts, burns gas, returns garbage or a huge blob | `NameNotReadableOnChain` | F | `test_attack_18_maliciousResolver`, `test_attack_18_tooLittleGasCannotFakeAFailedRead` |  |
| 19 | The payee's former address record (never a listed account) tries to cash after the name changed | `NotAListedAccount` | F,L,S | `test_attack_19_nameChangedAfterWriting` | [reverted tx](https://sepolia.etherscan.io/tx/0xbe6a2b4efef107abc721e8425f0b8be87cd0627d234502f8e1acafd7b4cb0eb1) |
| 20 | Preference index for a coin the cheque cannot pay | `CoinNotHeld` | F,L,S | `test_attack_20_preferenceIndexForACoinNotHeld` | [reverted tx](https://sepolia.etherscan.io/tx/0xbd9299474a711f6c1d88d2360239c62dc70bcabeefe23ba0da32f6cf96cf2ea5) |
| 21a | Caller picks a later preference entry (fixture listing the same token at index 0 and 1) | `NotEarliestPreference` | F,L | `test_attack_21_laterEntryOrSkippedPreference` | [reverted tx](https://sepolia.etherscan.io/tx/0x7f4419b5226ea1ca91a6debf081731ee39e6145cb0bcb63bafcbcaab0b773eb0) |
| 21b | Caller skips the preference | `PreferenceIgnored` | F,L | `test_attack_21_laterEntryOrSkippedPreference` | [reverted tx](https://sepolia.etherscan.io/tx/0x0e1539779f3ebeaa43cea13257c70e77d2688b292b37e3817692cff8b76b25f4) |
| 22 | Malformed preference record with an index | `PreferenceMalformed` | F | `test_attack_22_malformedPreferenceWithAnIndex` |  |
| 23 | Reentrancy through a malicious token | `ReentrancyGuardReentrantCall` | F | `test_attack_23_reentrancyThroughAMaliciousToken` |  |
| 24 | A bot copies a cash transaction | `NotAListedAccount` | F,L,S | `test_attack_24_frontRunACash` | [reverted tx](https://sepolia.etherscan.io/tx/0xe56fbc9f6ab077075abc54baadfc4ca3db9fd64e0e58eccddb3dcd92b8e367ea) |
| 25 | Drawer front-runs a cash with a stop after the date | `TooLateToStop` | F,L,S | `test_attack_25_drawerStopsAfterTheDate` | [reverted tx](https://sepolia.etherscan.io/tx/0x219fac25c98bb2f2ade635a8c4934cf7684c82c521ac1a8bba619fb3539392c5) |
| 26a | A stranger stops someone's cheque | `NotTheDrawer` | F,L | `test_attack_26_strangerStopsOrReclaims` | [reverted tx](https://sepolia.etherscan.io/tx/0x6dd5faa3f09d1b7f9cc95dcd31ad5a5cfc3a3a9cab9fdfd7939158bff126a796) |
| 26b | Reclaim before the stale date | `NotStaleYet` | F,L | `test_attack_26_strangerStopsOrReclaims` | [reverted tx](https://sepolia.etherscan.io/tx/0x6825f181759613f875c9fc967224dd1ccd75616ab89097fffc76a62f7a258aee) |
| 27 | Lookalike, non-normalised name typed on the site | `refused with the normalised spelling` | S | `ENSIP-15 normalisation` |  |
| 28 | Desk abuse: many cheques for one name | `DeskLimit` | B,F | `the per-day total is capped`, `test_attack_28_deskAbuseHitsTheDailyCap` |  |
<!-- attacks:end -->

Re-check: `make attack` (forge tests, then a live re-simulation of each refusal) or `make verify`.
