// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {RukkaBase} from "../RukkaBase.sol";
import {Rukka} from "../../src/Rukka.sol";
import {IRukka} from "../../src/interfaces/IRukka.sol";
import {MockResolver} from "../mocks/MockEns.sol";
import {MockToken} from "../mocks/MockTokens.sol";
import {Test} from "forge-std/Test.sol";

/// Drives Rukka with random writes, agent writes, cashes (by listed and unlisted callers), stops, reclaims,
/// float moves, till stocking, ENS record changes and time. Keeps ghost books to compare against.
contract RukkaHandler is Test {
    Rukka internal rukka;
    MockResolver internal resolver;
    MockToken internal usdc;
    MockToken internal cusd;
    bytes internal payee;
    bytes32 internal payeeNode;
    bytes internal drawer;
    bytes32 internal policyHash;
    address internal alice;
    address internal owner;
    address internal scout;
    address internal payeeAgent;
    address[3] internal wallets;

    uint256 public cashCalls;
    mapping(uint256 id => uint256) public timesPaid;
    mapping(address wallet => uint256) public expectedReceived;
    uint256 public misdirected;

    constructor(
        Rukka rukka_,
        MockResolver resolver_,
        MockToken usdc_,
        MockToken cusd_,
        bytes memory payee_,
        bytes memory drawer_,
        bytes32 policyHash_,
        address[4] memory people,
        address[3] memory wallets_
    ) {
        rukka = rukka_;
        resolver = resolver_;
        usdc = usdc_;
        cusd = cusd_;
        payee = payee_;
        payeeNode = vm.ensNamehash("dukaan.eth");
        drawer = drawer_;
        policyHash = policyHash_;
        (alice, owner, scout, payeeAgent) = (people[0], people[1], people[2], people[3]);
        wallets = wallets_;
    }

    function write(uint256 amount, uint256 delay, uint256 life) external {
        amount = bound(amount, 1, 20e6);
        uint64 from = uint64(block.timestamp + bound(delay, 0, 3 days));
        vm.prank(alice);
        rukka.write(payee, address(usdc), amount, from, from + uint64(bound(life, 0, 5 days)), 0);
    }

    function writeAs(uint256 amount, uint256 delay) external {
        amount = bound(amount, 1, 2e6);
        uint64 from = uint64(block.timestamp + 900 + bound(delay, 0, 2 days));
        vm.prank(scout);
        try rukka.writeAs(drawer, owner, policyHash, payee, amount, from, from + 3 days, 0) {} catch {}
    }

    function cash(uint256 idSeed, bool listed, bool usePreference) external {
        uint256 count = rukka.chequeCount();
        if (count == 0) return;
        uint256 id = bound(idSeed, 1, count);
        address caller = listed ? payeeAgent : alice;
        (bytes4 refusal,, address tokenOut, uint256 idx) = rukka.quoteCash(id, caller);
        uint256 amount = rukka.getCheque(id).amount;
        address expected = resolver.addr(payeeNode);
        uint256[3] memory before = _balances();

        cashCalls++;
        vm.prank(caller);
        try rukka.cash(id, usePreference ? idx : type(uint256).max) {
            timesPaid[id]++;
            expectedReceived[expected] += amount;
            if (refusal != bytes4(0)) misdirected++;
            uint256[3] memory afterwards = _balances();
            for (uint256 i; i < 3; i++) {
                uint256 gained = afterwards[i] - before[i];
                if (wallets[i] == expected ? gained != amount : gained != 0) misdirected++;
            }
            if (tokenOut == address(0)) misdirected++;
        } catch {}
    }

    function stop(uint256 idSeed, bool asOwner) external {
        uint256 count = rukka.chequeCount();
        if (count == 0) return;
        uint256 id = bound(idSeed, 1, count);
        vm.prank(asOwner ? owner : alice);
        try rukka.stop(id) {} catch {}
    }

    function reclaim(uint256 idSeed, bool asOwner) external {
        uint256 count = rukka.chequeCount();
        if (count == 0) return;
        uint256 id = bound(idSeed, 1, count);
        vm.prank(asOwner ? owner : alice);
        try rukka.reclaim(id) {} catch {}
    }

    function fund(uint256 amount) external {
        vm.prank(owner);
        rukka.fund(drawer, address(usdc), bound(amount, 1, 50e6));
    }

    function defund(uint256 amount) external {
        uint256 have = rukka.floatOf(payeeNodeOfDrawer(), owner, address(usdc));
        if (have == 0) return;
        vm.prank(owner);
        rukka.defund(drawer, address(usdc), bound(amount, 1, have));
    }

    function stockTill(uint256 amount) external {
        vm.prank(alice);
        rukka.stockTill(address(cusd), bound(amount, 1, 20e6));
    }

    function moveAddress(uint256 which) external {
        resolver.setAddr(payeeNode, wallets[bound(which, 0, 2)]);
    }

    function setPreference(bool on) external {
        bytes memory rec = on
            ? bytes.concat(
                abi.encodePacked(hex"0001000003aa36a714", address(cusd)),
                abi.encodePacked(hex"0001000003aa36a714", address(usdc))
            )
            : bytes("");
        resolver.setData(payeeNode, "payment-preference", rec);
    }

    function warp(uint256 dt) external {
        vm.warp(block.timestamp + bound(dt, 1, 1 days));
    }

    function payeeNodeOfDrawer() public pure returns (bytes32) {
        return vm.ensNamehash("scout-1.rukka.eth");
    }

    function _balances() internal view returns (uint256[3] memory b) {
        for (uint256 i; i < 3; i++) b[i] = usdc.balanceOf(wallets[i]) + cusd.balanceOf(wallets[i]);
    }
}

