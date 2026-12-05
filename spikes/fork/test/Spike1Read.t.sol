// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {Test, console2} from "forge-std/Test.sol";
import {EnsReader, DnsName} from "../src/EnsReader.sol";

/// Spike 1: a contract reads other teams' ENSv2 records on Sepolia at fork block FORK_BLOCK.
/// Run: forge test --match-contract Spike1 -vv
contract Spike1Read is Test {
    address constant UR_PROXY = 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe; // UpgradableUniversalResolverProxy
    address constant ROOT_REGISTRY = 0xB458D6a3a77919449d03e7A6903C26827c1eC43f; // ENSv2 RootRegistry (Sepolia, deploy of 2026-10-01)
    uint256 constant FORK_BLOCK = 12278499;

    EnsReader reader;

    function setUp() public {
        vm.createSelectFork(vm.envOr("SEPOLIA_RPC", string("https://ethereum-sepolia-rpc.publicnode.com")), FORK_BLOCK);
        reader = new EnsReader(UR_PROXY, ROOT_REGISTRY);
    }

    function _names() internal pure returns (string[6] memory) {
        return [
            "aegisswarm-hq.eth",
            "oracle.aegisswarm-hq.eth",
            "macro.darwindesk.eth",
            "alpha.spear.eth",
            "chad.degenbots.eth",
            "research.acevikings.lookout.eth"
        ];
    }

    function dns(string memory name) public pure returns (bytes memory out) {
        bytes memory s = bytes(name);
        out = new bytes(s.length + 2);
        uint256 start;
        for (uint256 i; i <= s.length; i++) {
            if (i == s.length || s[i] == ".") {
                out[start] = bytes1(uint8(i - start));
                for (uint256 j = start; j < i; j++) out[j + 1] = s[j];
                start = i + 1;
            }
        }
        out[s.length + 1] = 0;
    }

    function test_namehashMatchesVm() public pure {
        assertEq(DnsName.namehash(dns("research.acevikings.lookout.eth")), vm.ensNamehash("research.acevikings.lookout.eth"));
    }

    /// Route A and route B agree, for addr / text / data on real third-party names. Logs gas per read.
    function test_readRealNames_bothRoutes() public {
        string[6] memory names = _names();
        for (uint256 i; i < names.length; i++) {
            bytes memory n = dns(names[i]);
            bytes32 node = vm.ensNamehash(names[i]);
            console2.log("==", names[i]);

            bytes memory callAddr = abi.encodeWithSignature("addr(bytes32)", node);
            bytes memory callText = abi.encodeWithSignature("text(bytes32,string)", node, "agent-endpoint[a2a]");
            bytes memory callPay = abi.encodeWithSignature("data(bytes32,string)", node, "payment-preference");
            bytes memory callAcc = abi.encodeWithSignature("data(bytes32,string)", node, "accounts[11155111]");

            bytes[4] memory calls = [callAddr, callText, callPay, callAcc];
            string[4] memory what = ["addr(60)", "text agent-endpoint[a2a]", "data payment-preference", "data accounts[11155111]"];
            for (uint256 c; c < 4; c++) _compare(n, calls[c], what[c], c);
        }
    }

    function _compare(bytes memory n, bytes memory call, string memory what, uint256 c) internal view {
        uint256 g0 = gasleft();
        (EnsReader.Status sa, bytes memory ra, address resA) = reader.readViaUR(n, call);
        uint256 gA = g0 - gasleft();
        g0 = gasleft();
        (EnsReader.Status sb, bytes memory rb, address resB) = reader.readViaRegistry(n, call);
        uint256 gB = g0 - gasleft();
        assertEq(uint8(sa), uint8(EnsReader.Status.OK), "route A ok");
        assertEq(uint8(sb), uint8(EnsReader.Status.OK), "route B ok");
        assertEq(keccak256(ra), keccak256(rb), "routes agree");
        assertEq(resA, resB, "same resolver");
        console2.log(string.concat("  ", what, " gasA/gasB"), gA, gB);
        if (c == 0) {
            console2.log("    addr", abi.decode(ra, (address)));
            console2.log("    resolver", resA);
        }
        if (c == 1) console2.log("    a2a", abi.decode(ra, (string)));
        if (c >= 2) console2.logBytes(abi.decode(ra, (bytes)));
    }

    /// Off-chain (CCIP-read) names: the Universal Resolver reverts with OffchainLookup. We catch it and mark it.
    function test_offchainNamesAreCaught() public view {
        string[3] memory off = ["gregskril.com", "offchaindemo.eth", "test.offchaindemo.eth"];
        for (uint256 i; i < off.length; i++) {
            bytes32 node = vm.ensNamehash(off[i]);
            (EnsReader.Status s,,) = reader.readViaUR(dns(off[i]), abi.encodeWithSignature("addr(bytes32)", node));
            assertEq(uint8(s), uint8(EnsReader.Status.OFFCHAIN), off[i]);
            (EnsReader.Status s2,) = reader.addrOf(dns(off[i]));
            assertEq(uint8(s2), uint8(EnsReader.Status.OFFCHAIN), "typed helper marks offchain");
        }
    }

    /// A name that does not exist: no resolver.
    function test_unknownName() public view {
        (EnsReader.Status s,,) = reader.readViaUR(dns("no-such-name-rukka-0xdeadbeef.eth"), abi.encodeWithSignature("addr(bytes32)", bytes32(0)));
        console2.log("unknown via UR status", uint8(s));
        (EnsReader.Status s2,,) = reader.readViaRegistry(dns("no-such-name-rukka-0xdeadbeef.eth"), abi.encodeWithSignature("addr(bytes32)", bytes32(0)));
        console2.log("unknown via registry status", uint8(s2));
    }

    /// Typed helpers as a Chequebook would use them, and their gas.
    function test_typedHelpersGas() public view {
        bytes memory n = dns("alpha.spear.eth");
        uint256 g0 = gasleft();
        (EnsReader.Status s, address a) = reader.addrOf(n);
        console2.log("addrOf gas", g0 - gasleft(), uint8(s), a);
        g0 = gasleft();
        (EnsReader.Status s2, bytes memory pp) = reader.dataOf(n, "payment-preference");
        console2.log("dataOf(payment-preference) gas", g0 - gasleft(), uint8(s2), pp.length);
    }

    /// Fair (cold) gas: each route in its own test, so storage is cold for both. Reads addr + payment-preference + accounts.
    function test_gasCold_routeA() public view {
        _cold(true);
    }

    function test_gasCold_routeB() public view {
        _cold(false);
    }

    function _cold(bool viaUR) internal view {
        string[6] memory names = _names();
        uint256 total;
        for (uint256 i; i < names.length; i++) {
            bytes memory n = dns(names[i]);
            bytes32 node = vm.ensNamehash(names[i]);
            uint256 g0 = gasleft();
            bytes memory c1 = abi.encodeWithSignature("addr(bytes32)", node);
            bytes memory c2 = abi.encodeWithSignature("data(bytes32,string)", node, "payment-preference");
            bytes memory c3 = abi.encodeWithSignature("data(bytes32,string)", node, "accounts[11155111]");
            if (!viaUR) {
                bytes[] memory cs = new bytes[](3);
                (cs[0], cs[1], cs[2]) = (c1, c2, c3);
                uint256 g1 = gasleft();
                reader.readManyViaRegistry(n, cs);
                console2.log("B' (walk once, 3 reads) - measured first, cold", names[i], g1 - gasleft());
            }
            if (viaUR) {
                reader.readViaUR(n, c1);
                reader.readViaUR(n, c2);
                reader.readViaUR(n, c3);
            } else {
                reader.readViaRegistry(n, c1);
                reader.readViaRegistry(n, c2);
                reader.readViaRegistry(n, c3);
            }
            uint256 g = g0 - gasleft();
            total += g;
            console2.log(viaUR ? "A cold 3 reads" : "B cold 3 reads", names[i], g);
        }
        console2.log("avg per name (3 reads)", total / names.length);
    }
}
