import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPublicClient, custom, encodeErrorResult, encodeFunctionData, keccak256, parseAbi, stringToHex } from 'viem';
import { sepolia } from 'viem/chains';
import { decodeRevert, dnsEncode, matches, payeeAddressInputs, runVerify } from '../core.mjs';

const abi = parseAbi([
  'function write(bytes payee, address token, uint256 amount, uint64 payableFrom, uint64 staleAfter, bytes32 memoHash) returns (uint256)',
  'function writeAs(bytes drawer, address funder, bytes32 policyHash, bytes payee, uint256 amount, uint64 payableFrom, uint64 staleAfter, bytes32 memoHash) returns (uint256)',
  'function cash(uint256 id, uint256 prefIndex)',
  'function consentOf(bytes name, address account) view returns (uint8, uint256)',
  'error NotAListedAccount(address)',
  'error ChequeStopped(uint256)',
]);
const ATTACKER = '0x000000000000000000000000000000000000a77a';
const RUKKA = '0x00000000000000000000000000000000000c0de0';
const notListed = encodeErrorResult({ abi, errorName: 'NotAListedAccount', args: [ATTACKER] });

function mockClient(handlers) {
  return createPublicClient({
    chain: sepolia,
    transport: custom({
      async request({ method, params }) {
        const h = handlers[method];
        if (!h) throw new Error(`unexpected ${method}`);
        return h(params);
      },
    }),
  });
}

function revert(data) {
  const err = new Error('execution reverted');
  err.code = 3;
  err.data = data;
  throw err;
}

test('dnsEncode gives DNS wire format', () => {
  assert.equal(dnsEncode('rukka.eth'), '0x0572756b6b610365746800');
});

test('payeeAddressInputs flags any state-changing address input except token and funder', () => {
  assert.deepEqual(payeeAddressInputs(abi), []);
  const bad = parseAbi(['function cash(uint256 id, address payTo)', 'function peek(address who) view returns (uint256)']);
  assert.deepEqual(payeeAddressInputs(bad), ['cash(payTo)']);
});

test('matches compares partially, case-insensitively for hex, bigint as string', () => {
  assert.ok(matches({ a: 5n, b: '0xAB', c: 1 }, { a: '5', b: '0xab' }));
  assert.ok(matches([1n, [2n, '0xFF']], ['1', ['2', '0xff']]));
  assert.ok(!matches({ a: 5n }, { a: '6' }));
  assert.ok(!matches(undefined, { a: '1' }));
});

test('decodeRevert names Rukka errors and outside errors, and falls back to the selector', () => {
  assert.equal(decodeRevert(abi, notListed).name, 'NotAListedAccount');
  const eac = parseAbi(['error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)']);
  const refused = encodeErrorResult({ abi: eac, errorName: 'EACUnauthorizedAccountRoles', args: [1n, 16n, ATTACKER] });
  assert.equal(decodeRevert(abi, refused).name, 'EACUnauthorizedAccountRoles');
  assert.equal(decodeRevert(abi, '0xdeadbeef').name, '0xdeadbeef');
});

const attackTx = '0x' + '11'.repeat(32);
const simulateCall = { from: ATTACKER, to: RUKKA, data: '0x1234' };

function attackHandlers({ status = '0x0', input = '0x1234', callResult, gasUsed } = {}) {
  return {
    eth_chainId: () => '0xaa36a7',
    eth_call: () => (callResult ? callResult : revert(notListed)),
    eth_getTransactionReceipt: () => ({
      transactionHash: attackTx, status, blockNumber: '0x10', blockHash: '0x' + '22'.repeat(32), logs: [],
      from: ATTACKER, to: RUKKA, gasUsed: gasUsed ?? '0x1', cumulativeGasUsed: '0x1', effectiveGasPrice: '0x1',
      transactionIndex: '0x0', type: '0x2', logsBloom: '0x' + '00'.repeat(256), contractAddress: null,
    }),
    eth_getTransactionByHash: () => ({
      hash: attackTx, from: ATTACKER, to: RUKKA, input, blockNumber: '0x10', blockHash: '0x' + '22'.repeat(32),
      nonce: '0x0', gas: '0x2dc6c0', value: '0x0', type: '0x2', maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x1',
      transactionIndex: '0x0', chainId: '0xaa36a7', v: '0x0', r: '0x1', s: '0x1', accessList: [],
    }),
  };
}

