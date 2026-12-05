// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

interface IERC1271 {
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);
}

/// Spike 2: ENSIP-28 (owned accounts with signed consent), verified on-chain.
library Ensip28 {
    /// keccak256("Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)")
    bytes32 internal constant CONSENT_TYPEHASH = 0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d;
    /// keccak256("EIP712Domain(string name,string version,uint256 chainId)")
    bytes32 internal constant DOMAIN_TYPEHASH = 0xc2f8787176b8ac6bf7215b4adcc1e069bf4ab82d9ab1df05a57a91d425935b6e;
    uint256 internal constant MAX_WINDOW = 2 * 365 days; // "valid for at most the two years preceding it"

    enum Result {
        VALID,
        EMPTY_RECORD,
        BAD_ENCODING,
        ZERO_EXPIRY,
        EMPTY_SIGNATURE,
        EXPIRED,
        TOO_FAR,
        BAD_SIGNATURE
    }

    function domainSeparator(uint256 recordsChainId) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("ENS Name Owned Accounts"), keccak256("1"), recordsChainId)
        );
    }

    function digest(bytes32 node, uint256 accountChainId, address account, uint256 expiresAt, uint256 recordsChainId)
        internal
        pure
        returns (bytes32)
    {
        bytes32 structHash = keccak256(abi.encode(CONSENT_TYPEHASH, node, accountChainId, account, expiresAt));
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(recordsChainId), structHash));
    }

    /// The data key that holds the proof: accounts[<chainId>][0x<lowercase hex>]
    function proofKey(uint256 chainId, address account) internal pure returns (string memory) {
        return string.concat("accounts[", _dec(chainId), "][", _hexLower(account), "]");
    }

    function listKey(uint256 chainId) internal pure returns (string memory) {
        return string.concat("accounts[", _dec(chainId), "]");
    }

    /// Is `account` in the `accounts[<chainId>]` value?
    function isListed(bytes memory listing, address account) internal pure returns (bool) {
        if (listing.length % 32 != 0) return false;
        for (uint256 off; off < listing.length; off += 32) {
            uint256 w;
            assembly {
                w := mload(add(add(listing, 32), off))
            }
            if (address(uint160(w)) == account && (w >> 160) == 0) return true;
        }
        return false;
    }

    /// Verify one proof record value `abi.encode(uint256 expiresAt, bytes signature)` (ENSIP-28 "Verification" steps 3-4).
    /// ERC-1271 first if the account has code, else ecrecover.
    function verify(bytes32 node, uint256 accountChainId, address account, bytes memory proof, uint256 recordsChainId)
        internal
        view
        returns (Result)
    {
        if (proof.length == 0) return Result.EMPTY_RECORD;
        if (proof.length < 96) return Result.BAD_ENCODING;
        (uint256 expiresAt, bytes memory sig) = abi.decode(proof, (uint256, bytes));
        if (expiresAt == 0) return Result.ZERO_EXPIRY;
        if (sig.length == 0) return Result.EMPTY_SIGNATURE;
        if (block.timestamp >= expiresAt) return Result.EXPIRED;
        if (expiresAt - block.timestamp > MAX_WINDOW) return Result.TOO_FAR;
        bytes32 h = digest(node, accountChainId, account, expiresAt, recordsChainId);
        if (account.code.length > 0) {
            (bool ok, bytes memory ret) =
                account.staticcall{gas: 200_000}(abi.encodeCall(IERC1271.isValidSignature, (h, sig)));
            if (ok && ret.length >= 32 && abi.decode(ret, (bytes4)) == IERC1271.isValidSignature.selector) {
                return Result.VALID;
            }
            return Result.BAD_SIGNATURE;
        }
        address rec = _recover(h, sig);
        return (rec != address(0) && rec == account) ? Result.VALID : Result.BAD_SIGNATURE;
    }

    function _recover(bytes32 h, bytes memory sig) private pure returns (address) {
        bytes32 r;
        bytes32 s;
        uint8 v;
        if (sig.length == 65) {
            assembly {
                r := mload(add(sig, 32))
                s := mload(add(sig, 64))
                v := byte(0, mload(add(sig, 96)))
            }
        } else if (sig.length == 64) {
            // EIP-2098 compact
            bytes32 vs;
            assembly {
                r := mload(add(sig, 32))
                vs := mload(add(sig, 64))
            }
            s = vs & bytes32(0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff);
            v = uint8((uint256(vs) >> 255) + 27);
        } else {
            return address(0);
        }
        if (v < 27) v += 27;
        // reject malleable high-s
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(h, v, r, s);
    }

    function _dec(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 n;
        for (uint256 t = v; t != 0; t /= 10) n++;
        bytes memory b = new bytes(n);
        for (; v != 0; v /= 10) b[--n] = bytes1(uint8(48 + (v % 10)));
        return string(b);
    }

    function _hexLower(address a) private pure returns (string memory) {
        bytes memory b = new bytes(42);
        b[0] = "0";
        b[1] = "x";
        bytes16 sym = "0123456789abcdef";
        uint160 x = uint160(a);
        for (uint256 i = 41; i > 1; i--) {
            b[i] = sym[x & 0xf];
            x >>= 4;
        }
        return string(b);
    }
}

