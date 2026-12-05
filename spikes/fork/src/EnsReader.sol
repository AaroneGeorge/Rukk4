// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

/// Spike 1: read ENS records on-chain on Sepolia (ENSv2), two routes.
///   Route A: the Universal Resolver proxy, inside try/catch.
///   Route B: walk the ENSv2 registry tree to the resolver, then call the resolver.
/// Both routes need the DNS-encoded name (labels), not only the namehash:
/// the registry is keyed by label strings, and a namehash cannot be inverted.

interface IUniversalResolver {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address);
}

interface IRegistryV2 {
    function getSubregistry(string calldata label) external view returns (address);
    function getResolver(string calldata label) external view returns (address);
}

interface IExtendedResolver {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory);
}

interface IERC165 {
    function supportsInterface(bytes4 id) external view returns (bool);
}

interface IRecordProfiles {
    function addr(bytes32 node) external view returns (address);
    function addr(bytes32 node, uint256 coinType) external view returns (bytes memory);
    function text(bytes32 node, string calldata key) external view returns (string memory);
    function data(bytes32 node, string calldata key) external view returns (bytes memory);
}

library DnsName {
    error MalformedName();

    /// namehash of a DNS-encoded name (same as ENS NameCoder.namehash(name, 0)).
    function namehash(bytes memory name) internal pure returns (bytes32 node) {
        return _namehash(name, 0);
    }

    function _namehash(bytes memory name, uint256 off) private pure returns (bytes32) {
        if (off >= name.length) revert MalformedName();
        uint256 len = uint8(name[off]);
        if (len == 0) {
            if (off + 1 != name.length) revert MalformedName();
            return bytes32(0);
        }
        if (off + 1 + len >= name.length) revert MalformedName();
        bytes32 parent = _namehash(name, off + 1 + len);
        bytes32 labelHash;
        assembly {
            labelHash := keccak256(add(add(name, 33), off), len)
        }
        return keccak256(abi.encodePacked(parent, labelHash));
    }

    /// Split a DNS-encoded name into labels, leftmost first.
    function labels(bytes memory name) internal pure returns (string[] memory out) {
        uint256 n;
        uint256 off;
        while (true) {
            if (off >= name.length) revert MalformedName();
            uint256 len = uint8(name[off]);
            if (len == 0) break;
            off += 1 + len;
            n++;
        }
        out = new string[](n);
        off = 0;
        for (uint256 i; i < n; i++) {
            uint256 len = uint8(name[off]);
            bytes memory l = new bytes(len);
            for (uint256 j; j < len; j++) l[j] = name[off + 1 + j];
            out[i] = string(l);
            off += 1 + len;
        }
    }
}

