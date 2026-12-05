# ens/

Rukka's names on Sepolia ENSv2, built from code. `manifest.json` lists every name, key address, resolver,
record and transaction; `addresses.sepolia.json` holds the ENSv2 contract addresses the scripts use (only the
Universal Resolver address is fixed by ENS itself).

| Name | Key | Resolver | Notes |
|---|---|---|---|
| `rukka.eth` | OWNER | R-root | `addr`, `agent-context`, `url`, `rukka.chequebook`, shared `rukka.board` |
| `cashier.rukka.eth` | CASHIER | R-cashier | subname token in the UserRegistry; full agent record set |
| `scout-N.rukka.eth` | SCOUT_N | R-scout-N | same set, role `scout` |
| `dukaan.eth` | PAYEE_OWNER (owner), PAYEE_AGENT (listed) | R-payee | fixture payee |

One PermissionedResolver per name, because an EAC grant covers its key on every name a resolver serves.
Each agent holds one grant on its own resolver (`setText("rukka.status")`) and one on R-root
(`setText("rukka.board")`). Nobody but OWNER can write `rukka.policy`, `payment-preference` or the address.

## Scripts

Keys come from the environment (`OWNER_KEY=0x…`) or from `lechu-secret rukka`; they are never printed.

```
bun setup.ts               # converge: fund, names, resolvers, records, consent, grants, ERC-8004, proofs
bun rebuild.ts --dry-run   # the full plan for a fresh generation (after an ENS redeploy), sends nothing
bun rebuild.ts             # recreate every name, record, proof and grant with new resolvers
bun spawn.ts scout-4       # new key, resolver, subname, records, consent, grants, ERC-8004 entry, float
bun prune.ts scout-3       # unregister, revoke both grants (role counts back to 0), take back the float
bun consent.ts <name> <ACCOUNT_KEY> [--days N] [--write]   # sign / store an ENSIP-28 consent proof
```

`setup.ts` is idempotent: each step checks the chain first and only sends what is missing. It ends by reading
every record back through the Universal Resolver and exits 1 on any mismatch.

## For agents

An agent updates its status with its own key, on its own resolver (from `findResolver` in the SDK or the manifest):

```ts
import { dnsEncode, permissionedResolverAbi } from '@rukka/sdk';
await wallet.writeContract({ address: resolver, abi: permissionedResolverAbi, functionName: 'setText',
  args: [dnsEncode('cashier.rukka.eth'), 'rukka.status', 'wrote cheque 12'] });
```

The shared tally goes to `rukka.board` on `rukka.eth` through R-root the same way.
