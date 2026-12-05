// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {EnsReader, DnsName} from "./EnsReader.sol";
import {Ensip28, Ensip31} from "./EnsipLib.sol";

interface IERC20Min {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// Spike pattern (not the product): the "read ENS at cash time" core of the Chequebook.
/// A cheque holds a namehash and an amount, never an address. At cash time:
///   1. caller passes the DNS-encoded name; contract checks namehash(name) == cheque.node
///   2. walk the ENSv2 registry once, read 4 records from the name's resolver
///   3. msg.sender must be listed in accounts[11155111] with a valid ENSIP-28 consent proof
///   4. pick the coin from payment-preference (ENSIP-31) among tokens this book holds
///   5. pay addr(60) of the name
contract CashPattern is EnsReader {
    struct Cheque {
        bytes32 node;
        uint96 amount; // in the token's smallest unit (all accepted tokens here are 6-decimal USD tokens)
        bool cashed;
    }

    uint256 public constant CHAIN = 11155111;
    address[] public accepted; // tokens the book holds, in our own order of fallback
    Cheque[] public cheques;

    error NameMismatch();
    error NotReadableOnChain(uint8 record, Status status);
    error NotConsentedAccount(Ensip28.Result result);
    error NoPayAddress();
    error AlreadyCashed();

    event Written(uint256 indexed id, bytes32 indexed node, uint256 amount);
    event Cashed(uint256 indexed id, bytes32 indexed node, address indexed casher, address payTo, address token, uint256 entryIndex);

    constructor(address ur, address root, address[] memory tokens) EnsReader(ur, root) {
        accepted = tokens;
    }

    function write(bytes32 node, uint96 amount) external returns (uint256 id) {
        // spike: funding is assumed pre-deposited; the product escrows per cheque
        id = cheques.length;
        cheques.push(Cheque(node, amount, false));
        emit Written(id, node, amount);
    }

    /// @param name DNS-encoded payee name. @param hint ENSIP-31 entry index, or type(uint256).max to auto-pick.
    function cash(uint256 id, bytes calldata name, uint256 hint) external {
        Cheque storage c = cheques[id];
        if (c.cashed) revert AlreadyCashed();
        bytes32 node = DnsName.namehash(name);
        if (node != c.node) revert NameMismatch();

        address payTo = _checkAndResolve(name, node);
        (bool found, address token, uint256 idx) = _pick(_pref, hint);
        delete _pref;
        if (!found) (token, idx) = (accepted[0], type(uint256).max);

        c.cashed = true;
        require(IERC20Min(token).transfer(payTo, c.amount), "transfer");
        emit Cashed(id, node, msg.sender, payTo, token, idx);
    }

    bytes internal _pref; // scratch (spike only; avoids stack-too-deep without via-ir)

    function _checkAndResolve(bytes calldata name, bytes32 node) internal returns (address payTo) {
        bytes[] memory calls = new bytes[](4);
        calls[0] = abi.encodeWithSignature("addr(bytes32)", node);
        calls[1] = abi.encodeWithSignature("data(bytes32,string)", node, Ensip28.listKey(CHAIN));
        calls[2] = abi.encodeWithSignature("data(bytes32,string)", node, Ensip28.proofKey(CHAIN, msg.sender));
        calls[3] = abi.encodeWithSignature("data(bytes32,string)", node, "payment-preference");
        (Status[] memory st, bytes[] memory res,) = readManyViaRegistry(name, calls);
        for (uint8 i; i < 4; i++) {
            if (st[i] != Status.OK) revert NotReadableOnChain(i, st[i]);
        }
        // who may cash: a listed account with a valid consent proof
        if (!Ensip28.isListed(abi.decode(res[1], (bytes)), msg.sender)) {
            revert NotConsentedAccount(Ensip28.Result.EMPTY_RECORD);
        }
        Ensip28.Result r = Ensip28.verify(node, CHAIN, msg.sender, abi.decode(res[2], (bytes)), CHAIN);
        if (r != Ensip28.Result.VALID) revert NotConsentedAccount(r);
        // where the money goes: the name's address record
        payTo = abi.decode(res[0], (address));
        if (payTo == address(0)) revert NoPayAddress();
        _pref = abi.decode(res[3], (bytes));
    }

    function _pick(bytes memory pref, uint256 hint) internal view returns (bool, address, uint256) {
        // malformed record => ignore it entirely (ENSIP-31), never revert the cash
        try this.pickExternal(pref, hint) returns (bool f, address t, uint256 i) {
            return (f, t, i);
        } catch {
            return (false, address(0), 0);
        }
    }

    function pickExternal(bytes memory pref, uint256 hint) external view returns (bool, address, uint256) {
        return Ensip31.pickToken(pref, CHAIN, accepted, hint);
    }
}
