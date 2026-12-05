import type { Address, PrivateKeyAccount } from 'viem';
import { createRukka, namehash } from '../../sdk/src';
import { addresses, pub, send, wallet, type Manifest } from './chain';
import { erc20Abi } from './v2';

/** OWNER's float behind a drawer name, in MockUSDC (minted freely). */
export async function setFloat(m: Manifest, owner: PrivateKeyAccount, drawer: string, target: bigint, tag: string) {
  if (!m.chequebook) return;
  const rukka = createRukka({ address: m.chequebook, publicClient: pub as never, walletClient: wallet(owner) as never });
  const token: Address = addresses.mockUSDC;
  const have = await rukka.floatOf(namehash(drawer), owner.address, token);
  if (have === target) return;
  if (have > target) {
    const r = await rukka.defund(drawer, token, have - target);
    if (!r.ok) throw new Error(`defund ${drawer}: ${r.error?.name ?? r.cause}`);
    m.txs[`defund-${tag}`] = { hash: r.hash, status: 'success', gasUsed: '0', block: '0', from: owner.address, to: m.chequebook };
    await pub.waitForTransactionReceipt({ hash: r.hash });
    return;
  }
  const need = target - have;
  await send(m, `mint-float-${tag}`, owner, { address: token, abi: erc20Abi, functionName: 'mint', args: [owner.address, need] });
  await send(m, `approve-float-${tag}`, owner, { address: token, abi: erc20Abi, functionName: 'approve', args: [m.chequebook, need] });
  const r = await rukka.fund(drawer, token, need);
  if (!r.ok) throw new Error(`fund ${drawer}: ${r.error?.name ?? r.cause}`);
  const rc = await pub.waitForTransactionReceipt({ hash: r.hash });
  m.txs[`fund-float-${tag}`] = { hash: r.hash, status: rc.status, gasUsed: rc.gasUsed.toString(), block: rc.blockNumber.toString(), from: owner.address, to: m.chequebook };
}
