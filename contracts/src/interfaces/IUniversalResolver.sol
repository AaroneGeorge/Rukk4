// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IUniversalResolver {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address);
}

interface IRecordProfiles {
    function addr(bytes32 node) external view returns (address);
    function addr(bytes32 node, uint256 coinType) external view returns (bytes memory);
    function data(bytes32 node, string calldata key) external view returns (bytes memory);
}
