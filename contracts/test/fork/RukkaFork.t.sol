// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Rukka} from "../../src/Rukka.sol";
import {IRukka, IRukkaErrors} from "../../src/interfaces/IRukka.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IOpenMint {
    function mint(address to, uint256 amount) external;
}

interface IPermissionedResolver {
    function setData(bytes calldata name, string calldata key, bytes calldata value) external;
}

/// Rukka against real Sepolia ENS (ENSv2) and real third-party names, at a pinned block.
/// Run: forge test --match-path 'test/fork/*' (RPC from SEPOLIA_RPC_URL, else publicnode).
contract RukkaForkTest is Test {
    uint256 internal constant FORK_BLOCK = 12_278_613;
    uint256 internal constant NONE = type(uint256).max;
    address internal constant UR = 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe;
    address internal constant MOCK_USDC = 0x240b0316Df57887DBBE58b586508b19e633a14aa;
    address internal constant CIRCLE_USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;

    Rukka internal rukka;
    address internal alice = makeAddr("alice");

    function setUp() public {
        vm.createSelectFork(
            vm.envOr("SEPOLIA_RPC_URL", string("https://ethereum-sepolia-rpc.publicnode.com")), FORK_BLOCK
        );
        address[] memory t = new address[](2);
        t[0] = MOCK_USDC;
        t[1] = CIRCLE_USDC;
        rukka = new Rukka(UR, t);
        IOpenMint(MOCK_USDC).mint(alice, 100e6);
        vm.prank(alice);
        IERC20(MOCK_USDC).approve(address(rukka), type(uint256).max);
    }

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

    function write(string memory name, uint256 amount) internal returns (uint256 id) {
        vm.prank(alice);
        id = rukka.write(dns(name), MOCK_USDC, amount, uint64(block.timestamp), uint64(block.timestamp + 7 days), 0);
    }

    function test_fork_consentDomainSeparatorIsTheSpecConstant() public view {
        assertEq(rukka.CONSENT_DOMAIN_SEPARATOR(), 0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6);
    }

    function test_fork_readsRealNames() public view {
        (bool readable, address resolver, address payTo, address[] memory accounts, bytes memory pref,) =
            rukka.inspect(dns("macro.darwindesk.eth"));
        assertTrue(readable);
        assertEq(resolver, 0x6f6ddab4beD76Ab27a3c9a4c46A121271afEEF31);
        assertEq(payTo, 0x7F04131eB8646CB43baDf4098e682f0d2Bc282Ce);
        assertEq(accounts.length, 1);
        assertEq(
            pref, hex"00010000020128000001000003aa36a714240b0316df57887dbbe58b586508b19e633a14aa0001000003aa36a700"
        );
        (uint8 status, uint256 expiresAt) = rukka.consentOf(dns("macro.darwindesk.eth"), accounts[0]);
        assertEq(status, 0);
        assertGt(expiresAt, block.timestamp);

        // 4 labels, address only under the ENSIP-11 Sepolia coin type
        (readable,, payTo,,,) = rukka.inspect(dns("research.acevikings.lookout.eth"));
        assertTrue(readable);
        assertEq(payTo, 0x8c357ACdB2Fd3a526c133033577377c883Ea75a3);
    }

    function test_fork_cashToARealName() public {
        uint256 id = write("alpha.spear.eth", 1e6);
        (bytes4 refusal, address payTo, address tokenOut, uint256 idx) =
            rukka.quoteCash(id, 0x3d797294F2af05702a88aD84C2a53869CEBac399);
        assertEq(refusal, bytes4(0));
        assertEq(payTo, 0x78BeBAAE52D226De07b3c911f5CB1fb4cFD59a53);
        assertEq(tokenOut, MOCK_USDC);
        assertEq(idx, 0);

        uint256 before = IERC20(MOCK_USDC).balanceOf(payTo);
        vm.prank(0x3d797294F2af05702a88aD84C2a53869CEBac399);
        uint256 g = gasleft();
        rukka.cash(id, 0);
        assertLt(g - gasleft(), 900_000, "cash gas on real ENS");
        assertEq(IERC20(MOCK_USDC).balanceOf(payTo) - before, 1e6);
    }

    function test_fork_preferenceSkipsHederaAndNativeEntries() public {
        // aegisswarm-hq.eth: Hedera native, then MockUSDC on Sepolia, then Sepolia ETH
        uint256 id = write("aegisswarm-hq.eth", 1e6);
        address agent = 0x7DbF1A38EEcB5e8e0A888415ddcAD39bfd6d4D5e;
        vm.startPrank(agent);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.CoinNotHeld.selector, 0));
        rukka.cash(id, 0);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.CoinNotHeld.selector, 2));
        rukka.cash(id, 2);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.PreferenceIgnored.selector, 1));
        rukka.cash(id, NONE);
        rukka.cash(id, 1);
        vm.stopPrank();
        assertEq(IERC20(MOCK_USDC).balanceOf(0x9AB9f294a344d4900D9283110C32dA0D3a060ED0), 1e6);
    }

    function test_attack_02_fork_wrongAccountCashes() public {
        uint256 id = write("alpha.spear.eth", 1e6);
        address thief = makeAddr("thief");
        vm.prank(thief);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NotAListedAccount.selector, thief));
        rukka.cash(id, 0);
    }

    function test_attack_03_fork_listedWithoutProof() public {
        uint256 id = write("alpha.spear.eth", 1e6);
        address listedNoProof = 0x78BeBAAE52D226De07b3c911f5CB1fb4cFD59a53;
        vm.prank(listedNoProof);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentMissing.selector, listedNoProof));
        rukka.cash(id, 0);
    }

    function test_attack_05_fork_proofSignedForAnotherName() public {
        // the proof was signed for beta.degenbots-test.eth before the name moved
        uint256 id = write("beta.graveyard.degenbots-test.eth", 1e6);
        address account = 0x437e192830807BEC62Be8321F08A8C13Dc9b19a6;
        vm.prank(account);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, account));
        rukka.cash(id, NONE);
    }

    function test_fork_delegatedEoaIsCheckedWithErc1271() public view {
        // EIP-7702 delegated account: ecrecover would match, ERC-1271 of its delegate does not
        address account = 0xe5b846E2f48da2F4E2594EbAf4012a401eBaE915;
        assertGt(account.code.length, 0);
        (uint8 status,) = rukka.consentOf(dns("house.odds-zzcvgh.eth"), account);
        assertEq(status, 4);
    }

    function test_attack_12_fork_agentKeyCannotRewritePolicy() public {
        // rukka.eth's PermissionedResolver at the pinned block: the delegate key holds no data role
        IPermissionedResolver resolver = IPermissionedResolver(0xA98aE017A6B76056e780d9Acb823ea5a4D0Df27e);
        bytes memory looser = abi.encode(MOCK_USDC, uint256(1000e6), uint256(1000e6), uint256(0));
        vm.prank(0xf0708f1E38e129F6783a5020B486ab89dE0678fC);
        (bool ok, bytes memory ret) =
            address(resolver).call(abi.encodeCall(resolver.setData, (dns("cashier.rukka.eth"), "rukka.policy", looser)));
        assertFalse(ok);
        assertEq(bytes4(ret), bytes4(keccak256("EACUnauthorizedAccountRoles(uint256,uint256,address)")));

        vm.prank(0x50F3bd0F5B06db70a94FccC0c56e58ccD36D4F5b);
        resolver.setData(dns("cashier.rukka.eth"), "rukka.policy", looser);
    }

    function test_attack_12_fork_cashierKeyRefusedOnItsOwnPolicy() public {
        // Our cashier.rukka.eth after setup: its own resolver, its key holds one grant (rukka.status) and no data role
        vm.createSelectFork(
            vm.envOr("SEPOLIA_RPC_URL", string("https://ethereum-sepolia-rpc.publicnode.com")), 12_278_713
        );
        bytes memory name = dns("cashier.rukka.eth");
        address cashierResolver = 0xe6C4c35087ED45f1C7eFBfC6926D7cbd91DAF3be;
        address cashierKey = 0x1ff0c6D39AE03245D66611BA28234244ab89aB83;
        Rukka live = Rukka(0x2E2eBE021511772274ED9daBC8b9aDD5E110CCBe);
        (bytes32 before,) = live.policyOf(name);
        assertTrue(before != bytes32(0));

        bytes memory looser = abi.encode(MOCK_USDC, uint256(1000e6), uint256(1000e6), uint256(0));
        vm.prank(cashierKey);
        (bool ok, bytes memory ret) =
            cashierResolver.call(abi.encodeCall(IPermissionedResolver.setData, (name, "rukka.policy", looser)));
        assertFalse(ok);
        assertEq(bytes4(ret), bytes4(keccak256("EACUnauthorizedAccountRoles(uint256,uint256,address)")));
        (bytes32 afterwards,) = live.policyOf(name);
        assertEq(afterwards, before);
    }

    function test_attack_17_fork_offchainName() public {
        bytes memory name = dns("offchaindemo.eth");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IRukkaErrors.NameNotReadableOnChain.selector, name));
        rukka.write(name, MOCK_USDC, 1e6, uint64(block.timestamp), uint64(block.timestamp + 1 days), 0);
        (bool readable,,,,,) = rukka.inspect(name);
        assertFalse(readable);
    }
}