const attack = { id: 2, title: 'A wrong account cashes', error: 'NotAListedAccount', tx: attackTx, simulate: simulateCall };

test('an attack passes when its tx reverted, matches the simulation, and the simulation reverts with the error', async () => {
  const [r] = await runVerify({ abi, rukka: RUKKA, attacks: [attack], client: mockClient(attackHandlers()) });
  assert.equal(r.ok, true, r.detail);
  assert.match(r.detail, /now: NotAListedAccount/);
});

test('an attack fails when the simulation now succeeds', async () => {
  const [r] = await runVerify({ abi, rukka: RUKKA, attacks: [attack], client: mockClient(attackHandlers({ callResult: '0x' })) });
  assert.equal(r.ok, false);
  assert.match(r.detail, /SUCCEEDS/);
});

test('an attack fails when the mined tx succeeded or differs from the simulated call', async () => {
  const mined = await runVerify({ abi, rukka: RUKKA, attacks: [attack], client: mockClient(attackHandlers({ status: '0x1' })) });
  assert.equal(mined[0].ok, false);
  const differs = await runVerify({ abi, rukka: RUKKA, attacks: [attack], client: mockClient(attackHandlers({ input: '0x9999' })) });
  assert.equal(differs[0].ok, false);
  assert.match(differs[0].detail, /differs/);
});

test('an attack fails when its tx ran out of gas', async () => {
  const [r] = await runVerify({ abi, rukka: RUKKA, attacks: [attack], client: mockClient(attackHandlers({ gasUsed: '0x2dc6c0' })) });
  assert.equal(r.ok, false);
});

test('an attack whose test is missing from the repo fails', async () => {
  const [r] = await runVerify({
    abi, rukka: RUKKA, client: mockClient(attackHandlers()),
    attacks: [{ id: 6, title: 'expired consent', error: 'ConsentExpired', test: 'test_attack_06_expired' }],
    testSources: { 'test/attacks/A.t.sol': 'function test_attack_02_wrongAccount() public {}' },
  });
  assert.equal(r.ok, false);
});

test('the ABI claim fails on a payee address input', async () => {
  const bad = parseAbi(['function cash(uint256 id, address payTo)']);
  const [r] = await runVerify({
    abi: bad, rukka: RUKKA, client: mockClient({}),
    claims: [{ id: 'C1', claim: 'No function takes a payee address', kind: 'abi-no-payee-address' }],
  });
  assert.equal(r.ok, false);
  assert.match(r.detail, /cash\(payTo\)/);
});

test('a tx claim fails when the tx went to another address than the claim names', async () => {
  const claim = { id: 'C', claim: 'sent to Rukka', kind: 'tx', tx: attackTx, expect: { status: 'reverted', to: ATTACKER } };
  const [r] = await runVerify({ abi, rukka: RUKKA, claims: [claim], client: mockClient(attackHandlers()) });
  assert.equal(r.ok, false);
  assert.match(r.detail, /^to /);
  const [ok] = await runVerify({ abi, rukka: RUKKA, claims: [{ ...claim, expect: { status: 'reverted', to: RUKKA } }], client: mockClient(attackHandlers()) });
  assert.equal(ok.ok, true, ok.detail);
});

test('a label: expectation matches a versioned ENSv2 token id', () => {
  const id = (BigInt(keccak256(stringToHex('scout-4'))) >> 32n << 32n) | 1n;
  assert.ok(matches(id, 'label:scout-4'));
  assert.ok(!matches(id, 'label:scout-3'));
});

test('a refusal claim checks the calldata it names', async () => {
  const fn = 'function cash(uint256 id, uint256 prefIndex)';
  const input = encodeFunctionData({ abi: parseAbi([fn]), functionName: 'cash', args: [7n, 1n] });
  const claim = (args) => ({ id: 'C', claim: 'refused', kind: 'tx', tx: attackTx, expect: { status: 'reverted', call: { function: fn, args } } });
  const [ok] = await runVerify({ abi, rukka: RUKKA, claims: [claim(['7'])], client: mockClient(attackHandlers({ input })) });
  assert.equal(ok.ok, true, ok.detail);
  const [bad] = await runVerify({ abi, rukka: RUKKA, claims: [claim(['8'])], client: mockClient(attackHandlers({ input })) });
  assert.equal(bad.ok, false);
});
