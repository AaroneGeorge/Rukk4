import { type Address } from 'viem';
import { proofKey } from '../../sdk/src/consent.ts';
import { isNormalized } from '../../sdk/src/dns.ts';
import { describeInterop } from '../../sdk/src/preference.ts';
import { pub } from './chain.ts';
import { USDC } from './config.ts';
import { coinPick, consentOf, inspect, tenderTokens } from './rukka.ts';

export type AccountCheck = { account: Address; status: string; delegated7702: boolean; fix?: string };

export type Payability = {
  name: string;
  payable: boolean;
  readable: boolean;
  payTo: Address | null;
  accounts: AccountCheck[];
  coin: string;
  summary: string;
};

const ZERO = /^0x0{40}$/i;

const DOMAIN = 'EIP-712 domain {name: "ENS Name Owned Accounts", version: "1", chainId: 11155111}, no verifyingContract';

function fixFor(name: string, a: Address, status: string, delegated7702: boolean): string | undefined {
  const key = proofKey(a);
  if (status === 'MISSING') return `add the data record ${key} = abi.encode(uint256 expiresAt, bytes signature) on ${name}`;
  if (status === 'EXPIRED') return `re-sign the consent with a later expiresAt (at most two years ahead) and update ${key}`;
  if (status !== 'INVALID') return undefined;
  if (delegated7702) {
    return 'this account has EIP-7702 delegated code, so the contract checks its consent with ERC-1271 isValidSignature on the delegate, and a plain ecrecover signature fails. ' +
      `List an account without delegated code, or use a delegate that implements ERC-1271, and store its proof at ${key}`;
  }
  return `the signature does not verify for this name. Sign Consent(bytes32 node, uint256 accountChainId, address account, uint256 expiresAt) with node = namehash("${name}"), ` +
    `accountChainId 11155111, expiresAt non-zero and at most two years ahead, under the ${DOMAIN}, and store abi.encode(expiresAt, signature) at ${key}. ` +
    'A proof signed for another name (for example before the name moved) or another chain fails';
}

/** Whether the Rukka contract could pay `name` today, from the contract's own views (inspect, consentOf) and ENSIP-31 rule. */
export async function payability(raw: string): Promise<Payability> {
  const name = raw.trim().toLowerCase();
  if (!isNormalized(name)) throw new Error(`${raw} is not a normalised ENS name`);
  const view = await inspect(name);
  const payTo = view.readable && !ZERO.test(view.payTo) ? view.payTo : null;
  const accounts = await Promise.all(
    view.accounts.slice(0, 8).map(async (account) => {
      const [{ status }, code] = await Promise.all([consentOf(name, account), pub.getCode({ address: account })]);
      const delegated7702 = !!code && code.toLowerCase().startsWith('0xef0100');
      return { account, status, delegated7702, fix: fixFor(name, account, status, delegated7702) };
    }),
  );
  const [token] = await tenderTokens();
  const pick = await coinPick(view.preference, token!, USDC);
  const coin = pick.kind === 'entry'
    ? `entry ${pick.prefIndex} of payment-preference (${describeInterop(pick.entries[Number(pick.prefIndex)]!)}), the earliest one it can pay`
    : `the cheque's own token, since payment-preference is ${pick.reason === 'absent' ? 'not set' : pick.reason === 'malformed' ? 'malformed (one bad entry voids the record)' : 'set but lists no coin the contract holds on Sepolia'}`;
  const valid = accounts.filter((a) => a.status === 'VALID');
  const payable = view.readable && !!payTo && valid.length > 0;

  let summary: string;
  if (!view.readable) summary = `${name}: not payable. The contract cannot read this name on-chain (no resolver, or an off-chain CCIP-read resolver); Rukka reads ENS inside the cash transaction.`;
  else if (!payTo) summary = `${name}: not payable yet. It has no Sepolia or ETH address record, so the contract has nowhere to send the money.`;
  else if (!view.accounts.length) summary = `${name}: not payable yet. It lists no accounts in accounts[11155111] (ENSIP-28), so no account may cash.`;
  else if (!valid.length) summary = `${name}: not payable yet. None of its listed accounts has valid ENSIP-28 consent.`;
  else summary = `${name}: payable today. ${valid.length} listed account(s) may cash; the money goes to ${payTo}.`;
  const lines = [
    summary,
    ...accounts.map((a) => `- ${a.account}: ${a.status}${a.delegated7702 ? ' (EIP-7702 delegated)' : ''}${a.fix ? `. To fix: ${a.fix}.` : ''}`),
    ...(view.readable ? [`Coin: a 1 test USDC cheque would pay in ${coin}.`] : []),
  ];
  return { name, payable, readable: view.readable, payTo, accounts, coin, summary: lines.join('\n') };
}
