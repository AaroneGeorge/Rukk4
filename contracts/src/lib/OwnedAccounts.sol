// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// ENSIP-28: accounts a name owns, each with an EIP-712 consent signed by the account.
/// List:  data(node, "accounts[<chainId>]")             = one 32-byte word per account
/// Proof: data(node, "accounts[<chainId>][0x<lower>]")  = abi.encode(uint256 expiresAt, bytes signature)
library OwnedAccounts {
    uint8 internal constant VALID = 0;
    uint8 internal constant NOT_LISTED = 1;
    uint8 internal constant MISSING = 2;
    uint8 internal constant EXPIRED = 3;
    uint8 internal constant INVALID = 4;

    uint256 internal constant MAX_ACCOUNTS = 64;
    uint256 internal constant MAX_VALIDITY = 730 days;

    bytes32 internal constant CONSENT_TYPEHASH =
        keccak256("Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)");
    bytes32 internal constant DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId)");

    function domainSeparator(uint256 chainId) internal pure returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("ENS Name Owned Accounts"), keccak256("1"), chainId));
    }

    function digest(bytes32 separator, bytes32 node, uint256 chainId, address account, uint256 expiresAt)
        internal
        pure
        returns (bytes32)
    {
        bytes32 structHash = keccak256(abi.encode(CONSENT_TYPEHASH, node, chainId, account, expiresAt));
        return keccak256(abi.encodePacked(hex"1901", separator, structHash));
    }

    function listKey(uint256 chainId) internal pure returns (string memory) {
        return string.concat("accounts[", Strings.toString(chainId), "]");
    }

    function proofKey(uint256 chainId, address account) internal pure returns (string memory) {
        return string.concat("accounts[", Strings.toString(chainId), "][", Strings.toHexString(account), "]");
    }

    /// The accounts in a list record, first MAX_ACCOUNTS words only. A list that is not whole words is empty.
    function accounts(bytes memory list) internal pure returns (address[] memory out) {
        if (list.length % 32 != 0) return out;
        uint256 words = list.length / 32;
        if (words > MAX_ACCOUNTS) words = MAX_ACCOUNTS;
        out = new address[](words);
        uint256 n;
        for (uint256 i; i < words; i++) {
            uint256 w;
            assembly ("memory-safe") {
                w := mload(add(add(list, 32), mul(i, 32)))
            }
            if (w >> 160 == 0) out[n++] = address(uint160(w));
        }
        assembly ("memory-safe") {
            mstore(out, n)
        }
    }

    function isListed(bytes memory list, address account) internal pure returns (bool) {
        address[] memory all = accounts(list);
        for (uint256 i; i < all.length; i++) {
            if (all[i] == account) return true;
        }
        return false;
    }

    /// ENSIP-28 verification steps 3-4 for one proof record. Returns MISSING, EXPIRED, INVALID or VALID.
    function verify(bytes memory proof, bytes32 separator, bytes32 node, uint256 chainId, address account)
        internal
        view
        returns (uint8 status, uint256 expiresAt)
    {
        if (proof.length == 0) return (MISSING, 0);
        bytes memory signature;
        bool ok;
        (ok, expiresAt, signature) = _decodeProof(proof);
        if (!ok || expiresAt == 0 || signature.length == 0) return (INVALID, expiresAt);
        if (block.timestamp >= expiresAt) return (EXPIRED, expiresAt);
        if (expiresAt - block.timestamp > MAX_VALIDITY) return (INVALID, expiresAt);
        bytes32 h = digest(separator, node, chainId, account, expiresAt);
        if (!SignatureChecker.isValidSignatureNow(account, h, signature)) return (INVALID, expiresAt);
        return (VALID, expiresAt);
    }

    function _decodeProof(bytes memory proof)
        private
        pure
        returns (bool ok, uint256 expiresAt, bytes memory signature)
    {
        if (proof.length < 96) return (false, 0, "");
        uint256 offset;
        uint256 len;
        assembly ("memory-safe") {
            expiresAt := mload(add(proof, 32))
            offset := mload(add(proof, 64))
            len := mload(add(proof, 96))
        }
        if (offset != 64 || len > proof.length - 96) return (false, expiresAt, "");
        signature = new bytes(len);
        assembly ("memory-safe") {
            mcopy(add(signature, 32), add(proof, 128), len)
        }
        return (true, expiresAt, signature);
    }
}
