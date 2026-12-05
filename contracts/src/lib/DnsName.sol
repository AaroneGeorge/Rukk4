// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IRukkaErrors} from "../interfaces/IRukka.sol";

/// DNS-encoded ENS names: `len label ... 0x00`.
library DnsName {
    uint256 internal constant MAX_LENGTH = 255;

    /// ENS namehash of a DNS-encoded name with at least one label. Reverts NameMalformed otherwise.
    function namehash(bytes memory name) internal pure returns (bytes32 node) {
        uint256 total = name.length;
        if (total < 3 || total > MAX_LENGTH) revert IRukkaErrors.NameMalformed();

        uint256[] memory starts = new uint256[](total / 2);
        uint256 count;
        uint256 off;
        while (true) {
            uint256 len = uint8(name[off]);
            if (len == 0) {
                if (off + 1 != total) revert IRukkaErrors.NameMalformed();
                break;
            }
            if (off + 1 + len >= total) revert IRukkaErrors.NameMalformed();
            starts[count++] = off;
            off += 1 + len;
        }

        for (uint256 i = count; i > 0; i--) {
            uint256 start = starts[i - 1];
            uint256 len = uint8(name[start]);
            bytes32 labelHash;
            assembly ("memory-safe") {
                labelHash := keccak256(add(add(name, 33), start), len)
            }
            node = keccak256(abi.encodePacked(node, labelHash));
        }
    }
}
