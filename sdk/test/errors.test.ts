import { describe, expect, test } from 'bun:test';
import { BaseError, ContractFunctionRevertedError, encodeErrorResult, toFunctionSelector } from 'viem';
import { decodeRukkaError, errorNameOf, formatDecodedError, permissionedResolverAbi, rukkaAbi, universalResolverAbi } from '../src';

const who = '0x000000000000000000000000000000000000bEEF';

describe('error decoder', () => {
  test('Rukka errors from raw revert data', () => {
    const data = encodeErrorResult({ abi: rukkaAbi, errorName: 'NotAListedAccount', args: [who] });
    const d = decodeRukkaError(data)!;
    expect(d.name).toBe('NotAListedAccount');
    expect(formatDecodedError(d)).toBe(`NotAListedAccount(${who})`);
  });

  test('ENS resolver refusal', () => {
    const data = encodeErrorResult({ abi: permissionedResolverAbi, errorName: 'EACUnauthorizedAccountRoles', args: [5n, 1n << 24n, who] });
    expect(decodeRukkaError(data)!.name).toBe('EACUnauthorizedAccountRoles');
  });

  test('unwraps the Universal Resolver ResolverError', () => {
    const inner = encodeErrorResult({ abi: permissionedResolverAbi, errorName: 'EACUnauthorizedAccountRoles', args: [5n, 16n, who] });
    const outer = encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverError', args: [inner] });
    expect(decodeRukkaError(outer)!.name).toBe('EACUnauthorizedAccountRoles');
  });

  test('finds revert data inside a viem error chain', () => {
    const data = encodeErrorResult({ abi: rukkaAbi, errorName: 'ChequeStopped', args: [3n] });
    const err = new BaseError('outer', { cause: Object.assign(new BaseError('rpc'), { data }) });
    expect(decodeRukkaError(err)!.name).toBe('ChequeStopped');
  });

  test('decodes a simulation error from viem, whatever copy of viem threw it', () => {
    const data = encodeErrorResult({ abi: permissionedResolverAbi, errorName: 'EACUnauthorizedAccountRoles', args: [7n, 1n << 24n, who] });
    const reverted = new ContractFunctionRevertedError({ abi: permissionedResolverAbi, data, functionName: 'setData' });
    const plain = JSON.parse(JSON.stringify({ shortMessage: 'reverted', cause: { raw: data } }));
    expect(decodeRukkaError(new BaseError('outer', { cause: reverted }))!.name).toBe('EACUnauthorizedAccountRoles');
    expect(decodeRukkaError(plain)!.name).toBe('EACUnauthorizedAccountRoles');
  });

  test('quoteCash refusal selectors', () => {
    expect(errorNameOf(toFunctionSelector('NotYetPayable(uint64)'))).toBe('NotYetPayable');
    expect(errorNameOf('0x00000000')).toBeNull();
    expect(errorNameOf('0x12345678')).toBe('unknown(0x12345678)');
  });

  test('unknown data still yields a selector', () => {
    expect(decodeRukkaError('0xabcdef0100')!.name).toBe('unknown(0xabcdef01)');
    expect(decodeRukkaError(new Error('no data'))).toBeNull();
  });
});
