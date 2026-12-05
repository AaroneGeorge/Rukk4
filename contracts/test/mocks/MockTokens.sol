// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IRukka} from "../../src/interfaces/IRukka.sol";

contract MockToken is ERC20 {
    uint8 internal immutable _decimals;

    constructor(string memory symbol, uint8 decimals_) ERC20(symbol, symbol) {
        _decimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Keeps 1% of every transfer.
contract FeeToken is MockToken {
    constructor() MockToken("FEE", 6) {}

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0xFEE), fee);
            value -= fee;
        }
        super._update(from, to, value);
    }
}

/// On every transfer out of Rukka, calls back into Rukka with `reentry` and records the revert data.
contract EvilToken is MockToken {
    address public rukka;
    bytes public reentry;
    bytes public lastRevert;
    bool public reentered;

    constructor() MockToken("EVIL", 6) {}

    function arm(address rukka_, bytes calldata call) external {
        rukka = rukka_;
        reentry = call;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (from == rukka && rukka != address(0) && reentry.length != 0 && !reentered) {
            reentered = true;
            (bool ok, bytes memory ret) = rukka.call(reentry);
            if (ok) revert("reentry succeeded");
            lastRevert = ret;
        }
    }
}

/// An ERC-1271 smart account owned by one key. It can also cash cheques.
contract Mock1271Account {
    address public owner;

    constructor(address o) {
        owner = o;
    }

    function isValidSignature(bytes32 h, bytes calldata sig) external view returns (bytes4) {
        if (sig.length != 65) return 0xffffffff;
        (bytes32 r, bytes32 s) = abi.decode(sig[:64], (bytes32, bytes32));
        return ecrecover(h, uint8(sig[64]), r, s) == owner ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }

    function cash(IRukka rukka, uint256 id, uint256 prefIndex) external {
        rukka.cash(id, prefIndex);
    }
}
