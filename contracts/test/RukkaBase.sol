// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Rukka} from "../src/Rukka.sol";
import {IRukka, IRukkaErrors} from "../src/interfaces/IRukka.sol";
import {OwnedAccounts} from "../src/lib/OwnedAccounts.sol";
import {DnsName} from "../src/lib/DnsName.sol";
import {MockResolver, MockUniversalResolver} from "./mocks/MockEns.sol";
import {MockToken} from "./mocks/MockTokens.sol";

/// Offline fixture: a mock Universal Resolver, one mock resolver for every name, two 6-decimal test dollars.
abstract contract RukkaBase is Test {
    uint256 internal constant SEPOLIA = 11155111;
    uint256 internal constant COIN_SEPOLIA = 0x80000000 | SEPOLIA;
    uint256 internal constant NONE = type(uint256).max;
    uint256 internal constant USD = 1e6;

    Rukka internal rukka;
    MockUniversalResolver internal ur;
    MockResolver internal resolver;
    MockToken internal usdc;
    MockToken internal cusd;

    // payee: dukaan.eth, paid to `payeeWallet`, cashed by `payeeAgent`
    bytes internal payee;
    bytes32 internal payeeNode;
    address internal payeeWallet = makeAddr("payeeWallet");
    address internal payeeAgent;
    uint256 internal payeeAgentKey;

    // drawer: scout-1.rukka.eth, agent key `scout`, float from `owner`
    bytes internal drawer;
    bytes32 internal drawerNode;
    address internal scout;
    uint256 internal scoutKey;
    address internal owner = makeAddr("owner");
    IRukka.Policy internal scoutPolicy;

    address internal alice = makeAddr("alice");
    address internal attacker;
    uint256 internal attackerKey;

    function setUp() public virtual {
        vm.chainId(SEPOLIA);
        vm.warp(1_780_000_000);
        ur = new MockUniversalResolver();
        resolver = new MockResolver();
        usdc = new MockToken("USDC", 6);
        cusd = new MockToken("cUSDC", 6);
        address[] memory tenderTokens = new address[](2);
        tenderTokens[0] = address(usdc);
        tenderTokens[1] = address(cusd);
        rukka = new Rukka(address(ur), tenderTokens);

        (payeeAgent, payeeAgentKey) = makeAddrAndKey("payeeAgent");
        (scout, scoutKey) = makeAddrAndKey("scout");
        (attacker, attackerKey) = makeAddrAndKey("attacker");

        payee = dns("dukaan.eth");
        payeeNode = vm.ensNamehash("dukaan.eth");
        register(payee);
        resolver.setAddr(payeeNode, payeeWallet);
        listWithConsent(payeeNode, payeeAgent, payeeAgentKey, block.timestamp + 30 days);

        drawer = dns("scout-1.rukka.eth");
        drawerNode = vm.ensNamehash("scout-1.rukka.eth");
        register(drawer);
        resolver.setAddr(drawerNode, scout);
        listWithConsent(drawerNode, scout, scoutKey, block.timestamp + 30 days);
        scoutPolicy = IRukka.Policy(address(usdc), uint128(2 * USD), uint128(30 * USD), 900);
        setPolicy(drawerNode, scoutPolicy);

        usdc.mint(owner, 1000 * USD);
        vm.startPrank(owner);
        usdc.approve(address(rukka), type(uint256).max);
        rukka.fund(drawer, address(usdc), 40 * USD);
        vm.stopPrank();

        usdc.mint(alice, 1000 * USD);
        cusd.mint(alice, 1000 * USD);
        vm.startPrank(alice);
        usdc.approve(address(rukka), type(uint256).max);
        cusd.approve(address(rukka), type(uint256).max);
        vm.stopPrank();
    }

    // ---- ENS fixture helpers

    function dns(string memory name) internal pure returns (bytes memory out) {
        bytes memory s = bytes(name);
        out = new bytes(s.length + 2);
        uint256 start;
        for (uint256 i; i <= s.length; i++) {
            if (i == s.length || s[i] == ".") {
                out[start] = bytes1(uint8(i - start));
                for (uint256 j = start; j < i; j++) {
                    out[j + 1] = s[j];
                }
                start = i + 1;
            }
        }
    }

    function register(bytes memory name) internal {
        ur.setResolver(DnsName.namehash(name), address(resolver));
    }

    function consentSig(bytes32 node, address account, uint256 signerKey, uint256 expiresAt, uint256 chainId)
        internal
        pure
        returns (bytes memory)
    {
        bytes32 h = OwnedAccounts.digest(OwnedAccounts.domainSeparator(chainId), node, chainId, account, expiresAt);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerKey, h);
        return abi.encodePacked(r, s, v);
    }

    function setList(bytes32 node, address[] memory accounts) internal {
        bytes memory list;
        for (uint256 i; i < accounts.length; i++) {
            list = bytes.concat(list, abi.encode(accounts[i]));
        }
        resolver.setData(node, OwnedAccounts.listKey(SEPOLIA), list);
    }

    function addToList(bytes32 node, address account) internal {
        bytes memory list = resolver.data(node, OwnedAccounts.listKey(SEPOLIA));
        resolver.setData(node, OwnedAccounts.listKey(SEPOLIA), bytes.concat(list, abi.encode(account)));
    }

    function setProof(bytes32 node, address account, uint256 expiresAt, bytes memory sig) internal {
        resolver.setData(node, OwnedAccounts.proofKey(SEPOLIA, account), abi.encode(expiresAt, sig));
    }

    function listWithConsent(bytes32 node, address account, uint256 key, uint256 expiresAt) internal {
        addToList(node, account);
        setProof(node, account, expiresAt, consentSig(node, account, key, expiresAt, SEPOLIA));
    }

    function setPolicy(bytes32 node, IRukka.Policy memory p) internal {
        resolver.setData(node, "rukka.policy", abi.encode(p));
    }

    function policyHash(IRukka.Policy memory p) internal pure returns (bytes32) {
        return keccak256(abi.encode(p));
    }

    function setPreference(bytes32 node, bytes memory record) internal {
        resolver.setData(node, "payment-preference", record);
    }

    function sepoliaToken(address token) internal pure returns (bytes memory) {
        return abi.encodePacked(hex"0001000003aa36a714", token);
    }

    // ---- cheque helpers

    function writePersonal(uint256 amount, uint64 payableFrom, uint64 staleAfter) internal returns (uint256) {
        vm.prank(alice);
        return rukka.write(payee, address(usdc), amount, payableFrom, staleAfter, keccak256("memo"));
    }

    function writeNow(uint256 amount) internal returns (uint256) {
        return writePersonal(amount, uint64(block.timestamp), uint64(block.timestamp + 7 days));
    }

    function writeAgent(uint256 amount, uint64 payableFrom) internal returns (uint256) {
        vm.prank(scout);
        return rukka.writeAs(
            drawer,
            owner,
            policyHash(scoutPolicy),
            payee,
            amount,
            payableFrom,
            payableFrom + 7 days,
            keccak256("request|response")
        );
    }

    function cashAs(address who, uint256 id, uint256 prefIndex) internal {
        vm.prank(who);
        rukka.cash(id, prefIndex);
    }
}
