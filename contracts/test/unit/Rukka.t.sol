// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {RukkaBase} from "../RukkaBase.sol";
import {Rukka} from "../../src/Rukka.sol";
import {IRukka, IRukkaErrors} from "../../src/interfaces/IRukka.sol";
import {OwnedAccounts} from "../../src/lib/OwnedAccounts.sol";
import {MockToken, FeeToken, Mock1271Account} from "../mocks/MockTokens.sol";

contract RukkaUnitTest is RukkaBase {
    // ---- deployment

    function test_consentDomainSeparatorMatchesSpecOnSepolia() public view {
        assertEq(rukka.CONSENT_DOMAIN_SEPARATOR(), 0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6);
        assertEq(OwnedAccounts.CONSENT_TYPEHASH, 0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d);
    }

    function test_constructorRecordsTender() public view {
        address[] memory t = rukka.tender();
        assertEq(t.length, 2);
        assertEq(t[0], address(usdc));
        assertEq(t[1], address(cusd));
        assertTrue(rukka.isTender(address(usdc)));
        assertFalse(rukka.isTender(address(0xBEEF)));
        assertEq(rukka.UNIVERSAL_RESOLVER(), address(ur));
        assertEq(rukka.NO_PREFERENCE(), type(uint256).max);
    }

    function test_constructorRefusesBadTender() public {
        MockToken dai = new MockToken("DAI", 18);
        address[] memory t = new address[](2);
        t[0] = address(usdc);
        t[1] = address(dai);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotTender.selector, address(dai)));
        new Rukka(address(ur), t);

        t[1] = address(usdc);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotTender.selector, address(usdc)));
        new Rukka(address(ur), t);

        t[1] = address(0);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotTender.selector, address(0)));
        new Rukka(address(ur), t);
    }

    // ---- names

    function test_namehashMatchesEns() public {
        string[5] memory names =
            ["eth", "dukaan.eth", "scout-1.rukka.eth", "research.acevikings.lookout.eth", "a.b.c.d.e"];
        for (uint256 i; i < names.length; i++) {
            register(dns(names[i]));
            resolver.setAddr(vm.ensNamehash(names[i]), payeeWallet);
            (bool readable,, address payTo,,,) = rukka.inspect(dns(names[i]));
            assertTrue(readable, names[i]);
            assertEq(payTo, payeeWallet, names[i]);
        }
    }

    function test_malformedNamesRefused() public {
        bytes[7] memory bad = [
            bytes(""), hex"00", hex"03657468", hex"0565746800", hex"0365746800ff", hex"03657468000000", hex"0003657468"
        ];
        for (uint256 i; i < bad.length; i++) {
            vm.expectRevert(IRukkaErrors.NameMalformed.selector);
            rukka.consentOf(bad[i], alice);
        }
        bytes memory long = new bytes(256);
        for (uint256 i; i < 255; i += 64) {
            long[i] = bytes1(uint8(63));
        }
        vm.expectRevert(IRukkaErrors.NameMalformed.selector);
        rukka.consentOf(long, alice);
    }

    function testFuzz_namehashOfOneLabel(uint8 len, bytes32 seed) public {
        len = uint8(bound(len, 1, 60));
        bytes memory label = new bytes(len);
        for (uint256 i; i < len; i++) {
            label[i] = bytes1(uint8(97 + uint8(seed[i % 32]) % 26));
        }
        bytes memory name = bytes.concat(bytes1(len), label, hex"0365746800");
        register(name);
        bytes32 node = keccak256(abi.encodePacked(vm.ensNamehash("eth"), keccak256(label)));
        resolver.setAddr(node, alice);
        (,, address payTo,,,) = rukka.inspect(name);
        assertEq(payTo, alice);
    }

    // ---- write

    function test_writeRecordsTheChequeAndPullsTokens() public {
        uint64 from = uint64(block.timestamp + 1 days);
        vm.expectEmit(address(rukka));
        emit IRukka.ChequeWritten(
            1, payeeNode, alice, payee, 0, 0, address(usdc), 5 * USD, from, from + 7 days, keccak256("memo")
        );
        uint256 id = writePersonal(5 * USD, from, from + 7 days);
        assertEq(id, 1);
        assertEq(rukka.chequeCount(), 1);

        IRukka.Cheque memory c = rukka.getCheque(id);
        assertEq(c.writer, alice);
        assertEq(c.funder, alice);
        assertEq(uint8(c.status), uint8(IRukka.Status.Open));
        assertEq(c.token, address(usdc));
        assertEq(c.amount, 5 * USD);
        assertEq(c.payee, payee);
        assertEq(c.drawerNode, bytes32(0));
        assertEq(usdc.balanceOf(address(rukka)), 45 * USD);
    }

    function test_writeAllowsEmptyAddressRecord() public {
        resolver.setAddr(payeeNode, address(0));
        uint256 id = writeNow(USD);
        assertEq(uint8(rukka.getCheque(id).status), uint8(IRukka.Status.Open));
    }

    function test_writeRefusesBadTerms() public {
        uint64 t = uint64(block.timestamp);
        vm.startPrank(alice);
        vm.expectRevert(IRukkaErrors.AmountZero.selector);
        rukka.write(payee, address(usdc), 0, t, t + 1, 0);
        vm.expectRevert(IRukkaErrors.DatesInvalid.selector);
        rukka.write(payee, address(usdc), USD, t + 2, t + 1, 0);
        vm.expectRevert(IRukkaErrors.DatesInvalid.selector);
        rukka.write(payee, address(usdc), USD, t, t + 365 days + 1, 0);
        vm.expectRevert(IRukkaErrors.DatesInvalid.selector);
        rukka.write(payee, address(usdc), USD, t - 10, t - 1, 0);
        vm.expectRevert(IRukkaErrors.DatesInvalid.selector);
        rukka.write(payee, address(usdc), USD, type(uint64).max, type(uint64).max - 1, 0);
        vm.stopPrank();
    }

    function test_writeRecordsWhatArrived() public {
        FeeToken fee = new FeeToken();
        fee.mint(alice, 100 * USD);
        vm.startPrank(alice);
        fee.approve(address(rukka), type(uint256).max);
        uint256 id = rukka.write(payee, address(fee), 10 * USD, uint64(block.timestamp), uint64(block.timestamp + 1), 0);
        vm.stopPrank();
        assertEq(rukka.getCheque(id).amount, 9.9e6);
        assertEq(fee.balanceOf(address(rukka)), 9.9e6);
    }

    // ---- cash

    function test_cashPaysTheAddressRecord() public {
        uint256 id = writeNow(5 * USD);
        vm.expectEmit(address(rukka));
        emit IRukka.ChequeCashed(id, payeeNode, payeeAgent, payeeWallet, address(usdc), NONE, address(resolver));
        cashAs(payeeAgent, id, NONE);
        assertEq(usdc.balanceOf(payeeWallet), 5 * USD);
        assertEq(usdc.balanceOf(payeeAgent), 0);
        assertEq(uint8(rukka.getCheque(id).status), uint8(IRukka.Status.Cashed));
    }

    function test_cashPrefersTheChainAddress() public {
        address chainWallet = makeAddr("chainWallet");
        resolver.setCoinAddr(payeeNode, COIN_SEPOLIA, abi.encodePacked(chainWallet));
        uint256 id = writeNow(USD);
        cashAs(payeeAgent, id, NONE);
        assertEq(usdc.balanceOf(chainWallet), USD);
        assertEq(usdc.balanceOf(payeeWallet), 0);
    }

    function test_cashFallsBackFromZeroOrOddChainAddress() public {
        resolver.setCoinAddr(payeeNode, COIN_SEPOLIA, abi.encodePacked(address(0)));
        uint256 id = writeNow(USD);
        cashAs(payeeAgent, id, NONE);
        assertEq(usdc.balanceOf(payeeWallet), USD);

        resolver.setCoinAddr(payeeNode, COIN_SEPOLIA, hex"1234");
        id = writeNow(USD);
        cashAs(payeeAgent, id, NONE);
        assertEq(usdc.balanceOf(payeeWallet), 2 * USD);
    }

    function test_cashRefusesWithoutAddressRecord() public {
        uint256 id = writeNow(USD);
        resolver.setAddr(payeeNode, address(0));
        vm.expectRevert(IRukkaErrors.NoAddressRecord.selector);
        cashAs(payeeAgent, id, NONE);
    }

    function test_cashBySmartAccount() public {
        (address signer, uint256 key) = makeAddrAndKey("safeOwner");
        Mock1271Account acct = new Mock1271Account(signer);
        uint256 exp = block.timestamp + 10 days;
        addToList(payeeNode, address(acct));
        setProof(payeeNode, address(acct), exp, consentSig(payeeNode, address(acct), key, exp, SEPOLIA));
        (uint8 status,) = rukka.consentOf(payee, address(acct));
        assertEq(status, 0);
        uint256 id = writeNow(USD);
        acct.cash(rukka, id, NONE);
        assertEq(usdc.balanceOf(payeeWallet), USD);
    }

    function test_accountWithCodeMustPassErc1271() public {
        // An address with code is checked with ERC-1271 only, even if its own key signed (EIP-7702 case).
        (address signer, uint256 key) = makeAddrAndKey("delegated");
        uint256 exp = block.timestamp + 10 days;
        addToList(payeeNode, signer);
        setProof(payeeNode, signer, exp, consentSig(payeeNode, signer, key, exp, SEPOLIA));
        (uint8 status,) = rukka.consentOf(payee, signer);
        assertEq(status, 0);
        vm.etch(signer, address(new Mock1271Account(address(0xdead))).code);
        (status,) = rukka.consentOf(payee, signer);
        assertEq(status, 4);
    }

    function test_cashPaysInPreferredTenderFromTheTill() public {
        vm.prank(alice);
        rukka.stockTill(address(cusd), 10 * USD);
        setPreference(payeeNode, bytes.concat(hex"0001000003aa36a700", sepoliaToken(address(cusd))));
        uint256 id = writeNow(4 * USD);

        (bytes4 refusal, address payTo, address tokenOut, uint256 idx) = rukka.quoteCash(id, payeeAgent);
        assertEq(refusal, bytes4(0));
        assertEq(payTo, payeeWallet);
        assertEq(tokenOut, address(cusd));
        assertEq(idx, 1);

        cashAs(payeeAgent, id, 1);
        assertEq(cusd.balanceOf(payeeWallet), 4 * USD);
        assertEq(rukka.till(address(cusd)), 6 * USD);
        assertEq(rukka.till(address(usdc)), 4 * USD);
        assertEq(usdc.balanceOf(address(rukka)), 44 * USD);
    }

    function test_preferenceForTheChequeTokenNeedsNoTill() public {
        setPreference(payeeNode, bytes.concat(sepoliaToken(address(cusd)), sepoliaToken(address(usdc))));
        uint256 id = writeNow(USD);
        (,,, uint256 idx) = rukka.quoteCash(id, payeeAgent);
        assertEq(idx, 1);
        cashAs(payeeAgent, id, 1);
        assertEq(usdc.balanceOf(payeeWallet), USD);
    }

    function test_noPayableEntryPaysTheChequeToken() public {
        setPreference(payeeNode, hex"0001000003aa36a700");
        uint256 id = writeNow(USD);
        (,, address tokenOut, uint256 idx) = rukka.quoteCash(id, payeeAgent);
        assertEq(tokenOut, address(usdc));
        assertEq(idx, NONE);
        cashAs(payeeAgent, id, NONE);
        assertEq(usdc.balanceOf(payeeWallet), USD);
    }

    function test_cashGasIsBounded() public {
        uint256 id = writeNow(USD);
        vm.prank(payeeAgent);
        uint256 g = gasleft();
        rukka.cash(id, NONE);
        assertLt(g - gasleft(), 400_000);
    }

    // ---- agent cheques

    function test_writeAsDrawsOnTheFloatWithinPolicy() public {
        uint64 from = uint64(block.timestamp + 900);
        uint256 id = writeAgent(2 * USD, from);
        IRukka.Cheque memory c = rukka.getCheque(id);
        assertEq(c.writer, scout);
        assertEq(c.funder, owner);
        assertEq(c.drawerNode, drawerNode);
        assertEq(c.policyHash, policyHash(scoutPolicy));
        assertEq(c.token, address(usdc));
        assertEq(rukka.floatOf(drawerNode, owner, address(usdc)), 38 * USD);
        assertEq(rukka.spentOn(drawerNode, block.timestamp / 1 days), 2 * USD);

        vm.warp(from);
        cashAs(payeeAgent, id, NONE);
        assertEq(usdc.balanceOf(payeeWallet), 2 * USD);
    }

    function test_writeAsRefusesMissingOrMalformedPolicy() public {
        resolver.setData(drawerNode, "rukka.policy", "");
        vm.prank(scout);
        vm.expectRevert(IRukkaErrors.PolicyMissing.selector);
        rukka.writeAs(drawer, owner, 0, payee, USD, uint64(block.timestamp + 900), uint64(block.timestamp + 1 days), 0);

        bytes memory odd = abi.encode(address(usdc), 1, 2);
        resolver.setData(drawerNode, "rukka.policy", odd);
        vm.prank(scout);
        vm.expectRevert(IRukkaErrors.PolicyMissing.selector);
        rukka.writeAs(
            drawer,
            owner,
            keccak256(odd),
            payee,
            USD,
            uint64(block.timestamp + 900),
            uint64(block.timestamp + 1 days),
            0
        );
        (bytes32 h,) = rukka.policyOf(drawer);
        assertEq(h, bytes32(0));
    }

    function test_writeAsRefusesLowFloat() public {
        vm.prank(owner);
        rukka.defund(drawer, address(usdc), 39 * USD);
        uint64 from = uint64(block.timestamp + 900);
        vm.prank(scout);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.FloatTooLow.selector, USD, 2 * USD));
        rukka.writeAs(drawer, owner, policyHash(scoutPolicy), payee, 2 * USD, from, from + 1 days, 0);
    }

    function test_writeAsNeedsConsentOfTheDrawerName() public {
        uint64 from = uint64(block.timestamp + 900);
        bytes32 h = policyHash(scoutPolicy);
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotAListedAccount.selector, attacker));
        rukka.writeAs(drawer, owner, h, payee, USD, from, from + 1 days, 0);
    }

    function test_policyOfDecodes() public view {
        (bytes32 h, IRukka.Policy memory p) = rukka.policyOf(drawer);
        assertEq(h, policyHash(scoutPolicy));
        assertEq(p.token, address(usdc));
        assertEq(p.maxPerCheque, 2 * USD);
        assertEq(p.maxPerDay, 30 * USD);
        assertEq(p.minStopWindow, 900);
    }

    // ---- stop, reclaim, floats, till

    function test_stopRefundsPersonalChequeToWriter() public {
        uint64 from = uint64(block.timestamp + 1 days);
        uint256 id = writePersonal(5 * USD, from, from + 1 days);
        vm.expectEmit(address(rukka));
        emit IRukka.ChequeStopped(id, alice);
        vm.prank(alice);
        rukka.stop(id);
        assertEq(usdc.balanceOf(alice), 1000 * USD);
        assertEq(uint8(rukka.getCheque(id).status), uint8(IRukka.Status.Stopped));
    }

    function test_stopReturnsAgentChequeToFloatNotCap() public {
        uint256 id = writeAgent(2 * USD, uint64(block.timestamp + 900));
        vm.prank(owner);
        rukka.stop(id);
        assertEq(rukka.floatOf(drawerNode, owner, address(usdc)), 40 * USD);
        assertEq(rukka.spentOn(drawerNode, block.timestamp / 1 days), 2 * USD);
        assertEq(usdc.balanceOf(scout), 0);
    }

    function test_writerMayStopAgentCheque() public {
        uint256 id = writeAgent(2 * USD, uint64(block.timestamp + 900));
        vm.prank(scout);
        rukka.stop(id);
        assertEq(rukka.floatOf(drawerNode, owner, address(usdc)), 40 * USD);
    }

    function test_reclaimAfterStale() public {
        uint64 from = uint64(block.timestamp);
        uint256 id = writePersonal(5 * USD, from, from + 1 days);
        vm.warp(from + 1 days + 1);
        vm.expectEmit(address(rukka));
        emit IRukka.ChequeReclaimed(id, alice);
        vm.prank(alice);
        rukka.reclaim(id);
        assertEq(usdc.balanceOf(alice), 1000 * USD);
        assertEq(uint8(rukka.getCheque(id).status), uint8(IRukka.Status.Reclaimed));
    }

    function test_cashableOnBothBoundaries() public {
        uint64 from = uint64(block.timestamp + 1 hours);
        uint256 a = writePersonal(USD, from, from + 1 days);
        uint256 b = writePersonal(USD, from, from + 1 days);
        uint256 c = writePersonal(USD, from, from + 1 days);
        vm.warp(from);
        cashAs(payeeAgent, a, NONE);
        vm.warp(from + 1 days);
        cashAs(payeeAgent, b, NONE);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotStaleYet.selector, from + 1 days));
        rukka.reclaim(c);
    }

    function test_fundAndDefundOwnFloatOnly() public {
        vm.expectEmit(address(rukka));
        emit IRukka.FloatChanged(drawerNode, owner, address(usdc), -int256(5 * USD));
        vm.prank(owner);
        rukka.defund(drawer, address(usdc), 5 * USD);
        assertEq(rukka.floatOf(drawerNode, owner, address(usdc)), 35 * USD);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.FloatTooLow.selector, 0, USD));
        rukka.defund(drawer, address(usdc), USD);

        vm.prank(owner);
        vm.expectRevert(IRukkaErrors.AmountZero.selector);
        rukka.defund(drawer, address(usdc), 0);
    }

    function test_stockTillTenderOnly() public {
        MockToken other = new MockToken("X", 6);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotTender.selector, address(other)));
        rukka.stockTill(address(other), 1);

        vm.expectEmit(address(rukka));
        emit IRukka.TillStocked(address(cusd), alice, 3 * USD);
        vm.prank(alice);
        rukka.stockTill(address(cusd), 3 * USD);
        assertEq(rukka.till(address(cusd)), 3 * USD);
    }

    // ---- views

    function test_inspectShowsWhatCashReads() public {
        setPreference(payeeNode, sepoliaToken(address(usdc)));
        (bool readable, address res, address payTo, address[] memory accounts, bytes memory pref, bytes memory policy) =
            rukka.inspect(payee);
        assertTrue(readable);
        assertEq(res, address(resolver));
        assertEq(payTo, payeeWallet);
        assertEq(accounts.length, 1);
        assertEq(accounts[0], payeeAgent);
        assertEq(pref, sepoliaToken(address(usdc)));
        assertEq(policy.length, 0);

        (readable,,, accounts,,) = rukka.inspect(dns("nobody.eth"));
        assertFalse(readable);
        assertEq(accounts.length, 0);
    }

    function test_consentOfStatuses() public {
        (uint8 s, uint256 exp) = rukka.consentOf(payee, payeeAgent);
        assertEq(s, 0);
        assertEq(exp, block.timestamp + 30 days);
        (s,) = rukka.consentOf(payee, attacker);
        assertEq(s, 1);
        addToList(payeeNode, attacker);
        (s,) = rukka.consentOf(payee, attacker);
        assertEq(s, 2);
        vm.warp(block.timestamp + 31 days);
        (s,) = rukka.consentOf(payee, payeeAgent);
        assertEq(s, 3);
    }

    function test_listScanStopsAt64Accounts() public {
        address[] memory many = new address[](65);
        for (uint256 i; i < 64; i++) {
            many[i] = address(uint160(i + 1));
        }
        many[64] = payeeAgent;
        setList(payeeNode, many);
        (uint8 s,) = rukka.consentOf(payee, payeeAgent);
        assertEq(s, 1);
    }

    function test_quoteCashMatchesCash() public {
        uint64 from = uint64(block.timestamp + 1 days);
        uint256 id = writePersonal(USD, from, from + 1 days);
        (bytes4 refusal,,,) = rukka.quoteCash(id, payeeAgent);
        assertEq(refusal, IRukkaErrors.NotYetPayable.selector);
        uint256 idx;
        (refusal,,, idx) = rukka.quoteCash(99, payeeAgent);
        assertEq(refusal, IRukkaErrors.NoSuchCheque.selector);
        assertEq(idx, NONE);
        vm.warp(from);
        (refusal,,,) = rukka.quoteCash(id, attacker);
        assertEq(refusal, IRukkaErrors.NotAListedAccount.selector);
        address payTo;
        (refusal, payTo,,) = rukka.quoteCash(id, payeeAgent);
        assertEq(refusal, bytes4(0));
        assertEq(payTo, payeeWallet);
    }
}
