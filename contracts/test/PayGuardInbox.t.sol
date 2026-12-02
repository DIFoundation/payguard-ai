// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PayGuardRegistry} from "../src/PayGuardRegistry.sol";
import {PayGuardSettlement, IPayGuardRegistry} from "../src/PayGuardSettlement.sol";
import {PayGuardInbox} from "../src/PayGuardInbox.sol";
import {MockERC20} from "./mocks/Mocks.sol";

contract PayGuardInboxTest is Test {
    PayGuardSettlement settlement;
    PayGuardInbox inbox;
    MockERC20 token;

    address recipient;
    uint256 recipientPk;
    address payer = makeAddr("payer");
    address stranger = makeAddr("stranger");

    uint256 constant ONE = 1e6;
    bytes32 constant NONCE = keccak256("inbox-nonce");

    event RequestPublished(
        bytes32 indexed requestHash,
        address indexed recipient,
        address indexed payer,
        address token,
        uint256 amount,
        uint256 expiresAt,
        bytes32 nonce,
        string paymentRef,
        string purpose,
        bytes signature
    );

    function setUp() public {
        vm.chainId(44005);
        vm.warp(1_800_000_000);
        (recipient, recipientPk) = makeAddrAndKey("recipient");

        PayGuardRegistry registry = new PayGuardRegistry();
        settlement = new PayGuardSettlement(IPayGuardRegistry(address(registry)));
        inbox = new PayGuardInbox(settlement);
        token = new MockERC20();
        token.mint(payer, 1_000 * ONE);
        vm.prank(payer);
        token.approve(address(settlement), type(uint256).max);
    }

    // ---------------------------------------------------------------- helpers

    function _req(uint256 amount, bytes32 nonce, address forPayer)
        internal
        view
        returns (PayGuardSettlement.PaymentRequest memory)
    {
        return PayGuardSettlement.PaymentRequest({
            recipient: recipient,
            payer: forPayer,
            chainId: block.chainid,
            token: address(token),
            amount: amount,
            paymentRef: "INV-77",
            purpose: "Logo design",
            expiresAt: block.timestamp + 1 days,
            nonce: nonce
        });
    }

    function _sign(PayGuardSettlement.PaymentRequest memory r) internal view returns (bytes memory) {
        (uint8 v, bytes32 rr, bytes32 s) = vm.sign(recipientPk, settlement.hashRequest(r));
        return abi.encodePacked(rr, s, v);
    }

    // ---------------------------------------------------------------- publishing

    function test_Publish_AddressedRequest_EmitsEverythingAPayerNeeds() public {
        PayGuardSettlement.PaymentRequest memory r = _req(25 * ONE, NONCE, payer);
        bytes memory sig = _sign(r);
        bytes32 h = settlement.hashRequest(r);

        vm.expectEmit(true, true, true, true, address(inbox));
        emit RequestPublished(h, recipient, payer, address(token), 25 * ONE, r.expiresAt, NONCE, "INV-77", "Logo design", sig);
        vm.prank(recipient);
        bytes32 got = inbox.publish(r, sig);
        assertEq(got, h);
    }

    function test_Publish_PublicRequest_HasZeroPayer() public {
        PayGuardSettlement.PaymentRequest memory r = _req(5 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        bytes32 h = settlement.hashRequest(r);

        vm.expectEmit(true, true, true, true, address(inbox));
        emit RequestPublished(h, recipient, address(0), address(token), 5 * ONE, r.expiresAt, NONCE, "INV-77", "Logo design", sig);
        vm.prank(recipient);
        inbox.publish(r, sig);
    }

    function test_Publish_DoesNotChangeSettlementState() public {
        PayGuardSettlement.PaymentRequest memory r = _req(10 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        vm.prank(recipient);
        bytes32 h = inbox.publish(r, sig);

        assertFalse(settlement.isPaid(h));
        assertFalse(settlement.consumed(recipient, NONCE));
        // ...and the request can still be paid normally afterwards.
        vm.prank(payer);
        settlement.settle(r, sig);
        assertEq(token.balanceOf(recipient), 10 * ONE);
        assertTrue(settlement.isPaid(h));
    }

    function test_Publish_TwiceIsAllowedAndEmitsTwice() public {
        PayGuardSettlement.PaymentRequest memory r = _req(1 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        vm.recordLogs();
        vm.startPrank(recipient);
        inbox.publish(r, sig);
        inbox.publish(r, sig);
        vm.stopPrank();
        assertEq(vm.getRecordedLogs().length, 2); // readers de-duplicate by requestHash
    }

    function test_Publish_HasNoFundsAndNoAdmin() public view {
        assertEq(address(inbox).balance, 0);
        assertEq(token.balanceOf(address(inbox)), 0);
        assertEq(address(inbox.settlement()), address(settlement));
    }

    // ---------------------------------------------------------------- who can publish

    function test_Publish_OnlyTheRecipientCanPublish() public {
        PayGuardSettlement.PaymentRequest memory r = _req(1 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        vm.prank(stranger);
        vm.expectRevert(PayGuardInbox.NotRecipient.selector);
        inbox.publish(r, sig);

        vm.prank(payer); // not even the intended payer
        vm.expectRevert(PayGuardInbox.NotRecipient.selector);
        inbox.publish(r, sig);
    }

    function test_Publish_SmartWalletRecipient() public {
        // An ERC-1271 wallet as recipient publishes through the wallet itself (msg.sender == recipient).
        address wallet = address(new Wallet1271Local(recipient));
        PayGuardSettlement.PaymentRequest memory r = _req(3 * ONE, NONCE, address(0));
        r.recipient = wallet;
        bytes memory sig = _sign(r);
        vm.prank(wallet);
        bytes32 h = inbox.publish(r, sig);
        assertEq(h, settlement.hashRequest(r));
    }

    // ---------------------------------------------------------------- invalid requests never get published

    function test_Publish_RejectsTamperedSignature() public {
        PayGuardSettlement.PaymentRequest memory r = _req(10 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        r.amount = 11 * ONE; // changed after signing
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(PayGuardInbox.RequestRejected.selector, PayGuardSettlement.Status.InvalidSignature));
        inbox.publish(r, sig);
    }

    function test_Publish_RejectsSignatureFromAnotherKey() public {
        PayGuardSettlement.PaymentRequest memory r = _req(10 * ONE, NONCE, address(0));
        (uint8 v, bytes32 rr, bytes32 s) = vm.sign(uint256(keccak256("someone else")), settlement.hashRequest(r));
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(PayGuardInbox.RequestRejected.selector, PayGuardSettlement.Status.InvalidSignature));
        inbox.publish(r, abi.encodePacked(rr, s, v));
    }

    function test_Publish_RejectsExpired() public {
        PayGuardSettlement.PaymentRequest memory r = _req(1 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        vm.warp(r.expiresAt + 1);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(PayGuardInbox.RequestRejected.selector, PayGuardSettlement.Status.Expired));
        inbox.publish(r, sig);
    }

    function test_Publish_RejectsWrongChain() public {
        PayGuardSettlement.PaymentRequest memory r = _req(1 * ONE, NONCE, address(0));
        r.chainId = 1;
        bytes memory sig = _sign(r);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(PayGuardInbox.RequestRejected.selector, PayGuardSettlement.Status.WrongChain));
        inbox.publish(r, sig);
    }

    function test_Publish_RejectsAlreadyPaid() public {
        PayGuardSettlement.PaymentRequest memory r = _req(1 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        vm.prank(payer);
        settlement.settle(r, sig);
        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(PayGuardInbox.RequestRejected.selector, PayGuardSettlement.Status.NonceUsed));
        inbox.publish(r, sig);
    }

    function test_Publish_RejectsCancelled() public {
        PayGuardSettlement.PaymentRequest memory r = _req(1 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        vm.startPrank(recipient);
        settlement.cancelRequest(NONCE);
        vm.expectRevert(abi.encodeWithSelector(PayGuardInbox.RequestRejected.selector, PayGuardSettlement.Status.NonceUsed));
        inbox.publish(r, sig);
        vm.stopPrank();
    }

    function test_Publish_RejectsZeroAmountAndSelfPayer() public {
        // Signatures are computed first: an external call made while building the arguments would
        // consume the prank and the expectRevert.
        PayGuardSettlement.PaymentRequest memory z = _req(0, NONCE, address(0));
        bytes memory zSig = _sign(z);
        PayGuardSettlement.PaymentRequest memory s = _req(1 * ONE, keccak256("self"), recipient); // payer == recipient
        bytes memory sSig = _sign(s);

        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(PayGuardInbox.RequestRejected.selector, PayGuardSettlement.Status.InvalidRequest));
        inbox.publish(z, zSig);

        vm.prank(recipient);
        vm.expectRevert(abi.encodeWithSelector(PayGuardInbox.RequestRejected.selector, PayGuardSettlement.Status.InvalidRequest));
        inbox.publish(s, sSig);
    }

    // ---------------------------------------------------------------- text limits (bounds what an attacker can emit)

    function test_Publish_TextLimits_ExactLimitOkOneOverReverts() public {
        PayGuardSettlement.PaymentRequest memory r = _req(1 * ONE, NONCE, address(0));
        r.paymentRef = string(new bytes(64));
        r.purpose = string(new bytes(140));
        bytes memory sig = _sign(r);
        vm.prank(recipient);
        inbox.publish(r, sig); // exactly at both limits

        PayGuardSettlement.PaymentRequest memory longRef = _req(1 * ONE, keccak256("a"), address(0));
        longRef.paymentRef = string(new bytes(65));
        bytes memory refSig = _sign(longRef);
        PayGuardSettlement.PaymentRequest memory longPurpose = _req(1 * ONE, keccak256("b"), address(0));
        longPurpose.purpose = string(new bytes(141));
        bytes memory purposeSig = _sign(longPurpose);

        vm.prank(recipient);
        vm.expectRevert(PayGuardInbox.TextTooLong.selector);
        inbox.publish(longRef, refSig);

        vm.prank(recipient);
        vm.expectRevert(PayGuardInbox.TextTooLong.selector);
        inbox.publish(longPurpose, purposeSig);
    }

    function test_Publish_TextLimitsCountBytesNotCharacters() public {
        PayGuardSettlement.PaymentRequest memory r = _req(1 * ONE, NONCE, address(0));
        // 36 emoji x 4 bytes = 144 bytes > 140, but only 36 characters.
        bytes memory emoji;
        for (uint256 i = 0; i < 36; i++) emoji = bytes.concat(emoji, bytes(unicode"🎨"));
        r.purpose = string(emoji);
        bytes memory sig = _sign(r);
        vm.prank(recipient);
        vm.expectRevert(PayGuardInbox.TextTooLong.selector);
        inbox.publish(r, sig);
    }

    // ---------------------------------------------------------------- tamper fuzz + gas

    /// @dev Mutating ANY signed field after signing means the request can no longer be published.
    function testFuzz_AnyFieldTamperCannotBePublished(uint8 field, uint256 salt) public {
        PayGuardSettlement.PaymentRequest memory r = _req(50 * ONE, NONCE, address(0));
        bytes memory sig = _sign(r);
        address other = address(uint160(uint256(keccak256(abi.encode(salt)))));
        vm.assume(other != address(0) && other != recipient && other != address(token));

        uint256 f = field % 8;
        if (f == 0) r.payer = other;
        else if (f == 1) r.chainId = r.chainId + 1 + (salt % 1000);
        else if (f == 2) r.token = other;
        else if (f == 3) r.amount = r.amount + 1 + (salt % 1_000_000);
        else if (f == 4) r.paymentRef = "INV-9999";
        else if (f == 5) r.purpose = "Different purpose";
        else if (f == 6) r.expiresAt = r.expiresAt + 1 + (salt % 1000);
        else r.nonce = keccak256(abi.encode("other", salt));

        vm.prank(recipient);
        vm.expectRevert();
        inbox.publish(r, sig);
    }

    function test_Publish_GasIsModest() public {
        PayGuardSettlement.PaymentRequest memory r = _req(25 * ONE, NONCE, payer);
        bytes memory sig = _sign(r);
        vm.prank(recipient);
        uint256 before = gasleft();
        inbox.publish(r, sig);
        uint256 used = before - gasleft();
        emit log_named_uint("publish gas", used);
        assertLt(used, 120_000); // an event, not storage: far below the ~400k a storage write would cost
    }
}

/// @dev Minimal ERC-1271 wallet (only the signature check is needed here).
contract Wallet1271Local {
    address public immutable SIGNER;

    constructor(address signer_) {
        SIGNER = signer_;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        if (signature.length != 65) return 0xffffffff;
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);
        return ecrecover(hash, v, r, s) == SIGNER ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}
