# Rukka go/no-go spikes: RESULTS

Date: 2026-12-06. Chain: Sepolia (11155111). ENSv2 deployment of 2026-10-01 (`ensdomains/contracts-v2`, branch
`post-audit-2`, `contracts/docs/addresses/sepolia.md`; the `main` branch still lists the older June deployment, so
do not use it).

| Spike | Verdict |
|---|---|
| 1. A contract reads ENS on-chain | **PASS** |
| 2. ENSIP-28 consent checked on-chain | **PASS** |
| 3. ENSIP-31 parsed in Solidity | **PASS** |
| 4. Our own names and EAC, live on Sepolia | **PASS** (the per-name grant limit is confirmed: a grant covers the whole resolver) |
| 5. Token for the float | **PASS**: ENS MockUSDC, mintable by anyone. Circle USDC: no programmatic faucet without a Circle account |

What is where:
- `fork/`: Foundry project. 15 tests, all pass (`cd fork && forge test`).
  - `src/EnsReader.sol`: route A, route B, the walk-once multi-read and DNS-name helpers.
  - `src/EnsipLib.sol`: `Ensip28` (consent) and `Ensip31` (payment preference).
  - `src/CashPattern.sol`: the end-to-end cash pattern.
- `scripts/`:
  - `find-names.mjs`: the census.
  - `setup-names.mjs`: the live spike 4. It is idempotent; its state goes to `out/live.json`.
  - `probe-bad-proofs.mjs`.
- `out/names.json`, `out/name-list.json`: 38 real third-party names that carry both `payment-preference` and
  `accounts[11155111]`, found by the census (logs from blocks 12,258,499 to 12,278,499).

---

## Spike 1: can a contract read ENS on-chain? **PASS**

Fork test `fork/test/Spike1Read.t.sol` at block 12,278,499 (`forge test --match-contract Spike1 -vv`; 7 tests pass).

**Census.** `scripts/find-names.mjs`:
- Ran `eth_getLogs` through `sepolia.gateway.tenderly.co`, filtered by `DataUpdated`/`TextUpdated` and the key hash
  topic, over the last 20,000 blocks: 533 latest `payment-preference` records, 110 `accounts[11155111]`, 124
  `agent-endpoint[a2a]`. 76 records carry both.
