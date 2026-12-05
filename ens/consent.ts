import { getAddress, type Address } from 'viem';
import { accountsKey, decodeAccounts, encodeAccounts, namehash, permissionedResolverAbi, readData, setter, signConsent, verifyConsent, ConsentStatus } from '../sdk/src';
import { loadKey, loadManifest, log, pub, saveManifest, send } from './lib/chain';
import { CONSENT_DAYS } from './lib/fleet';

/**
 * bun consent.ts <name> <ACCOUNT_KEY> [--days N] [--write]
 * Signs an ENSIP-28 consent for the account on the name and prints the records; --write lists the account
 * (if missing) and stores the proof on the name's resolver, signed in by the name's key from the manifest.
 */
const [name, keyName] = process.argv.slice(2);
if (!name || !keyName) throw new Error('usage: bun consent.ts <name> <ACCOUNT_KEY> [--days N] [--write]');
const days = BigInt(process.argv[process.argv.indexOf('--days') + 1] ?? CONSENT_DAYS);
const write = process.argv.includes('--write');

const account = loadKey(keyName);
const now = (await pub.getBlock()).timestamp;
const signed = await signConsent({ account, node: namehash(name), expiresAt: now + (process.argv.includes('--days') ? days : CONSENT_DAYS) * 86400n });
const listing = (await readData(pub, name, accountsKey())) ?? '0x';
const listed: Address[] = decodeAccounts(listing);
const nextListing = listed.some((a) => a.toLowerCase() === account.address.toLowerCase()) ? listing : encodeAccounts([...listed, getAddress(account.address)]);

console.log(JSON.stringify({ name, account: account.address, expiresAt: signed.expiresAt.toString(), records: { [accountsKey()]: nextListing, [signed.key]: signed.value } }, null, 2));

const check = await verifyConsent({ node: namehash(name), account: account.address, listing: nextListing, proof: signed.value, now });
if (check.status !== ConsentStatus.VALID) throw new Error(`consent does not verify: ${check.reason}`);

if (write) {
  const m = loadManifest();
  const e = m?.names[name];
  if (!m || !e?.resolver) throw new Error(`${name} is not in the manifest`);
  const writer = loadKey(e.role === 'payee' ? 'PAYEE_OWNER_KEY' : 'OWNER_KEY');
  const calls = [setter.data(name, signed.key, signed.value)];
  if (nextListing !== listing) calls.unshift(setter.data(name, accountsKey(), nextListing));
  await send(m, `consent-${name}-${account.address.slice(2, 8)}-${now}`, writer, { address: e.resolver, abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] });
  e.records.data[accountsKey()] = nextListing;
  e.records.data[signed.key] = signed.value;
  saveManifest(m);
  log(`consent for ${account.address} written on ${name}`);
}