contract EnsReader {
    /// ERC-3668 OffchainLookup(address,string[],bytes,bytes4,bytes)
    bytes4 public constant OFFCHAIN_LOOKUP = 0x556f1830;
    bytes4 public constant EXTENDED_RESOLVER_ID = 0x9061b923;

    enum Status {
        OK,
        OFFCHAIN, // resolver wants CCIP-read: not readable on-chain
        NO_RESOLVER,
        REVERTED,
        EMPTY
    }

    IUniversalResolver public immutable UR;
    IRegistryV2 public immutable ROOT;

    /// Cap the gas we hand to ENS so a hostile resolver cannot eat the whole cash() call.
    uint256 public constant READ_GAS = 1_500_000;

    constructor(address universalResolver, address rootRegistry) {
        UR = IUniversalResolver(universalResolver);
        ROOT = IRegistryV2(rootRegistry);
    }

    // ------------------------------------------------------------------
    // Route A: Universal Resolver
    // ------------------------------------------------------------------

    /// Returns the ABI-encoded answer of `call` (e.g. abi.encodeCall(text, (node,key))).
    function readViaUR(bytes memory name, bytes memory call)
        public
        view
        returns (Status status, bytes memory result, address resolver)
    {
        try UR.resolve{gas: READ_GAS}(name, call) returns (bytes memory r, address res) {
            return (r.length == 0 ? Status.EMPTY : Status.OK, r, res);
        } catch (bytes memory err) {
            return (_classify(err), err, address(0));
        }
    }

    // ------------------------------------------------------------------
    // Route B: walk the ENSv2 registry, then call the resolver
    // ------------------------------------------------------------------

    /// Mirrors LibResolution.findUnvalidatedResolver: the deepest registry entry that sets a resolver wins.
    /// `exact` is true when the resolver was set on the name itself (not inherited from a parent).
    function findResolver(bytes memory name) public view returns (address resolver, bool exact) {
        string[] memory ls = DnsName.labels(name);
        IRegistryV2 reg = ROOT;
        for (uint256 i = ls.length; i > 0; i--) {
            address res = reg.getResolver(ls[i - 1]);
            if (res != address(0)) {
                resolver = res;
                exact = (i == 1);
            }
            address sub = reg.getSubregistry(ls[i - 1]);
            if (sub == address(0)) {
                // no deeper registry; deeper labels can only be served by the resolver found (wildcard)
                if (i > 1) exact = false;
                break;
            }
            reg = IRegistryV2(sub);
        }
    }

    function readViaRegistry(bytes memory name, bytes memory call)
        public
        view
        returns (Status status, bytes memory result, address resolver)
    {
        bool exact;
        (resolver, exact) = findResolver(name);
        if (resolver == address(0)) return (Status.NO_RESOLVER, "", address(0));
        bool extended;
        try IERC165(resolver).supportsInterface{gas: 30_000}(EXTENDED_RESOLVER_ID) returns (bool s) {
            extended = s;
        } catch {}
        bool ok;
        bytes memory ret;
        if (extended) {
            (ok, ret) = resolver.staticcall{gas: READ_GAS}(abi.encodeCall(IExtendedResolver.resolve, (name, call)));
            if (ok) ret = abi.decode(ret, (bytes));
        } else {
            if (!exact) return (Status.NO_RESOLVER, "", resolver); // wildcard needs ENSIP-10
            (ok, ret) = resolver.staticcall{gas: READ_GAS}(call);
        }
        if (!ok) return (_classify(ret), ret, resolver);
        return (ret.length == 0 ? Status.EMPTY : Status.OK, ret, resolver);
    }

    /// Walk the registry once, then make several reads on the same resolver (cheapest pattern for cash()).
    function readManyViaRegistry(bytes memory name, bytes[] memory calls)
        public
        view
        returns (Status[] memory st, bytes[] memory res, address resolver)
    {
        bool exact;
        (resolver, exact) = findResolver(name);
        st = new Status[](calls.length);
        res = new bytes[](calls.length);
        if (resolver == address(0)) {
            for (uint256 i; i < calls.length; i++) st[i] = Status.NO_RESOLVER;
            return (st, res, resolver);
        }
        bool extended;
        try IERC165(resolver).supportsInterface{gas: 30_000}(EXTENDED_RESOLVER_ID) returns (bool s) {
            extended = s;
        } catch {}
        for (uint256 i; i < calls.length; i++) {
            bool ok;
            bytes memory ret;
            if (extended) {
                (ok, ret) = resolver.staticcall{gas: READ_GAS}(abi.encodeCall(IExtendedResolver.resolve, (name, calls[i])));
                if (ok) ret = abi.decode(ret, (bytes));
            } else if (exact) {
                (ok, ret) = resolver.staticcall{gas: READ_GAS}(calls[i]);
            } else {
                st[i] = Status.NO_RESOLVER;
                continue;
            }
            st[i] = !ok ? _classify(ret) : (ret.length == 0 ? Status.EMPTY : Status.OK);
            res[i] = ret;
        }
    }

    // ------------------------------------------------------------------
    // Typed helpers (route A first, route B as fallback)
    // ------------------------------------------------------------------

    function _read(bytes memory name, bytes memory call) internal view returns (Status s, bytes memory r) {
        (s, r,) = readViaUR(name, call);
        if (s == Status.OK || s == Status.OFFCHAIN) return (s, r);
        (s, r,) = readViaRegistry(name, call);
    }

    function addrOf(bytes memory name) public view returns (Status s, address a) {
        bytes32 node = DnsName.namehash(name);
        bytes memory r;
        (s, r) = _read(name, abi.encodeWithSignature("addr(bytes32)", node));
        if (s == Status.OK) a = abi.decode(r, (address));
    }

    function textOf(bytes memory name, string memory key) public view returns (Status s, string memory v) {
        bytes32 node = DnsName.namehash(name);
        bytes memory r;
        (s, r) = _read(name, abi.encodeCall(IRecordProfiles.text, (node, key)));
        if (s == Status.OK) v = abi.decode(r, (string));
    }

    function dataOf(bytes memory name, string memory key) public view returns (Status s, bytes memory v) {
        bytes32 node = DnsName.namehash(name);
        bytes memory r;
        (s, r) = _read(name, abi.encodeCall(IRecordProfiles.data, (node, key)));
        if (s == Status.OK) v = abi.decode(r, (bytes));
    }

    function _classify(bytes memory err) internal pure returns (Status) {
        if (err.length >= 4 && bytes4(err) == OFFCHAIN_LOOKUP) return Status.OFFCHAIN;
        return Status.REVERTED;
    }
}