- Mapped each `(resolver, recordId)` to its name through the resolver's `Linked(uint256 recordId, bytes32 node,
  bytes name)` event.
- ENSv2 resolver events are keyed by **recordId**, not by node.

**Route (a), the Universal Resolver:**
- Call `UR.resolve(dnsName, abi.encodeCall(profile, (node, ...)))` on the UR proxy
  `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe`, inside `try/catch`.
- Result: **works** for `addr(60)`, `text`, `data(payment-preference)` and `data(accounts[11155111])` on 6 real
  names of 2, 3 and 4 labels.

**Route (b), walking the registry:**
- Walk from RootRegistry `0xB458D6a3a77919449d03e7A6903C26827c1eC43f` with `getResolver(label)` and
  `getSubregistry(label)`. The deepest resolver set wins (same logic as `LibResolution.findUnvalidatedResolver`).
- Then call the resolver: `resolver.resolve(dnsName, call)` (ENSIP-10).
- Result: **works**. On every read it returns the same bytes and the same resolver as route (a).
- Note: in this build, PermissionedResolver has **no direct `text(node,key)` / `data(node,key)` getters**. Reads go
  through `resolve(name, data)`; a direct `text()` call reverted on the live resolver.

Values read from real names (sample):

| Name | Resolver | `addr(60)` | `payment-preference` | `accounts[11155111]` |
|---|---|---|---|---|
| aegisswarm-hq.eth | 0x07EeFEe3AAc0ec24E0C1e43749656d6146Fe399e | 0x9AB9…0ED0 | Hedera native, then MockUSDC, then Sepolia ETH | 3 accounts |
| macro.darwindesk.eth | 0x6f6ddab4beD76Ab27a3c9a4c46A121271afEEF31 | 0x7F04…82Ce | Hedera native, then MockUSDC, then Sepolia ETH | 1 |
| alpha.spear.eth | 0x7DBce6ae3F4b958d0098293E046FA1691f78c54a | 0x78Be…9a53 | MockUSDC | 2 |
| chad.degenbots.eth | 0x677D9A08C22b4E46471056dDE2511e6937fc9CB8 | 0x3776…046F | Sepolia ETH, then MockUSDC | 1 |
| research.acevikings.lookout.eth (4 labels) | 0xf83231BC1f6ac5971e65Ac618b12b0d40c012B94 | 0x0 (unset) | Sepolia ETH | 1 |

**Gas, cold, 3 reads per name** (addr, payment-preference, accounts):

| Route | Gas |
|---|---|
| (a) Universal Resolver | about 300k to 390k, average 346k |
| (b) walk the registry on every read | average 275k |
| **(b′) walk once, then 3 reads** (`readManyViaRegistry`) | **110k to 149k** |

Gas grows with the number of labels.

**CCIP-read / `OffchainLookup`:**
- These names make the UR revert with `OffchainLookup(...)` (selector `0x556f1830`):
  - `gregskril.com`: DNSSEC gateway `dnssec-oracle.ens.domains`;
  - `offchaindemo.eth`;
  - `test.offchaindemo.eth`: `ccip-v3.ens.xyz` batch gateway.
- The contract catches it and marks the name `OFFCHAIN`, "not readable on-chain" (`test_offchainNamesAreCaught`).
- An unknown name gives `REVERTED` (UR `ResolverNotFound`) through route (a) and `NO_RESOLVER` through route (b).
- `cash()` on an off-chain name reverts with `NotReadableOnChain`.

**DNS-encoded name: required.**
- The registry is keyed by label strings, and the UR and `resolve()` take the DNS-encoded name. A namehash cannot
  be inverted.
- Pattern: the cheque stores the **namehash**, `cash()` takes the **DNS name as calldata**, and the contract checks
  `namehash(dnsName) == cheque.node`. `DnsName.namehash` is checked against `vm.ensNamehash`.
- So the drawer commits to a hash, and anyone can supply the name.

## Spike 2: ENSIP-28 consent verified on-chain. **PASS**

**Record format** (ENSIP-28, draft of 2026-08-13; source `ensdomains/ensips/ensips/28.md`):
- `data(node, "accounts[11155111]")` = `abi.encode(address, address, ...)`: one 32-byte word per account.
- `data(node, "accounts[11155111][0x<lowercase hex>]")` = `abi.encode(uint256 expiresAt, bytes signature)`.
- EIP-712 signed message:
  - domain `{name:"ENS Name Owned Accounts", version:"1", chainId}`. **There is no `verifyingContract`.**
  - `Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)`.
  - Type hash `0x8dff32c1…a94d`. Sepolia domain separator `0x0e8de794…19cd6`. Our code reproduces both
    (`test_domainSeparatorMatchesSpec`).
- Validity rules:
  - `expiresAt` must be non-zero, still in the future, and at most 2 years ahead;
  - the signature must not be empty;
  - **if the account has code: ERC-1271 `isValidSignature`, which must return `0x1626ba7e`; otherwise `ecrecover`.**

**ERC-1271: allowed and required.**
- ERC-1271 is the mandated path for any account with code, including ERC-6551 accounts and EIP-7702-delegated EOAs.
- Tested with a mock 1271 account (`test_erc1271Proof`).
- So the Chequebook contract can itself be a listed account of our name, with consent through ERC-1271.

**Real names** (`test_spike2_consentOnRealNames`, all 38 census names):
- 43 listed accounts checked. **37 VALID**, using `ecrecover` alone: about 10.1k to 10.4k gas each.
- 3 have no proof record (`EMPTY_RECORD`).
- 3 `BAD_SIGNATURE`. All three are explained, and refusing them is correct under the spec (`scripts/probe-bad-proofs.mjs`):
  - `beta.graveyard.degenbots-test.eth` and `moonmommy.graveyard.degenbots.eth`: each proof was signed for the
    name before it moved (`beta.degenbots-test.eth`, `moonmommy.degenbots.eth`). A proof copied to another name
    must fail.
  - `house.odds-zzcvgh.eth`: the account `0xe5b8…E915` is an **EIP-7702-delegated EOA** (code `0xef0100d6ce…`).
    Plain `ecrecover` matches, but the spec says to use ERC-1271 for any account with code, and its delegate does
    not validate. ENSIP-28 names this case in its security notes. We follow the spec; the UI should explain it.
- None of the sampled accounts is a contract wallet; all valid ones are EOAs.

## Spike 3: ENSIP-31 parsed in Solidity. **PASS**

`Ensip31` in `fork/src/EnsipLib.sol`:
- **Parsing:** ERC-7930 v1 entries, `0x0001 | chainType(2) | refLen(1) | chainRef | addrLen(1) | addr`, concatenated.
  The parser checks the whole record first and reverts `Malformed` on any bad entry, so the caller ignores the
  record (as the spec requires).
- **Choosing the coin:** `pickToken(record, 11155111, acceptedTokens, hint)` returns the first entry that is an
  ERC-20 (20-byte target) on eip155:11155111 and that the book holds.
- **The `hint`:**
  - It is a caller-supplied entry index. It is accepted only if it points at such an entry; native-ETH entries,
    unknown tokens and out-of-range indexes are refused (`test_spike3_hintValidation`).
  - ENSIP-31 lets the sender choose the asset; entry order only ranks chains for the same asset.
- **Fallback:** in `CashPattern`, a malformed record or no match falls back to our first token. That is allowed,
  because the spec says the list "is not exclusive".
- The spec's own example parses: USDC on Ethereum, USDC on Base, ETH on Ethereum.

**Real names** (38 census names):
- All 38 parse, none malformed. 27 pick a token we can hold. Pick cost about 30k to 45k gas.

Sepolia ERC-20s that real names prefer:

| Token | Address | Names in sample | Can we get it? |
|---|---|---|---|
| **ENS MockUSDC** ("USDC", 6 decimals) | `0x240b0316Df57887DBBE58b586508b19e633a14aa` | **22** | **Yes.** `mint(to, amount)` is open to anyone (uncapped `MockERC20`). We minted 100 on Sepolia: tx `0xd9d99ee1…2bfa` |
| Circle test USDC ("USDC", 6 decimals) | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` | 5 | Only through faucet.circle.com (browser + captcha) or the Circle API `POST /v1/faucet/drips`, which needs a Circle developer account and API key |
| WETH | `0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14` | 2 (second choice) | Yes: wrap Sepolia ETH |
| VouchMarket tUSDC | `0xe9a5187Feb5C50EA57C0CD22B8Bb1c44aC08a71A` | 3 | Another team's token; we did not check |
| Leash tUSD | `0xB6fBf595b8988725B287360a56059a9fc57F35Ae` | 1 | Another team's token |
| Moneta mUSD | `0x6feC881782EF0A266c8bF8e89FabA4AB465886fc` | 3 | Another team's token |