/// Spike 3: ENSIP-31 payment-preference parsing (ERC-7930 v1 interoperable addresses).
/// Entry: version(2)=0x0001 | chainType(2) | chainRefLen(1) | chainRef | addrLen(1) | addr
library Ensip31 {
    struct Entry {
        uint16 chainType; // 0x0000 = eip155
        uint256 chainId; // decoded chain reference (eip155 only; 0 otherwise)
        bytes chainRef;
        bytes target; // empty = native asset of the chain
    }

    error Malformed(uint256 offset);

    /// Parse the whole record. Reverts Malformed if any entry is malformed ("ignore the entire record").
    function parse(bytes memory rec) internal pure returns (Entry[] memory out) {
        // first pass: count
        uint256 n;
        uint256 off;
        while (off < rec.length) {
            off = _skip(rec, off);
            n++;
        }
        out = new Entry[](n);
        off = 0;
        for (uint256 i; i < n; i++) {
            (out[i], off) = _read(rec, off);
        }
    }

    function _skip(bytes memory rec, uint256 off) private pure returns (uint256) {
        if (off + 5 > rec.length) revert Malformed(off);
        if (uint8(rec[off]) != 0x00 || uint8(rec[off + 1]) != 0x01) revert Malformed(off); // version 1 only
        uint256 refLen = uint8(rec[off + 4]);
        uint256 p = off + 5 + refLen;
        if (p + 1 > rec.length) revert Malformed(off);
        uint256 addrLen = uint8(rec[p]);
        p += 1 + addrLen;
        if (p > rec.length) revert Malformed(off);
        if (refLen == 0 && addrLen == 0) revert Malformed(off); // neither chain nor address
        return p;
    }

    function _read(bytes memory rec, uint256 off) private pure returns (Entry memory e, uint256 next) {
        e.chainType = (uint16(uint8(rec[off + 2])) << 8) | uint16(uint8(rec[off + 3]));
        uint256 refLen = uint8(rec[off + 4]);
        e.chainRef = _slice(rec, off + 5, refLen);
        uint256 p = off + 5 + refLen;
        uint256 addrLen = uint8(rec[p]);
        e.target = _slice(rec, p + 1, addrLen);
        next = p + 1 + addrLen;
        if (e.chainType == 0 && refLen <= 32) {
            uint256 id;
            for (uint256 i; i < refLen; i++) id = (id << 8) | uint8(e.chainRef[i]);
            e.chainId = id;
        }
    }

    function _slice(bytes memory b, uint256 off, uint256 len) private pure returns (bytes memory r) {
        r = new bytes(len);
        for (uint256 i; i < len; i++) r[i] = b[off + i];
    }

    /// Is entry `e` an ERC-20 (20-byte target) on eip155 chain `chainId`?
    function isTokenOn(Entry memory e, uint256 chainId) internal pure returns (bool) {
        return e.chainType == 0 && e.chainId == chainId && e.target.length == 20;
    }

    function tokenOf(Entry memory e) internal pure returns (address a) {
        bytes memory t = e.target;
        assembly {
            a := shr(96, mload(add(t, 32)))
        }
    }

    /// First entry that is an ERC-20 on `chainId` and accepted by `isAccepted` (e.g. a token the chequebook holds).
    /// `hint` = caller-supplied entry index (type(uint256).max = none). The hint is validated, never trusted:
    /// it must point at an ERC-20 entry on `chainId` that is in `accepted`. (ENSIP-31: the sender picks the asset;
    /// entry order only ranks chains for the same asset, so any valid index is a legal choice.)
    function pickToken(bytes memory rec, uint256 chainId, address[] memory accepted, uint256 hint)
        internal
        pure
        returns (bool found, address token, uint256 index)
    {
        Entry[] memory es = parse(rec);
        if (hint != type(uint256).max) {
            if (hint >= es.length || !isTokenOn(es[hint], chainId)) return (false, address(0), 0);
            address t = tokenOf(es[hint]);
            if (!_in(t, accepted)) return (false, address(0), 0);
            return (true, t, hint);
        }
        for (uint256 i; i < es.length; i++) {
            if (isTokenOn(es[i], chainId)) {
                address t = tokenOf(es[i]);
                if (_in(t, accepted)) return (true, t, i);
            }
        }
    }

    function _in(address t, address[] memory xs) private pure returns (bool) {
        for (uint256 i; i < xs.length; i++) if (xs[i] == t) return true;
        return false;
    }
}