contract RukkaInvariantTest is RukkaBase {
    RukkaHandler internal handler;
    address[3] internal wallets;

    function setUp() public override {
        super.setUp();
        wallets = [payeeWallet, makeAddr("wallet2"), makeAddr("wallet3")];
        handler = new RukkaHandler(
            rukka,
            resolver,
            usdc,
            cusd,
            payee,
            drawer,
            policyHash(scoutPolicy),
            [alice, owner, scout, payeeAgent],
            wallets
        );
        usdc.mint(alice, 1_000_000e6);
        cusd.mint(alice, 1_000_000e6);
        usdc.mint(owner, 1_000_000e6);
        targetContract(address(handler));
    }

    /// The contract holds at least what it owes: open cheques + floats + till, per token.
    function invariant_solvent() public view {
        uint256 owedUsdc = rukka.floatOf(drawerNode, owner, address(usdc)) + rukka.till(address(usdc));
        uint256 owedCusd = rukka.till(address(cusd));
        for (uint256 id = 1; id <= rukka.chequeCount(); id++) {
            IRukka.Cheque memory c = rukka.getCheque(id);
            if (c.status == IRukka.Status.Open) {
                if (c.token == address(usdc)) owedUsdc += c.amount;
                else owedCusd += c.amount;
            }
        }
        assertEq(usdc.balanceOf(address(rukka)), owedUsdc, "usdc books");
        assertEq(cusd.balanceOf(address(rukka)), owedCusd, "cusd books");
    }

    /// A cheque pays at most once, and only a Cashed cheque has paid.
    function invariant_paysAtMostOnce() public view {
        for (uint256 id = 1; id <= rukka.chequeCount(); id++) {
            uint256 paid = handler.timesPaid(id);
            assertLe(paid, 1);
            assertEq(paid == 1, rukka.getCheque(id).status == IRukka.Status.Cashed);
        }
    }

    /// Only the address the payee name resolved to at cash time ever receives, and exactly the cheque amount.
    function invariant_onlyTheNamesAddressReceives() public view {
        assertEq(handler.misdirected(), 0);
        for (uint256 i; i < 3; i++) {
            assertEq(
                usdc.balanceOf(wallets[i]) + cusd.balanceOf(wallets[i]), handler.expectedReceived(wallets[i])
            );
        }
        assertEq(usdc.balanceOf(payeeAgent) + cusd.balanceOf(payeeAgent), 0);
    }
}
