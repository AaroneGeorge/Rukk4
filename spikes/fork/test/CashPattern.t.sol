// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {Test, console2} from "forge-std/Test.sol";
import {CashPattern} from "../src/CashPattern.sol";
import {EnsReader} from "../src/EnsReader.sol";
import {Ensip28} from "../src/EnsipLib.sol";

interface IMint {
    function mint(address, uint256) external;
    function balanceOf(address) external view returns (uint256);
}

/// End-to-end pattern on a fork: a cheque to a real third-party name is cashed by that name's consented
/// account; the contract reads ENS itself and pays the name's addr(60) in the coin its payment-preference names.
contract CashPatternTest is Test {
    address constant UR_PROXY = 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe;
    address constant ROOT_REGISTRY = 0xB458D6a3a77919449d03e7A6903C26827c1eC43f;
    address constant MOCK_USDC = 0x240b0316Df57887DBBE58b586508b19e633a14aa;
    address constant CIRCLE_USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;
    uint256 constant FORK_BLOCK = 12278499;

    // alpha.spear.eth (census): lists 0x3d79.. (valid proof) and 0x78Be.. (no proof); addr(60) = 0x78Be..
    string constant PAYEE = "alpha.spear.eth";
    address constant CONSENTED = 0x3d797294F2af05702a88aD84C2a53869CEBac399;
    address constant LISTED_NO_PROOF = 0x78BeBAAE52D226De07b3c911f5CB1fb4cFD59a53;
    address constant PAY_TO = 0x78BeBAAE52D226De07b3c911f5CB1fb4cFD59a53;

    CashPattern book;

    function setUp() public {
        vm.createSelectFork(vm.envOr("SEPOLIA_RPC", string("https://ethereum-sepolia-rpc.publicnode.com")), FORK_BLOCK);
        address[] memory toks = new address[](2);
        toks[0] = MOCK_USDC;
        toks[1] = CIRCLE_USDC;
        book = new CashPattern(UR_PROXY, ROOT_REGISTRY, toks);
        IMint(MOCK_USDC).mint(address(book), 100e6); // open faucet mint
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
    }

    function test_cashToRealName() public {
        uint256 id = book.write(vm.ensNamehash(PAYEE), 2e6);
        uint256 before = IMint(MOCK_USDC).balanceOf(PAY_TO);
        vm.prank(CONSENTED);
        uint256 g0 = gasleft();
        book.cash(id, dns(PAYEE), type(uint256).max);
        console2.log("cash() gas incl. ENS reads + consent + ENSIP-31 + transfer", g0 - gasleft());
        assertEq(IMint(MOCK_USDC).balanceOf(PAY_TO) - before, 2e6, "paid to the name's addr record");
    }

    function test_refusals() public {
        uint256 id = book.write(vm.ensNamehash(PAYEE), 1e6);
        // stranger
        vm.prank(address(0xBEEF));
        vm.expectRevert(abi.encodeWithSelector(CashPattern.NotConsentedAccount.selector, Ensip28.Result.EMPTY_RECORD));
        book.cash(id, dns(PAYEE), type(uint256).max);
        // listed but without a proof record
        vm.prank(LISTED_NO_PROOF);
        vm.expectRevert(abi.encodeWithSelector(CashPattern.NotConsentedAccount.selector, Ensip28.Result.EMPTY_RECORD));
        book.cash(id, dns(PAYEE), type(uint256).max);
        // wrong name for the cheque
        vm.prank(CONSENTED);
        vm.expectRevert(CashPattern.NameMismatch.selector);
        book.cash(id, dns("beta.spear.eth"), type(uint256).max);
        // off-chain name: not readable on-chain
        uint256 id2 = book.write(vm.ensNamehash("test.offchaindemo.eth"), 1e6);
        vm.prank(CONSENTED);
        vm.expectRevert(); // NotReadableOnChain (route B: v1-fallback resolver reverts OffchainLookup) or NO_RESOLVER
        book.cash(id2, dns("test.offchaindemo.eth"), type(uint256).max);
    }
}