Many names also list Hedera testnet native (chain 296) and Sepolia native ETH. Those entries are skipped, because
they are not ERC-20s on 11155111.

## Spike 4: our own names and EAC, live on Sepolia. **PASS**

Script `scripts/setup-names.mjs`. It was first dry-run in full on an anvil fork, then run live.

**Registering a name:**
- ETHRegistrar `0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3`: commit, wait at least 60 s (`MIN_COMMITMENT_AGE`),
  then `register(label, owner, secret, subregistry, resolver, duration, paymentToken, referrer)`.
- Price: 5+ characters cost $8 a year: **8.000021 MockUSDC** for one year. MockUSDC and Circle USDC are both
  accepted payment tokens (`isPaymentToken` = true).
- Minimum duration is 28 days (about 0.61 MockUSDC).

**What we created:**

| What | Value |
|---|---|
| Name | **rukka.eth** (registered for 1 year; owner `0x50F3bd0F5B06db70a94FccC0c56e58ccD36D4F5b`) |
| Our PermissionedResolver (a VerifiableFactory proxy; salt `keccak("OwnedResolver"), owner, 0`) | **`0xA98aE017A6B76056e780d9Acb823ea5a4D0Df27e`** |
| Subnames | `cashier.rukka.eth`, `scout-1.rukka.eth` |
| Records | on all three names: `addr(60)` = our address, and `data payment-preference` = `0x0001000003aa36a714` + MockUSDC |
| Text records | `description` on all three; `rukka.policy` = `v0` on the cashier |
| Delegate key (test) | `0xf0708f1E38e129F6783a5020B486ab89dE0678fC` |

- The subnames are **resolver records**: there is no subregistry or token. The UR finds rukka.eth's resolver and
  passes the full name (wildcard).
- The delegate key is derived from the main key as `keccak(pk ‖ "rukka-spike-delegate-v1")`, so there is no new
  secret to store. It was funded with 0.003 ETH.
- Total spent: about 0.003 ETH; gas is nearly free at about 23k wei.
- All three names resolve through the UR: checked at the end of the script.

