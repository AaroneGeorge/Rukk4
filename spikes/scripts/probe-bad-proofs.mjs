// Why do 3 real ENSIP-28 proofs fail? Recover the signer under the spec digest and a few variants.
import { createPublicClient, http, parseAbi, encodeFunctionData, decodeAbiParameters, namehash, hashTypedData, recoverAddress, concat, toHex, stringToHex } from 'viem';
import { sepolia } from 'viem/chains';
const pub = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') });
const UR = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';
const abi = parseAbi(['function resolve(bytes,bytes) view returns (bytes,address)', 'function data(bytes32,string) view returns (bytes)', 'function addr(bytes32) view returns (address)']);
const dns = (n) => concat([...n.split('.').map((l) => concat([toHex(l.length, { size: 1 }), stringToHex(l)])), '0x00']);
const rd = async (n, call) => (await pub.readContract({ address: UR, abi, functionName: 'resolve', args: [dns(n), call] }))[0];
const cases = [['beta.graveyard.degenbots-test.eth', '0x437e192830807BEC62Be8321F08A8C13Dc9b19a6'], ['moonmommy.graveyard.degenbots.eth', '0x082dA305617d5De1804eF65749AB590A5130f9ca'], ['house.odds-zzcvgh.eth', '0xe5b846E2f48da2F4E2594EbAf4012a401eBaE915']];
for (const [n, acct] of cases) {
  const node = namehash(n);
  const raw = decodeAbiParameters([{ type: 'bytes' }], await rd(n, encodeFunctionData({ abi, functionName: 'data', args: [node, `accounts[11155111][${acct.toLowerCase()}]`] })))[0];
  const [exp, sig] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], raw);
  const addr = decodeAbiParameters([{ type: 'address' }], await rd(n, encodeFunctionData({ abi, functionName: 'addr', args: [node] })))[0];
  const variants = {
    spec: { domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: 11155111 }, node },
    chain1: { domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: 1 }, node },
  };
  // parent name node (signed for the parent?)
  variants.parentNode = { domain: variants.spec.domain, node: namehash(n.split('.').slice(1).join('.')) };
  variants.withoutGraveyard = { domain: variants.spec.domain, node: namehash(n.replace('graveyard.', '')) };
  console.log('==', n, 'listed', acct, 'addr(60)', addr, 'expiresAt', exp, new Date(Number(exp) * 1000).toISOString(), 'sigLen', (sig.length - 2) / 2);
  for (const [k, v] of Object.entries(variants)) {
    const h = hashTypedData({ domain: v.domain, types: { Consent: [{ name: 'node', type: 'bytes32' }, { name: 'accountChainId', type: 'uint256' }, { name: 'account', type: 'address' }, { name: 'expiresAt', type: 'uint256' }] }, primaryType: 'Consent', message: { node: v.node, accountChainId: 11155111n, account: acct, expiresAt: exp } });
    let rec; try { rec = await recoverAddress({ hash: h, signature: sig }); } catch (e) { rec = 'err ' + e.shortMessage; }
    console.log('  ', k, 'recovers', rec, rec?.toLowerCase?.() === acct.toLowerCase() ? 'MATCH' : '');
  }
  console.log('   account has code:', ((await pub.getCode({ address: acct })) || '0x').length > 2);
}
