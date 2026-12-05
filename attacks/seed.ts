import { concat, encodeFunctionData, erc20Abi, keccak256, stringToHex, type Address } from 'viem';
import { dnsEncode, eip155Interop, findResolver, namehash, NO_PREFERENCE, permissionedResolverAbi, RukkaKey, setter } from '../sdk/src';
import { ensureExhibits, exhibitDrawer } from './exhibits';
import {
  account,
  agentNames,
  derived,
  ensureUsdc,
  EXHIBITS_FILE,
  MOCK_USDC,
  NAMES,
  now,
  pub,
  rukka,
  rukkaCall,
  sendOk,
  tokenCall,
  USDC,
  writeJson,
} from './lib';

const CIRCLE_USDC: Address = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const FLOAT = { cashier: 100n * USDC, scout: 40n * USDC } as Record<string, bigint>;
const TILL = 20n * USDC;
/** Kept small on purpose: the till swaps tender tokens 1:1, so free MockUSDC can draw Circle USDC out of it. */
const CIRCLE_TILL = 3n * USDC;
const HEDERA_TESTNET = 296n;

async function floats() {
  const owner = account('OWNER_KEY');
  const agents = agentNames();
  const need = agents.reduce((s, a) => s + (FLOAT[a.role] ?? 0n), TILL);
  await ensureUsdc(owner, need);
  for (const { name, role } of agents) {
    const have = await rukka.floatOf(namehash(name), owner.address, MOCK_USDC);
    const target = FLOAT[role]!;
    if (have < target) await sendOk(owner, rukkaCall('fund', [dnsEncode(name), MOCK_USDC, target - have]), `float ${name} to ${target / USDC} USDC`);
  }
  const till = await rukka.till(MOCK_USDC);
  if (till < TILL) await sendOk(owner, rukkaCall('stockTill', [MOCK_USDC, TILL - till]), 'stock the till with MockUSDC');

  const circleTill = await rukka.till(CIRCLE_USDC);
  const circle = await pub.readContract({ address: CIRCLE_USDC, abi: erc20Abi, functionName: 'balanceOf', args: [owner.address] });
  const add = CIRCLE_TILL > circleTill ? (circle < CIRCLE_TILL - circleTill ? circle : CIRCLE_TILL - circleTill) : 0n;
  if (add > 0n) {
    await sendOk(owner, tokenCall(CIRCLE_USDC, 'approve', [rukka.address, add]), 'approve Circle USDC');
    await sendOk(owner, rukkaCall('stockTill', [CIRCLE_USDC, add]), `stock the till with ${Number(add) / 1e6} Circle USDC`);
  }
}

/** The payee moves its address and its coin on its own name; the same uncashed cheque then pays the new place. */
async function followTheName() {
  const ex = await ensureExhibits();
  if (ex.txs.follow_cash) return;
  const payeeOwner = account('PAYEE_OWNER_KEY');
  const payeeAgent = account('PAYEE_AGENT_KEY');
  const newTill = derived('PAYEE_OWNER_KEY', 'rukka-payee-new-till-v1').address;
  const drawer = exhibitDrawer();

  const t = await now();
  const w = await sendOk(
    drawer,
    rukkaCall('write', [dnsEncode(NAMES.payee), MOCK_USDC, USDC, t, t + 360n * 86_400n, keccak256(stringToHex('rukka exhibit: follows the name'))]),
    `write the "follows the name" cheque to ${NAMES.payee}`,
  );
  const id = (await rukka.chequeIdFromTx(w.hash))!;
  ex.cheques.follow = id.toString();
  ex.txs.follow_write = w.hash;
  ex.formerPayTo = (await rukka.inspect(NAMES.payee)).payTo;

  const resolver = await findResolver(pub, NAMES.payee);
  if (!resolver) throw new Error(`${NAMES.payee} has no resolver`);
  const tillHasCircle = (await rukka.till(CIRCLE_USDC)) >= USDC;
  const preference = concat([
    eip155Interop(HEDERA_TESTNET),
    ...(tillHasCircle ? [eip155Interop(11155111n, CIRCLE_USDC)] : []),
    eip155Interop(11155111n, MOCK_USDC),
  ]);
  const calls = [setter.address(NAMES.payee, 60n, newTill), setter.data(NAMES.payee, RukkaKey.preference, preference)];
  const data = encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] });
  ex.txs.follow_records = (await sendOk(payeeOwner, { to: resolver, data }, `${NAMES.payee}: new address and coin preference`)).hash;
  writeJson(EXHIBITS_FILE, ex);

  const q = await rukka.quoteCash(id, payeeAgent.address);
  if (q.refusal !== '0x00000000') throw new Error(`"follows the name" cheque would be refused: ${q.refusalName}`);
  if (q.payTo.toLowerCase() !== newTill.toLowerCase()) throw new Error(`quote pays ${q.payTo}, expected ${newTill}`);
  ex.txs.follow_cash = (await sendOk(payeeAgent, rukkaCall('cash', [id, q.prefIndex ?? NO_PREFERENCE]), 'cash it: paid to the new address')).hash;
  writeJson(EXHIBITS_FILE, ex);
}

await floats();
await ensureExhibits();
await followTheName();
console.log('seed done');
