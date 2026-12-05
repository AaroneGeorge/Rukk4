// SPDX-License-Identifier: MIT
pragma solidity ^0.8.25;

import {Test, console2} from "forge-std/Test.sol";
import {EnsReader, DnsName} from "../src/EnsReader.sol";
import {Ensip28, Ensip31} from "../src/EnsipLib.sol";

/// Minimal ERC-1271 smart account: valid if its owner signed the digest.
contract Mock1271Account {
    address public owner;

    constructor(address o) {
        owner = o;
    }

    function isValidSignature(bytes32 h, bytes calldata sig) external view returns (bytes4) {
        (bytes32 r, bytes32 s) = abi.decode(sig[:64], (bytes32, bytes32));
        uint8 v = uint8(sig[64]);
        return ecrecover(h, v, r, s) == owner ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

/// Spikes 2 and 3 on real third-party Sepolia names (census list), fork block FORK_BLOCK.
/// Run: forge test --match-contract Spike23 -vv
contract Spike23Ensip is Test {
    address constant UR_PROXY = 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe;
    address constant ROOT_REGISTRY = 0xB458D6a3a77919449d03e7A6903C26827c1eC43f;
    uint256 constant FORK_BLOCK = 12278499;
    uint256 constant SEPOLIA = 11155111;

    // Sepolia tokens seen in payment preferences
    address constant ENS_MOCK_USDC = 0x240b0316Df57887DBBE58b586508b19e633a14aa; // ENSv2 deployment "MockUSDC"
    address constant CIRCLE_USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238; // Circle test USDC

    EnsReader reader;

    function setUp() public {
        vm.createSelectFork(vm.envOr("SEPOLIA_RPC", string("https://ethereum-sepolia-rpc.publicnode.com")), FORK_BLOCK);
        reader = new EnsReader(UR_PROXY, ROOT_REGISTRY);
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

    function _names() internal view returns (string[] memory) {
        string memory j = vm.readFile("../out/name-list.json");
        string[] memory all = vm.parseJsonStringArray(j, ".names");
        return all;
    }

    function test_domainSeparatorMatchesSpec() public pure {
        assertEq(Ensip28.domainSeparator(11155111), 0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6);
        assertEq(Ensip28.domainSeparator(1), 0xefbd5fd6831eeaf1b039217878898cb25c5afb12a1789321e1e4b870d56bdab0);
        assertEq(
            Ensip28.CONSENT_TYPEHASH,
            keccak256("Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)")
        );
    }

    /// Our own signature round-trip (EOA), so a failure on real names is not a bug in our digest.
    function test_ownProofRoundTrip() public {
        (address signer, uint256 pk) = makeAddrAndKey("payee");
        bytes32 node = vm.ensNamehash("scout-1.rukka.eth");
        uint256 exp = block.timestamp + 30 days;
        bytes32 h = Ensip28.digest(node, SEPOLIA, signer, exp, SEPOLIA);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, h);
        bytes memory proof = abi.encode(exp, abi.encodePacked(r, s, v));
        assertEq(uint8(Ensip28.verify(node, SEPOLIA, signer, proof, SEPOLIA)), uint8(Ensip28.Result.VALID));
        // copied to another name: fails
        assertEq(
            uint8(Ensip28.verify(vm.ensNamehash("x.eth"), SEPOLIA, signer, proof, SEPOLIA)),
            uint8(Ensip28.Result.BAD_SIGNATURE)
        );
        assertEq(Ensip28.proofKey(SEPOLIA, signer), string.concat("accounts[11155111][", _lower(signer), "]"));
    }

    /// ERC-1271 path: a contract account (e.g. the Chequebook itself, or a Safe) listed under accounts[11155111].
    function test_erc1271Proof() public {
        (address signer, uint256 pk) = makeAddrAndKey("safe-owner");
        Mock1271Account acct = new Mock1271Account(signer);
        bytes32 node = vm.ensNamehash("cashier.rukka.eth");
        uint256 exp = block.timestamp + 30 days;
        bytes32 h = Ensip28.digest(node, SEPOLIA, address(acct), exp, SEPOLIA);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, h);
        bytes memory proof = abi.encode(exp, abi.encodePacked(r, s, v));
        assertEq(uint8(Ensip28.verify(node, SEPOLIA, address(acct), proof, SEPOLIA)), uint8(Ensip28.Result.VALID));
        // the owner's raw ecrecover must NOT be accepted for the account when the account has code and rejects
        (, uint256 otherPk) = makeAddrAndKey("stranger");
        (v, r, s) = vm.sign(otherPk, h);
        proof = abi.encode(exp, abi.encodePacked(r, s, v));
        assertEq(uint8(Ensip28.verify(node, SEPOLIA, address(acct), proof, SEPOLIA)), uint8(Ensip28.Result.BAD_SIGNATURE));
        // expiry rules
        proof = abi.encode(block.timestamp, abi.encodePacked(r, s, v));
        assertEq(uint8(Ensip28.verify(node, SEPOLIA, address(acct), proof, SEPOLIA)), uint8(Ensip28.Result.EXPIRED));
        proof = abi.encode(block.timestamp + 3 * 365 days, abi.encodePacked(r, s, v));
        assertEq(uint8(Ensip28.verify(node, SEPOLIA, address(acct), proof, SEPOLIA)), uint8(Ensip28.Result.TOO_FAR));
    }

    function _lower(address a) internal pure returns (string memory) {
        return vm.toLowercase(vm.toString(a));
    }

    /// Spike 2: verify every listed account's consent proof on-chain, for all census names.
    function test_spike2_consentOnRealNames() public {
        string[] memory names = _names();
        uint256[8] memory counts;
        uint256 accounts;
        string memory lastName;
        for (uint256 i; i < names.length; i++) {
            if (keccak256(bytes(names[i])) == keccak256(bytes(lastName))) continue; // duplicates in census
            lastName = names[i];
            bytes memory n = dns(names[i]);
            bytes32 node = DnsName.namehash(n);
            (EnsReader.Status st, bytes memory listing) = reader.dataOf(n, Ensip28.listKey(SEPOLIA));
            if (st != EnsReader.Status.OK || listing.length == 0) {
                console2.log("no listing", names[i], uint8(st));
                continue;
            }
            for (uint256 off; off < listing.length; off += 32) {
                address acct;
                assembly {
                    acct := mload(add(add(listing, 32), off))
                }
                accounts++;
                (, bytes memory proof) = reader.dataOf(n, Ensip28.proofKey(SEPOLIA, acct));
                uint256 g0 = gasleft();
                Ensip28.Result res = Ensip28.verify(node, SEPOLIA, acct, proof, SEPOLIA);
                uint256 g = g0 - gasleft();
                counts[uint8(res)]++;
                console2.log(names[i], acct, uint8(res));
                if (res == Ensip28.Result.VALID) console2.log("    verify gas", g, acct.code.length > 0 ? "erc1271" : "eoa");
            }
        }
        console2.log("accounts checked", accounts);
        console2.log("VALID", counts[0]);
        console2.log("EMPTY_RECORD", counts[1]);
        console2.log("BAD_ENCODING", counts[2]);
        console2.log("EXPIRED", counts[5]);
        console2.log("TOO_FAR", counts[6]);
        console2.log("BAD_SIGNATURE", counts[7]);
        console2.log("ZERO_EXPIRY/EMPTY_SIG", counts[3] + counts[4]);
        assertGt(counts[0], 0, "at least one real proof verifies on-chain");
    }

    /// Spike 3: parse every census name's payment-preference and pick a Sepolia ERC-20.
    function test_spike3_paymentPreferenceOnRealNames() public {
        string[] memory names = _names();
        address[] memory accepted = new address[](2);
        accepted[0] = ENS_MOCK_USDC;
        accepted[1] = CIRCLE_USDC;
        uint256 parsed;
        uint256 malformed;
        uint256 picked;
        string memory lastName;
        for (uint256 i; i < names.length; i++) {
            if (keccak256(bytes(names[i])) == keccak256(bytes(lastName))) continue;
            lastName = names[i];
            (EnsReader.Status st, bytes memory rec) = reader.dataOf(dns(names[i]), "payment-preference");
            if (st != EnsReader.Status.OK) continue;
            try this.parseExt(rec) returns (Ensip31.Entry[] memory es) {
                parsed++;
                for (uint256 k; k < es.length; k++) {
                    if (es[k].chainType == 0 && es[k].chainId == SEPOLIA && es[k].target.length == 20) {
                        console2.log("  sepolia token", names[i], Ensip31.tokenOf(es[k]));
                    }
                }
            } catch {
                malformed++;
                console2.log("malformed", names[i]);
                console2.logBytes(rec);
                continue;
            }
            uint256 g0 = gasleft();
            (bool ok, address token, uint256 idx) = this.pickExt(rec, accepted, type(uint256).max);
            uint256 g = g0 - gasleft();
            if (ok) {
                picked++;
                console2.log("picked", names[i], token, idx);
                console2.log("    pick gas (incl. external call)", g);
            } else {
                console2.log("no Sepolia ERC-20 we hold:", names[i]);
            }
        }
        console2.log("parsed", parsed, "malformed", malformed);
        console2.log("picked a token we hold", picked);
    }

    function test_spike3_hintValidation() public view {
        // native ETH on Sepolia, then ENS MockUSDC on Sepolia, then Circle USDC on Sepolia
        bytes memory rec = abi.encodePacked(
            hex"0001000003aa36a700",
            hex"0001000003aa36a714", ENS_MOCK_USDC,
            hex"0001000003aa36a714", CIRCLE_USDC
        );
        address[] memory accepted = new address[](2);
        accepted[0] = ENS_MOCK_USDC;
        accepted[1] = CIRCLE_USDC;
        (bool ok, address t, uint256 idx) = this.pickExt(rec, accepted, type(uint256).max);
        assertTrue(ok);
        assertEq(t, ENS_MOCK_USDC);
        assertEq(idx, 1);
        (ok, t, idx) = this.pickExt(rec, accepted, 2); // caller picks Circle USDC: allowed
        assertTrue(ok);
        assertEq(t, CIRCLE_USDC);
        (ok,,) = this.pickExt(rec, accepted, 0); // native ETH: not an ERC-20, refused
        assertFalse(ok);
        (ok,,) = this.pickExt(rec, accepted, 9); // out of range, refused
        assertFalse(ok);
        // malformed: whole record ignored
        bytes memory bad = abi.encodePacked(rec, hex"000100");
        try this.parseExt(bad) {
            revert("should be malformed");
        } catch {}
        // spec example parses: USDC mainnet, USDC Base, ETH mainnet
        Ensip31.Entry[] memory es = this.parseExt(
            hex"00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb480001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda0291300010000010100"
        );
        assertEq(es.length, 3);
        assertEq(es[1].chainId, 8453);
        assertEq(es[2].target.length, 0);
    }

    function parseExt(bytes memory rec) external pure returns (Ensip31.Entry[] memory) {
        return Ensip31.parse(rec);
    }

    function pickExt(bytes memory rec, address[] memory accepted, uint256 hint)
        external
        view
        returns (bool, address, uint256)
    {
        try this.pickInner(rec, accepted, hint) returns (bool a, address b, uint256 c) {
            return (a, b, c);
        } catch {
            return (false, address(0), 0);
        }
    }

    function pickInner(bytes memory rec, address[] memory accepted, uint256 hint)
        external
        pure
        returns (bool, address, uint256)
    {
        return Ensip31.pickToken(rec, SEPOLIA, accepted, hint);
    }
}
