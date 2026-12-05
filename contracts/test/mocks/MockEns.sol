// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {DnsName} from "../../src/lib/DnsName.sol";

/// Stores records per node; answers the three profiles Rukka reads.
contract MockResolver {
    mapping(bytes32 => address) public addr60;
    mapping(bytes32 => mapping(uint256 => bytes)) internal _coinAddr;
    mapping(bytes32 => mapping(bytes32 => bytes)) internal _data;

    function setAddr(bytes32 node, address a) external {
        addr60[node] = a;
    }

    function setCoinAddr(bytes32 node, uint256 coinType, bytes calldata a) external {
        _coinAddr[node][coinType] = a;
    }

    function setData(bytes32 node, string calldata key, bytes calldata value) external {
        _data[node][keccak256(bytes(key))] = value;
    }

    function addr(bytes32 node) external view returns (address) {
        return addr60[node];
    }

    function addr(bytes32 node, uint256 coinType) external view returns (bytes memory) {
        return _coinAddr[node][coinType];
    }

    function data(bytes32 node, string calldata key) external view returns (bytes memory) {
        return _data[node][keccak256(bytes(key))];
    }
}

/// A resolver that misbehaves on every call.
contract HostileResolver {
    enum Mode {
        Revert,
        BurnGas,
        Garbage,
        HugeBlob,
        Offchain,
        BadOffset
    }

    error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData);

    Mode public mode;

    constructor(Mode m) {
        mode = m;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        Mode m = mode;
        if (m == Mode.Revert) revert("no");
        if (m == Mode.BurnGas) {
            uint256 x;
            while (true) x++;
        }
        if (m == Mode.Garbage) return hex"deadbeef01";
        if (m == Mode.HugeBlob) return abi.encode(new bytes(100_000));
        if (m == Mode.Offchain) {
            revert OffchainLookup(address(this), new string[](1), msg.data, bytes4(0x12345678), "");
        }
        // claims a bytes value at an offset past the end
        return abi.encode(uint256(32), uint256(10_000));
    }
}

/// Mirrors the Universal Resolver's shape: resolve(dnsName, call) -> (answer, resolver).
/// Resolver reverts bubble up, as OffchainLookup and ResolverError do on the real one.
contract MockUniversalResolver {
    error ResolverNotFound(bytes name);

    mapping(bytes32 => address) public resolverOf;
    bool public returnGarbage;

    function setResolver(bytes32 node, address resolver) external {
        resolverOf[node] = resolver;
    }

    function setReturnGarbage(bool on) external {
        returnGarbage = on;
    }

    function resolve(bytes calldata name, bytes calldata call) external view returns (bytes memory, address) {
        address resolver = resolverOf[DnsName.namehash(name)];
        if (resolver == address(0)) revert ResolverNotFound(name);
        (bool ok, bytes memory ret) = resolver.staticcall(call);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        if (returnGarbage) {
            assembly {
                mstore(0, 0x40)
                return(0, 31)
            }
        }
        return (ret, resolver);
    }
}
