// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PayGuardSettlement} from "./PayGuardSettlement.sol";

/// @title PayGuardInbox
/// @notice A public, on-chain "delivery" channel for recipient-signed payment requests.
///
///         A recipient publishes a request they signed. The contract checks it with
///         `PayGuardSettlement.checkRequest` (valid signature, right chain, not expired, nonce unused)
///         and then emits an event carrying the whole signed request. Payers' apps read those events:
///           - requests with a specific `payer` show up for that wallet,
///           - requests with no payer (address(0)) are open to anyone and appear on a public board.
///
/// @dev    Design choices:
///         - EVENTS, NOT STORAGE. A request is ~600 bytes. Writing that to storage costs ~20-30x more gas
///           than emitting it, and nothing on-chain needs to read it back. Status (paid / cancelled) is
///           already tracked by PayGuardSettlement, so nothing is duplicated here.
///         - Only the recipient can publish their own request, so spammers pay gas for every item.
///         - It never touches tokens, holds no funds, and has no owner or admin.
///         - Publishing is PUBLIC and PERMANENT: amount, purpose and payer are visible to everyone.
///           Recipients who want privacy share the link or QR code instead.
contract PayGuardInbox {
    PayGuardSettlement public immutable settlement;

    uint256 public constant MAX_REFERENCE_BYTES = 64;
    uint256 public constant MAX_PURPOSE_BYTES = 140;

    /// @dev `chainId` is not in the event: `checkRequest` already requires it to equal block.chainid.
    event RequestPublished(
        bytes32 indexed requestHash,
        address indexed recipient,
        address indexed payer, // address(0) = open to anyone
        address token,
        uint256 amount,
        uint256 expiresAt,
        bytes32 nonce,
        string paymentRef,
        string purpose,
        bytes signature
    );

    error NotRecipient();
    error TextTooLong();
    /// @dev The settlement contract would not accept this request. `status` says why (expired, cancelled, ...).
    error RequestRejected(PayGuardSettlement.Status status);

    constructor(PayGuardSettlement settlement_) {
        settlement = settlement_;
    }

    /// @notice Publish a request you signed. Reverts unless it could be paid right now.
    function publish(PayGuardSettlement.PaymentRequest calldata r, bytes calldata signature)
        external
        returns (bytes32 requestHash)
    {
        if (msg.sender != r.recipient) revert NotRecipient();
        if (bytes(r.paymentRef).length > MAX_REFERENCE_BYTES || bytes(r.purpose).length > MAX_PURPOSE_BYTES) {
            revert TextTooLong();
        }

        // A request open to anyone is checked as if some unrelated wallet were paying it.
        address payerForCheck = r.payer == address(0) ? address(0xdEaD) : r.payer;
        PayGuardSettlement.Status status;
        (status, requestHash) = settlement.checkRequest(r, signature, payerForCheck);
        if (status != PayGuardSettlement.Status.Ok) revert RequestRejected(status);

        _emit(requestHash, r, signature);
    }

    function _emit(bytes32 requestHash, PayGuardSettlement.PaymentRequest calldata r, bytes calldata signature)
        private
    {
        emit RequestPublished(
            requestHash, r.recipient, r.payer, r.token, r.amount, r.expiresAt, r.nonce, r.paymentRef, r.purpose, signature
        );
    }
}
