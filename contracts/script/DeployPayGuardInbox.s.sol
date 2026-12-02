// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PayGuardInbox} from "../src/PayGuardInbox.sol";
import {PayGuardSettlement} from "../src/PayGuardSettlement.sol";

/// @dev Deploys ONLY the inbox, against the already-deployed settlement contract.
///      SETTLEMENT=0x... PRIVATE_KEY=0x... forge script script/DeployPayGuardInbox.s.sol \
///        --rpc-url https://rpc-test.qday.info --broadcast
contract DeployPayGuardInbox is Script {
    function run() external returns (PayGuardInbox inbox) {
        address settlement = vm.envAddress("SETTLEMENT");
        require(settlement.code.length > 0, "no contract at SETTLEMENT");

        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        inbox = new PayGuardInbox(PayGuardSettlement(settlement));
        vm.stopBroadcast();

        console2.log("PayGuardInbox :", address(inbox));
        console2.log("Settlement    :", settlement);
        console2.log("deploy block  :", block.number);
        console2.log("chainid       :", block.chainid);
    }
}
