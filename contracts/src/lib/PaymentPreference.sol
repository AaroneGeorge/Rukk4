// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// ENSIP-31 `payment-preference`: concatenated ERC-7930 v1 interoperable addresses.
/// Entry: version(2) = 0x0001 | chainType(2) | chainRefLen(1) | chainRef | addrLen(1) | addr
library PaymentPreference {
    /// Parses the whole record. wellFormed = false if any entry is malformed (the record is then ignored).
    /// tokens[i] is the ERC-20 of entry i when it is an eip155 entry on `chainId` with a 20-byte address,
    /// else address(0) (native coin, another chain or another chain type).
    function parse(bytes memory record, uint256 chainId)
        internal
        pure
        returns (bool wellFormed, address[] memory tokens)
    {
        uint256 total = record.length;
        tokens = new address[](total / 7 + 1);
        uint256 n;
        uint256 off;
        while (off < total) {
            if (total - off < 6) return (false, new address[](0));
            if (uint8(record[off]) != 0x00 || uint8(record[off + 1]) != 0x01) return (false, new address[](0));
            uint256 chainType = (uint256(uint8(record[off + 2])) << 8) | uint8(record[off + 3]);
            uint256 refLen = uint8(record[off + 4]);
            uint256 p = off + 5 + refLen;
            if (p >= total) return (false, new address[](0));
            uint256 addrLen = uint8(record[p]);
            if (refLen == 0 && addrLen == 0) return (false, new address[](0));
            if (addrLen > total - p - 1) return (false, new address[](0));

            if (chainType == 0 && refLen > 0 && refLen <= 32 && addrLen == 20) {
                uint256 ref;
                for (uint256 i; i < refLen; i++) {
                    ref = (ref << 8) | uint8(record[off + 5 + i]);
                }
                if (ref == chainId) {
                    address token;
                    assembly ("memory-safe") {
                        token := shr(96, mload(add(add(record, 33), p)))
                    }
                    tokens[n] = token;
                }
            }
            n++;
            off = p + 1 + addrLen;
        }
        assembly ("memory-safe") {
            mstore(tokens, n)
        }
        return (true, tokens);
    }
}