| Step | Tx | Gas |
|---|---|---|
| mint 100 MockUSDC | `0xd9d99ee117425b436eb79255494d8751c8b91801cecb3ae2615a1796874b2bfa` | 140,589 |
| deploy resolver | `0x85508ac36100bb3f73d8aa4340985b546fb193eb548e646dcf6005e7305cb3e2` | 791,370 |
| commit | `0x1d9a2d5f3f4a91092429b032b0e5cf4887cb42533be3a87b03cbeeb7b4e8c664` | 127,458 |
| approve | `0xd7c576b95aae728ae97c8387845b451c9444e5c27d7226294ee22b1de04eed6c` | 128,274 |
| register rukka.eth | `0xbdb26d22d1e68494968739e9877be31f2d2a4991d697eb9816899b39d213a1d3` | 665,943 |
| all records, one multicall | `0x55e7bc808c92f34b277d3f40d6b52b4255d56d0c5fd597606bb647b18f90d09d` | 2,038,141 |
| fund delegate | `0xd9e94501d272669a771f44df76c7b923b77db5c1a582c2a8e421b0852e2e9259` | n/a |
| `grantSetterRoles(setText(cashier,"rukka.root",""), delegate)` | `0xce7bab562b9be733b9fc26b557365392f02ba5f55ee6b206fd64fc5366860de6` | 258,484 |
| delegate writes `rukka.root` on cashier: **ok** | `0x2266d96b17b73f7c4de9bedf1246fa980f6f2bd034b9b0f1baee1da26818247e` | 152,137 |
| delegate writes `description` on cashier: **refused** | `0xf503336d7b4d6b09db9fa0ccb2bf1e25d913baabe95870bb1835be83a7364f46` (status reverted) | n/a |
| delegate writes `rukka.root` on **rukka.eth** (another name): **ok** | `0x579a3c183c8449c3b2b234870526fe2df22a0b5d4d8a51d2090e69b890558b2c` | 151,482 |
| `revokeRoles(keccak("rukka.root"), ROLE_SET_TEXT=16, delegate)` | `0x739a5e4093ddf1bbed4328c837d8e995976946daa0a7ca6932abf7b8bc818e21` | 45,860 |

**What the EAC steps proved:**
- **Revert name:** `EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)`, here
  `(keccak("description"), 16, delegate)`.
- **After the revoke:** `roleCount(resource)` is 0 (it was 16 after the grant), `hasRoles` is false, and a further
  write by the delegate is refused with the same error.
- **Scope:** a grant covers **one key across the whole resolver, not one name**. The delegate wrote `rukka.root` on
  rukka.eth with a grant built from a `setText(cashier…)` setter. `decodeSetter` ignores the name, and the resource
  is `keccak(key)`. This matches the docs: "These permissions apply across every record bundle in that resolver."
- **To limit a writer to one name:** give that name its own resolver instance. That needs a UserRegistry (or a
  reserved entry) under rukka.eth that points the subname at a second resolver. We did not run this; it is not
  needed for the design below.
- **Grants for the product:**
  - The cashier gets `rukka.root` only.
  - A payee's receipt key gets `rukka.ack.<id>`. Each cheque has its own key, so a resolver-wide key grant is enough.
  - Never grant `addr`, the policy key or `payment-preference`.

## Spike 5: token for the float. **PASS**

**Decision: ENS MockUSDC `0x240b0316Df57887DBBE58b586508b19e633a14aa` (6 decimals) as the cheque coin.**
- It is the Sepolia ERC-20 that real names prefer most (22 of 27 matches; the census notes say 41 entries).
- Anyone can mint it programmatically with `mint(address,uint256)`; we minted 100.
- It also pays for `.eth` registration.
- contracts-v2 `deployments/README.md` says the Sepolia faucet MockUSDC **keeps its address across ENS redeploys**
  (other software, the Rhinestone orchestrator, whitelists that address). That protects us against the fresh-deploy
  risk in PR 511.

