// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {RukkaBase} from "../RukkaBase.sol";
import {Rukka} from "../../src/Rukka.sol";
import {IRukka, IRukkaErrors} from "../../src/interfaces/IRukka.sol";
import {HostileResolver} from "../mocks/MockEns.sol";
import {DnsName} from "../../src/lib/DnsName.sol";
import {OwnedAccounts} from "../../src/lib/OwnedAccounts.sol";
import {EvilToken} from "../mocks/MockTokens.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/// One test per row of the attack table (PLAN section 4) that Foundry can show offline.
/// Each test is the attack itself: it must be refused with exactly the error the table names.
contract AttacksTest is RukkaBase {
    function test_attack_01_noFunctionTakesAPayeeAddress() public pure {
        // The full signatures: the only address inputs are the token (write) and the float's funder (writeAs).
        assertEq(Rukka.write.selector, bytes4(keccak256("write(bytes,address,uint256,uint64,uint64,bytes32)")));
        assertEq(
            Rukka.writeAs.selector,
            bytes4(keccak256("writeAs(bytes,address,bytes32,bytes,uint256,uint64,uint64,bytes32)"))
        );
        assertEq(Rukka.cash.selector, bytes4(keccak256("cash(uint256,uint256)")));
    }

    function test_attack_02_wrongAccountCashes() public {
        uint256 id = writeNow(5 * USD);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotAListedAccount.selector, attacker));
        cashAs(attacker, id, NONE);
        // the payee's own wallet is not a listed account either: the address record is not a key to cash
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotAListedAccount.selector, payeeWallet));
        cashAs(payeeWallet, id, NONE);
        assertEq(usdc.balanceOf(attacker), 0);
    }

    function test_attack_03_listedWithoutProof() public {
        addToList(payeeNode, attacker);
        uint256 id = writeNow(USD);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentMissing.selector, attacker));
        cashAs(attacker, id, NONE);
    }

    function test_attack_04_forgedConsent() public {
        uint256 exp = block.timestamp + 30 days;
        addToList(payeeNode, attacker);
        setProof(payeeNode, attacker, exp, consentSig(payeeNode, attacker, payeeAgentKey, exp, SEPOLIA));
        uint256 id = writeNow(USD);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, attacker));
        cashAs(attacker, id, NONE);

        // garbage proof bytes, an empty signature, and a high-s twin of a real signature
        setProof(payeeNode, attacker, exp, "");
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, attacker));
        cashAs(attacker, id, NONE);
        resolver.setData(payeeNode, OwnedAccounts.proofKey(SEPOLIA, attacker), hex"01");
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, attacker));
        cashAs(attacker, id, NONE);
        bytes memory real = consentSig(payeeNode, attacker, attackerKey, exp, SEPOLIA);
        setProof(payeeNode, attacker, exp, _highS(real));
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, attacker));
        cashAs(attacker, id, NONE);
    }

    function test_attack_05_consentReplayedFromAnotherNameOrChain() public {
        uint256 exp = block.timestamp + 30 days;
        addToList(payeeNode, attacker);
        // the attacker's real consent for its own name, copied onto the payee name
        setProof(payeeNode, attacker, exp, consentSig(drawerNode, attacker, attackerKey, exp, SEPOLIA));
        uint256 id = writeNow(USD);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, attacker));
        cashAs(attacker, id, NONE);
        // a consent for this name signed on mainnet
        setProof(payeeNode, attacker, exp, consentSig(payeeNode, attacker, attackerKey, exp, 1));
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, attacker));
        cashAs(attacker, id, NONE);
        // a consent signed for another expiry than the one the record claims
        setProof(payeeNode, attacker, exp + 1, consentSig(payeeNode, attacker, attackerKey, exp, SEPOLIA));
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, attacker));
        cashAs(attacker, id, NONE);
    }

    function test_attack_06_consentExpiredOrTooLong() public {
        uint256 id = writePersonal(USD, uint64(block.timestamp), uint64(block.timestamp + 60 days));
        uint256 exp = block.timestamp + 30 days;
        vm.warp(exp);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentExpired.selector, exp));
        cashAs(payeeAgent, id, NONE);

        uint256 far = block.timestamp + 730 days + 1;
        setProof(payeeNode, payeeAgent, far, consentSig(payeeNode, payeeAgent, payeeAgentKey, far, SEPOLIA));
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, payeeAgent));
        cashAs(payeeAgent, id, NONE);

        setProof(payeeNode, payeeAgent, 0, consentSig(payeeNode, payeeAgent, payeeAgentKey, 0, SEPOLIA));
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, payeeAgent));
        cashAs(payeeAgent, id, NONE);

        uint256 edge = block.timestamp + 730 days;
        setProof(payeeNode, payeeAgent, edge, consentSig(payeeNode, payeeAgent, payeeAgentKey, edge, SEPOLIA));
        cashAs(payeeAgent, id, NONE);
    }

    function test_attack_07_cashAfterStop() public {
        uint64 from = uint64(block.timestamp + 1 days);
        uint256 id = writePersonal(USD, from, from + 1 days);
        vm.prank(alice);
        rukka.stop(id);
        vm.warp(from);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ChequeStopped.selector, id));
        cashAs(payeeAgent, id, NONE);
    }

    function test_attack_08_doubleCash() public {
        uint256 id = writeNow(USD);
        writeNow(USD);
        cashAs(payeeAgent, id, NONE);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.AlreadyCashed.selector, id));
        cashAs(payeeAgent, id, NONE);
        assertEq(usdc.balanceOf(payeeWallet), USD);
    }

    function test_attack_09_cashStaleCheque() public {
        uint64 from = uint64(block.timestamp);
        uint256 id = writePersonal(USD, from, from + 1 days);
        vm.warp(from + 1 days + 1);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ChequeStale.selector, from + 1 days));
        cashAs(payeeAgent, id, NONE);
        vm.prank(alice);
        rukka.reclaim(id);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ChequeReclaimed.selector, id));
        cashAs(payeeAgent, id, NONE);
    }

    function test_attack_10_earlyCash() public {
        uint64 from = uint64(block.timestamp + 1 days);
        uint256 id = writePersonal(USD, from, from + 1 days);
        vm.warp(from - 1);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotYetPayable.selector, from));
        cashAs(payeeAgent, id, NONE);
    }

    function test_attack_11_wrongOrOutdatedPolicyHash() public {
        uint64 from = uint64(block.timestamp + 900);
        bytes32 current = policyHash(scoutPolicy);
        IRukka.Policy memory looser = IRukka.Policy(address(usdc), uint128(100 * USD), uint128(1000 * USD), 0);
        vm.prank(scout);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.PolicyMismatch.selector, current, policyHash(looser)));
        rukka.writeAs(drawer, owner, policyHash(looser), payee, 50 * USD, from, from + 1 days, 0);

        // the owner tightens the policy; the agent still presents yesterday's hash
        IRukka.Policy memory tighter = IRukka.Policy(address(usdc), uint128(USD), uint128(10 * USD), 900);
        setPolicy(drawerNode, tighter);
        vm.prank(scout);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.PolicyMismatch.selector, policyHash(tighter), current));
        rukka.writeAs(drawer, owner, current, payee, 2 * USD, from, from + 1 days, 0);
    }

    function test_attack_13_overChequeCapOrDailyTotal() public {
        uint64 from = uint64(block.timestamp + 900);
        bytes32 h = policyHash(scoutPolicy);
        vm.prank(scout);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.OverChequeCap.selector, 2 * USD + 1, 2 * USD));
        rukka.writeAs(drawer, owner, h, payee, 2 * USD + 1, from, from + 1 days, 0);

        vm.prank(owner);
        rukka.fund(drawer, address(usdc), 100 * USD);
        for (uint256 i; i < 15; i++) {
            writeAgent(2 * USD, from);
        }
        vm.prank(scout);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.OverDailyCap.selector, 31 * USD, 30 * USD));
        rukka.writeAs(drawer, owner, h, payee, USD, from, from + 1 days, 0);

        // stopping a cheque does not give the day's allowance back
        vm.prank(owner);
        rukka.stop(1);
        vm.prank(scout);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.OverDailyCap.selector, 31 * USD, 30 * USD));
        rukka.writeAs(drawer, owner, h, payee, USD, from, from + 1 days, 0);

        vm.warp(block.timestamp + 1 days);
        writeAgent(2 * USD, uint64(block.timestamp + 900));
    }

    function test_attack_14_scoutWritesWithoutStopWindow() public {
        uint64 nowish = uint64(block.timestamp);
        vm.prank(scout);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.StopWindowTooShort.selector, nowish + 899, nowish + 900));
        rukka.writeAs(drawer, owner, policyHash(scoutPolicy), payee, USD, nowish + 899, nowish + 1 days, 0);
    }

    function test_attack_17_offchainName() public {
        bytes memory name = dns("offchaindemo.eth");
        ur.setResolver(vm.ensNamehash("offchaindemo.eth"), address(new HostileResolver(HostileResolver.Mode.Offchain)));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NameNotReadableOnChain.selector, name));
        rukka.write(name, address(usdc), USD, uint64(block.timestamp), uint64(block.timestamp + 1 days), 0);

        bytes memory unknown = dns("nobody-registered-this.eth");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NameNotReadableOnChain.selector, unknown));
        rukka.write(unknown, address(usdc), USD, uint64(block.timestamp), uint64(block.timestamp + 1 days), 0);
    }

    function test_attack_18_maliciousResolver() public {
        for (uint8 m; m <= uint8(HostileResolver.Mode.BadOffset); m++) {
            bytes memory name = dns(string.concat("hostile", vm.toString(m), ".eth"));
            ur.setResolver(DnsName.namehash(name), address(new HostileResolver(HostileResolver.Mode(m))));
            vm.prank(alice);
            uint256 g = gasleft();
            vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NameNotReadableOnChain.selector, name));
            rukka.write(name, address(usdc), USD, uint64(block.timestamp), uint64(block.timestamp + 1 days), 0);
            assertLt(g - gasleft(), 1_300_000, "bounded gas");
        }

        // a resolver that turns hostile after the cheque is written: refused, and the drawer still gets it back
        uint64 from = uint64(block.timestamp);
        uint256 id = writePersonal(USD, from, from + 1 days);
        ur.setResolver(payeeNode, address(new HostileResolver(HostileResolver.Mode.BurnGas)));
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NameNotReadableOnChain.selector, payee));
        cashAs(payeeAgent, id, NONE);
        vm.warp(from + 1 days + 1);
        vm.prank(alice);
        rukka.reclaim(id);

        // the Universal Resolver itself answering with malformed ABI
        register(payee);
        ur.setReturnGarbage(true);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NameNotReadableOnChain.selector, payee));
        rukka.write(payee, address(usdc), USD, uint64(block.timestamp), uint64(block.timestamp + 1 days), 0);
    }

    function test_attack_18_tooLittleGasCannotFakeAFailedRead() public {
        // A caller starving the reads must not turn "name unreadable" into another path; the call just fails.
        uint256 id = writeNow(USD);
        vm.prank(payeeAgent);
        (bool ok, bytes memory ret) = address(rukka).call{gas: 150_000}(abi.encodeCall(rukka.cash, (id, NONE)));
        assertFalse(ok);
        assertEq(ret.length, 0);
        assertEq(uint8(rukka.getCheque(id).status), uint8(IRukka.Status.Open));
    }

    function test_attack_19_nameChangedAfterWriting() public {
        uint64 from = uint64(block.timestamp + 1 days);
        uint256 id = writePersonal(5 * USD, from, from + 7 days);
        address newWallet = makeAddr("newWallet");
        (address newAgent, uint256 newAgentKey) = makeAddrAndKey("newAgent");
        resolver.setAddr(payeeNode, newWallet);
        setList(payeeNode, new address[](0));
        listWithConsent(payeeNode, newAgent, newAgentKey, block.timestamp + 30 days);
        vm.warp(from);

        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotAListedAccount.selector, payeeAgent));
        cashAs(payeeAgent, id, NONE);
        cashAs(newAgent, id, NONE);
        assertEq(usdc.balanceOf(newWallet), 5 * USD);
        assertEq(usdc.balanceOf(payeeWallet), 0);
    }

    function test_attack_20_preferenceIndexForACoinNotHeld() public {
        // Hedera native, Sepolia native, a Sepolia token we do not hold, then our token
        setPreference(
            payeeNode,
            bytes.concat(
                hex"00010000020128000001000003aa36a700", sepoliaToken(address(0xBEEF)), sepoliaToken(address(usdc))
            )
        );
        uint256 id = writeNow(USD);
        for (uint256 i; i < 3; i++) {
            vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.CoinNotHeld.selector, i));
            cashAs(payeeAgent, id, i);
        }
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.CoinNotHeld.selector, 9));
        cashAs(payeeAgent, id, 9);
        // other tender with an empty till is not held either
        setPreference(payeeNode, sepoliaToken(address(cusd)));
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.CoinNotHeld.selector, 0));
        cashAs(payeeAgent, id, 0);
        cashAs(payeeAgent, id, NONE);
    }

    function test_attack_21_laterEntryOrSkippedPreference() public {
        vm.prank(alice);
        rukka.stockTill(address(cusd), 10 * USD);
        setPreference(payeeNode, bytes.concat(sepoliaToken(address(cusd)), sepoliaToken(address(usdc))));
        uint256 id = writeNow(USD);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotEarliestPreference.selector, 1, 0));
        cashAs(payeeAgent, id, 1);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.PreferenceIgnored.selector, 0));
        cashAs(payeeAgent, id, NONE);
        cashAs(payeeAgent, id, 0);
        assertEq(cusd.balanceOf(payeeWallet), USD);
    }

    function test_attack_22_malformedPreferenceWithAnIndex() public {
        setPreference(payeeNode, bytes.concat(sepoliaToken(address(usdc)), hex"000100"));
        uint256 id = writeNow(USD);
        vm.expectRevert(IRukkaErrors.PreferenceMalformed.selector);
        cashAs(payeeAgent, id, 0);
        cashAs(payeeAgent, id, NONE);
        assertEq(usdc.balanceOf(payeeWallet), USD);

        bytes[4] memory bad =
            [bytes(hex"0002000003aa36a700"), hex"0001000000", hex"00010000", hex"0001000003aa36a7140102"];
        for (uint256 i; i < bad.length; i++) {
            setPreference(payeeNode, bad[i]);
            id = writeNow(USD);
            vm.expectRevert(IRukkaErrors.PreferenceMalformed.selector);
            cashAs(payeeAgent, id, 0);
        }
    }

    function test_attack_23_reentrancyThroughAMaliciousToken() public {
        bytes4 guard = ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector;
        uint64 t = uint64(block.timestamp);

        // the token pays out, then calls cash again for the same cheque
        EvilToken evil = new EvilToken();
        evil.mint(alice, 10 * USD);
        vm.startPrank(alice);
        evil.approve(address(rukka), type(uint256).max);
        uint256 id = rukka.write(payee, address(evil), USD, t, t + 1 days, 0);
        vm.stopPrank();
        evil.arm(address(rukka), abi.encodeCall(rukka.cash, (id, NONE)));
        cashAs(payeeAgent, id, NONE);
        assertEq(bytes4(evil.lastRevert()), guard);
        assertEq(evil.balanceOf(payeeWallet), USD);
        assertEq(evil.balanceOf(address(rukka)), 0);

        // the token refunds a stop, then calls stop again for the same cheque
        EvilToken evil2 = new EvilToken();
        evil2.mint(alice, 10 * USD);
        vm.startPrank(alice);
        evil2.approve(address(rukka), type(uint256).max);
        uint256 stopped = rukka.write(payee, address(evil2), USD, t + 1 days, t + 2 days, 0);
        evil2.arm(address(rukka), abi.encodeCall(rukka.stop, (stopped)));
        rukka.stop(stopped);
        vm.stopPrank();
        assertEq(bytes4(evil2.lastRevert()), guard);
        assertEq(evil2.balanceOf(alice), 10 * USD);
    }

    function test_attack_24_frontRunACash() public {
        uint256 id = writeNow(USD);
        address bot = makeAddr("mevBot");
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotAListedAccount.selector, bot));
        cashAs(bot, id, NONE);

        // a second listed account racing the first still pays the name, never itself
        (address copycat, uint256 copycatKey) = makeAddrAndKey("copycat");
        listWithConsent(payeeNode, copycat, copycatKey, block.timestamp + 30 days);
        cashAs(copycat, id, NONE);
        assertEq(usdc.balanceOf(copycat), 0);
        assertEq(usdc.balanceOf(payeeWallet), USD);
    }

    function test_attack_25_drawerStopsAfterTheDate() public {
        uint64 from = uint64(block.timestamp + 1 hours);
        uint256 id = writePersonal(USD, from, from + 1 days);
        vm.warp(from);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.TooLateToStop.selector, from));
        rukka.stop(id);
        cashAs(payeeAgent, id, NONE);
    }

    function test_attack_26_strangerStopsOrReclaims() public {
        uint64 from = uint64(block.timestamp + 1 hours);
        uint256 id = writePersonal(USD, from, from + 1 days);
        vm.startPrank(attacker);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotTheDrawer.selector, attacker));
        rukka.stop(id);
        vm.warp(from + 1 days + 1);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotTheDrawer.selector, attacker));
        rukka.reclaim(id);
        vm.stopPrank();

        uint64 later = uint64(block.timestamp);
        uint256 fresh = writePersonal(USD, later, later + 1 days);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotStaleYet.selector, later + 1 days));
        rukka.reclaim(fresh);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NoSuchCheque.selector, 99));
        rukka.stop(99);
    }

    function test_attack_28_deskAbuseHitsTheDailyCap() public {
        // the cashier's policy: 2 per cheque, 60 a day, cashable at once
        bytes memory cashierName = dns("cashier.rukka.eth");
        bytes32 cashierNode = vm.ensNamehash("cashier.rukka.eth");
        (address cashier, uint256 cashierKey) = makeAddrAndKey("cashier");
        register(cashierName);
        listWithConsent(cashierNode, cashier, cashierKey, block.timestamp + 30 days);
        IRukka.Policy memory desk = IRukka.Policy(address(usdc), uint128(2 * USD), uint128(60 * USD), 0);
        setPolicy(cashierNode, desk);
        vm.prank(owner);
        rukka.fund(cashierName, address(usdc), 100 * USD);

        uint64 t = uint64(block.timestamp);
        for (uint256 i; i < 60; i++) {
            vm.prank(cashier);
            rukka.writeAs(cashierName, owner, policyHash(desk), payee, USD, t, t + 7 days, bytes32(i));
        }
        vm.prank(cashier);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.OverDailyCap.selector, 61 * USD, 60 * USD));
        rukka.writeAs(cashierName, owner, policyHash(desk), payee, USD, t, t + 7 days, bytes32(0));
        assertEq(rukka.floatOf(cashierNode, owner, address(usdc)), 40 * USD);
    }

    function _highS(bytes memory sig) internal pure returns (bytes memory) {
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
        return abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
    }
}
