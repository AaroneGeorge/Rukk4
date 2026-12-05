// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {Rukka} from "../src/Rukka.sol";

/// forge script script/Deploy.s.sol --rpc-url $RPC --private-key $KEY --broadcast
contract Deploy is Script {
    address internal constant UNIVERSAL_RESOLVER = 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe;
    address internal constant ENS_MOCK_USDC = 0x240b0316Df57887DBBE58b586508b19e633a14aa;
    address internal constant CIRCLE_TEST_USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;

    function run() external returns (Rukka rukka) {
        address[] memory tenderTokens = new address[](2);
        tenderTokens[0] = ENS_MOCK_USDC;
        tenderTokens[1] = CIRCLE_TEST_USDC;

        vm.startBroadcast();
        rukka = new Rukka(UNIVERSAL_RESOLVER, tenderTokens);
        vm.stopBroadcast();

        console2.log("Rukka", address(rukka));
    }
}