**Also accept Circle USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`** (5 names prefer it):
- **No faucet works without a browser or a Circle account.** faucet.circle.com has a captcha, and the API
  `POST /v1/faucet/drips` needs a Circle developer API key
  ([docs](https://developers.circle.com/wallets/fund-a-testnet-wallet),
  [faucet page](https://developers.circle.com/w3s/developer-console-faucet)).
- If nobody fills it, the book holds 0 Circle USDC, and Circle-preferring payees fall back to MockUSDC under the
  "not exclusive" rule.
- One manual faucet drip of 20 USDC would be enough to show the coin switch.

We do not need our own token: MockUSDC already is the clearly-labelled test token.

---

## Recommended design: "read ENS at cash time"

The pattern is proven end to end in `fork/src/CashPattern.sol` with `fork/test/CashPattern.t.sol`:
- A cheque to the real name **alpha.spear.eth** is cashed by its consented account `0x3d79…c399`.
- The contract pays 2 MockUSDC to the name's `addr(60)`, `0x78Be…9a53`.
- **`cash()` costs about 299k gas** in total.

Refusals tested:
- a stranger;
- a listed account with no proof;
- the wrong name for the cheque;
- an off-chain name.

```solidity
struct Cheque { bytes32 node; uint96 amount; ... }            // no address field anywhere
function cash(uint256 id, bytes calldata dnsName, uint256 hint) external {
    require(DnsName.namehash(dnsName) == cheques[id].node);       // store the hash, take the name as calldata
    bytes[] memory calls = [addr(node), data(node,"accounts[11155111]"),
                            data(node,"accounts[11155111][0x<msg.sender>]"), data(node,"payment-preference")];
    (Status[] memory st, bytes[] memory res,) = readManyViaRegistry(dnsName, calls); // walk once, gas-capped staticcalls
    // any st != OK  -> revert NotReadableOnChain (OFFCHAIN = CCIP-read name; show "cannot be read on-chain")
    // Ensip28.isListed(listing, msg.sender) && Ensip28.verify(node, 11155111, msg.sender, proof, 11155111) == VALID
    // payTo = addr(60) (!= 0);  token = Ensip31.pickToken(pref, 11155111, accepted, hint) in try/catch, else MockUSDC
    // effects, then transfer(payTo, amount); emit Cashed(id, node, msg.sender, payTo, token, entryIndex)
}
```

Rules for the build:
1. **Primary read path: route (b′).** Walk RootRegistry once, then call `resolver.resolve(name, call)` for each
   record, each `staticcall` capped at 1.5M gas. It costs about a third of route (a), and the gas cap means a
   hostile resolver can only burn bounded gas.
2. **Fall back to route (a)**, the UR in `try/catch`, only when (b′) returns `NO_RESOLVER` or `REVERTED`. That
   covers names served by the ENSv1 fallback or by aliasing.
3. Always classify revert data that starts with `0x556f1830` as `OFFCHAIN`.
4. Do not hard-code registry or resolver addresses. Constructor arguments (UR proxy, RootRegistry, MockUSDC) plus a
   setter, because of PR 511 (fresh Sepolia deployment).
5. ENSIP-28 must follow the spec exactly, with ERC-1271 first for accounts with code. Treat 7702 EOAs as
   contracts, and show "this account has code; its delegate must sign via ERC-1271".
6. ENSIP-31: a malformed record is ignored, never reverts `cash()`. The `hint` is validated, never trusted.
7. Compile the product with `via_ir = true`. The spike used a storage scratch variable to avoid stack-too-deep,
   which costs about 40k extra gas.

## Summary (10 lines)

1. PROVEN: a Sepolia contract reads other teams' ENSv2 records itself (addr, text, data), by the Universal Resolver or by walking the registry; both agree on all names tested.
2. PROVEN: cash-time read of 4 records costs about 110k to 150k gas (walk once); a full `cash()` with consent check, coin choice and transfer costs about 299k.
3. PROVEN: ENSIP-28 consent verifies on-chain (37 of 43 real accounts VALID; the 3 failures are correct under the spec: 2 names moved after signing, 1 is a 7702 account). ERC-1271 is supported.
4. PROVEN: ENSIP-31 parses on-chain (38/38 real records); 27 names pick a token we can hold; the caller hint is validated.
5. PROVEN live: rukka.eth registered for 8 MockUSDC; resolver 0xA98aE017A6B76056e780d9Acb823ea5a4D0Df27e; cashier/scout-1 subnames; per-key grant allowed, refused (`EACUnauthorizedAccountRoles`), revoked (roleCount 0).
6. LIMIT: a grant covers one key on the whole resolver, not one name; per-name isolation needs a separate resolver via a UserRegistry (not run).
7. FALLBACK: CCIP-read names (`OffchainLookup`) are caught and shown as "not readable on-chain"; there is no need for a signed server attestation.
8. TOKEN: MockUSDC 0x240b0316Df57887DBBE58b586508b19e633a14aa (open mint, survives ENS redeploys); Circle USDC 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 accepted but only through a browser faucet.
9. ENS: UR proxy 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe; RootRegistry 0xB458D6a3a77919449d03e7A6903C26827c1eC43f; ETHRegistry 0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4; ETHRegistrar 0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3.
10. ENS: VerifiableFactory 0xda70306c98e97ece36f997a21368e53298572991; PermissionedResolverImpl 0x115eb53f0c60696633855f90b138178fb40b2b2c; UserRegistryImpl 0x0822d199699f0a9d378617817a1439663234a126; delegate key 0xf0708f1E38e129F6783a5020B486ab89dE0678fC.
