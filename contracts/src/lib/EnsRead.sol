// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IUniversalResolver, IRecordProfiles} from "../interfaces/IUniversalResolver.sol";

/// Bounded, non-reverting reads through the ENS Universal Resolver.
/// Every failure (OffchainLookup, no resolver, a reverting, gas-burning or garbage-returning resolver,
/// an oversized answer) comes back as ok = false. Nothing from a resolver is ever abi.decode'd unchecked.
library EnsRead {
    uint256 internal constant READ_GAS = 500_000;
    uint256 internal constant MAX_RESULT = 8192;
    uint256 private constant MAX_RETURN = MAX_RESULT + 160;

    /// Raw read: the ABI-encoded answer of `call` for `name`, and the resolver that gave it.
    function read(address ur, bytes memory name, bytes memory call)
        internal
        view
        returns (bool ok, bytes memory result, address resolver)
    {
        bytes memory input = abi.encodeCall(IUniversalResolver.resolve, (name, call));
        // A failure must not be the caller's doing: with too little gas left the read could fail on purpose.
        if (gasleft() < READ_GAS + READ_GAS / 63 + 20_000) revertOutOfGas();

        bool success;
        uint256 size;
        assembly ("memory-safe") {
            success := staticcall(READ_GAS, ur, add(input, 32), mload(input), 0, 0)
            size := returndatasize()
        }
        if (!success || size > MAX_RETURN || size < 96) return (false, "", address(0));

        bytes memory ret = new bytes(size);
        assembly ("memory-safe") {
            returndatacopy(add(ret, 32), 0, size)
        }

        // (bytes result, address resolver)
        uint256 offset = _word(ret, 0);
        uint256 resolverWord = _word(ret, 32);
        if (offset != 64 || resolverWord >> 160 != 0) return (false, "", address(0));
        (bool good, bytes memory inner) = _bytesAt(ret, offset);
        if (!good || inner.length > MAX_RESULT) return (false, "", address(0));
        return (true, inner, address(uint160(resolverWord)));
    }

    /// `data(node, key)` decoded to bytes. ok = false if the read failed or the answer is not one `bytes`.
    function data(address ur, bytes memory name, bytes32 node, string memory key)
        internal
        view
        returns (bool ok, bytes memory value, address resolver)
    {
        bytes memory raw;
        (ok, raw, resolver) = read(ur, name, abi.encodeCall(IRecordProfiles.data, (node, key)));
        if (ok) (ok, value) = decodeBytes(raw);
    }

    /// The payout address: ENSIP-11 `addr(node, coinType)` first, then `addr(node)` (coin 60).
    /// readable = at least one of the two reads answered with a well-formed value.
    function payTo(address ur, bytes memory name, bytes32 node, uint256 coinType)
        internal
        view
        returns (bool readable, address payee, address resolver)
    {
        (bool ok, bytes memory raw, address res) =
            read(ur, name, abi.encodeWithSignature("addr(bytes32,uint256)", node, coinType));
        if (ok) {
            bytes memory value;
            (ok, value) = decodeBytes(raw);
            if (ok) {
                readable = true;
                resolver = res;
                if (value.length == 20) {
                    payee = address(bytes20(value));
                    if (payee != address(0)) return (true, payee, resolver);
                }
            }
        }

        (ok, raw, res) = read(ur, name, abi.encodeWithSignature("addr(bytes32)", node));
        if (ok && raw.length == 32 && _word(raw, 0) >> 160 == 0) {
            return (true, address(uint160(_word(raw, 0))), res);
        }
    }

    /// Strict decoding of a single ABI `bytes` return value.
    function decodeBytes(bytes memory raw) internal pure returns (bool ok, bytes memory value) {
        if (raw.length < 64 || _word(raw, 0) != 32) return (false, "");
        return _bytesAt(raw, 32);
    }

    /// The tail `bytes` at `offset` in `buf`, bounds-checked against `buf` and padded length.
    function _bytesAt(bytes memory buf, uint256 offset) private pure returns (bool ok, bytes memory value) {
        if (offset > buf.length || buf.length - offset < 32) return (false, "");
        uint256 len = _word(buf, offset);
        if (len > buf.length - offset - 32) return (false, "");
        value = new bytes(len);
        assembly ("memory-safe") {
            mcopy(add(value, 32), add(add(buf, 64), offset), len)
        }
        return (true, value);
    }

    function _word(bytes memory buf, uint256 offset) private pure returns (uint256 w) {
        assembly ("memory-safe") {
            w := mload(add(add(buf, 32), offset))
        }
    }

    function revertOutOfGas() internal pure {
        assembly ("memory-safe") {
            revert(0, 0)
        }
    }
}
