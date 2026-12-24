// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {FHE, externalEuint64, euint64, euint32, euint16, ebool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {
    TestnetOnly, NotAllowed, BadTerms, WrongPhase, AlreadyUsed, InvalidInput
} from "./ConfidentialLaunch.sol";

/// @notice BSC testnet confidential fixed-price subscription. Bids are in whole
/// lots, allocations in hundredths of lots, payments and tokens in base units.
/// The minimum-demand flag, denominator and running proceeds have no user ACL.
/// Addresses, timestamps, counts and logo are public. The creator receives one
/// aggregate cUSDCMock transfer after the last claim. Small groups can still infer
/// information from their own results and that aggregate.
contract ConfidentialLaunchV3 is ERC7984, ZamaBscConfig, ReentrancyGuard {
    uint8 public constant version = 3;
    uint64 public constant OFFER_LOTS = 100;
    uint64 public constant LOT_COST = 450_000;
    uint64 public constant LOT_UNITS = 100_000_000_000;
    uint64 public constant MAX_LOTS = 100;
    uint64 public constant MIN_DEMAND = 50;
    uint64 public constant CAPACITY = 64;
    uint64 public constant INVENTORY = 1_000_000_000_000_000;

    address public creator;
    // Zama's six-decimal BSC testnet cUSDCMock. The wrapper is an upgradeable
    // dependency. Clients also check its implementation before signing.
    IERC7984 public constant cash = IERC7984(0xbD875FBC6048461f703691793049Da082CeF9e78);
    uint64 public constant DEPOSIT = LOT_COST * MAX_LOTS;
    mapping(address => euint64) public escrowOf;
    uint256 public deadline;
    uint256 public count;
    uint256 public claimedCount;
    bytes32 public logo;
    bool public finalized;
    mapping(address => bool) public hasBid;
    mapping(address => bool) public claimed;
    euint64 private demand;
    ebool private success;
    euint32 private denominator;
    euint64 private proceeds;
    struct Result {euint64 requested; euint64 allocated; euint64 paid; euint64 refund; euint64 tokens;}
    mapping(address => Result) private receipts;

    event LogoSet(bytes32 logo);
    event Opened(address indexed creator, address indexed cash, uint256 deadline);
    event BidAccepted(address indexed bidder);
    event Closed(uint256 participants);
    event Claimed(address indexed bidder);

    constructor(string memory title, string memory ticker, uint32 durationSeconds)
      ERC7984(title, ticker, "") {
        if (block.chainid != 97 && block.chainid != 31337) revert TestnetOnly();
        if (durationSeconds < 120 || durationSeconds > 1 days ||
            bytes(title).length < 1 || bytes(title).length > 32 ||
            bytes(ticker).length < 1 || bytes(ticker).length > 10) revert BadTerms();
        for (uint256 i; i < bytes(ticker).length; ++i) {
            bytes1 x = bytes(ticker)[i];
            if (!((x >= "A" && x <= "Z") || (x >= "0" && x <= "9"))) revert BadTerms();
        }
        creator = msg.sender;
        deadline = block.timestamp + durationSeconds;
        if (block.chainid == 97 && address(cash).codehash !=
            0x4dd1ec8423d73471628d29a7581964d9133e1b2ba7922f242d2a7466fc61af83) revert BadTerms();
        if (cash.decimals() != 6) revert BadTerms();
        demand = FHE.asEuint64(0);
        FHE.allowThis(demand);
        // At most 100 lots of 100,000 tokens can be allocated from this inventory.
        // No recovery function for unallocated demo inventory.
        _mint(address(this), FHE.asEuint64(INVENTORY));
        emit Opened(msg.sender, address(cash), deadline);
    }

    /// @notice Optional public 16x16 monochrome logo, set at most once.
    function setLogo(bytes32 newLogo) external {
        if (msg.sender != creator) revert NotAllowed();
        if (logo != bytes32(0)) revert AlreadyUsed();
        if (newLogo == bytes32(0)) revert InvalidInput();
        logo = newLogo;
        emit LogoSet(newLogo);
    }

    /// @notice Authorize this contract temporarily on cUSDCMock before bidding.
    /// Only this caller's first bid can pull funds and only into this escrow.
    /// An underfunded entry still consumes one slot. Its effective order, refund
    /// and allocation are all zero. Decrypt escrowOf to confirm funding.
    function bid(externalEuint64 input, bytes calldata proof) external nonReentrant {
        if (block.timestamp >= deadline || count >= CAPACITY) revert WrongPhase();
        if (hasBid[msg.sender]) revert AlreadyUsed();
        if (proof.length == 0) revert InvalidInput();
        euint64 order = FHE.fromExternal(input, proof);
        hasBid[msg.sender] = true;
        ++count;

        // EIP-7984 can report success with zero transferred. Only the encrypted
        // amount actually received backs a bid. No conditional event or revert
        // discloses whether the wallet had enough funds.
        euint64 amount = FHE.asEuint64(DEPOSIT);
        FHE.allowTransient(amount, address(cash));
        euint64 received = cash.confidentialTransferFrom(msg.sender, address(this), amount);
        FHE.allowThis(received);
        escrowOf[msg.sender] = received;

        ebool funded = FHE.eq(received, DEPOSIT);
        ebool eligible = FHE.and(funded, FHE.le(order, MAX_LOTS));
        euint64 valid = FHE.select(eligible, order, FHE.asEuint64(0));
        receipts[msg.sender].requested = _own(valid, msg.sender);
        demand = FHE.add(demand, valid);
        FHE.allowThis(demand);
        emit BidAccepted(msg.sender);
    }

    /// @dev Freeze encrypted settlement inputs in constant work, even for an empty sale.
    function finalize() external nonReentrant {
        if (block.timestamp < deadline || finalized) revert WrongPhase();
        finalized = true;
        success = FHE.ge(demand, MIN_DEMAND);
        denominator = FHE.asEuint32(FHE.max(demand, OFFER_LOTS));
        proceeds = FHE.asEuint64(0);
        FHE.allowThis(success);
        FHE.allowThis(denominator);
        FHE.allowThis(proceeds);
        emit Closed(count);
    }

    function claim() external nonReentrant {
        _claim(msg.sender);
    }

    /// @notice Anyone can finish settlement. Only the bidder receives the
    /// individual assets and user-decryption rights, regardless of gas payer.
    function claimFor(address bidder) external nonReentrant {
        _claim(bidder);
    }

    function _claim(address bidder) private {
        if (!finalized || !hasBid[bidder]) revert WrongPhase();
        if (claimed[bidder]) revert AlreadyUsed();
        claimed[bidder] = true;
        ++claimedCount;
        Result storage r = receipts[bidder];
        r.allocated = _own(FHE.select(success, _allocation(r.requested), FHE.asEuint64(0)), bidder);
        r.paid = _own(FHE.mul(r.allocated, LOT_COST / 100), bidder);
        r.refund = _own(FHE.sub(escrowOf[bidder], r.paid), bidder);
        r.tokens = _own(FHE.mul(r.allocated, LOT_UNITS / 100), bidder);
        // Both transfers run even if their encrypted amount is zero.
        FHE.allowTransient(r.refund, address(cash));
        cash.confidentialTransfer(bidder, r.refund);
        _transfer(address(this), bidder, r.tokens);

        // Independent rounding can leave unsold fractions. Pay only the sum
        // actually charged and never send individual payments to the creator.
        euint64 accrued = FHE.add(proceeds, r.paid);
        if (claimedCount == count) {
            FHE.allowTransient(accrued, address(cash));
            cash.confidentialTransfer(creator, accrued);
        } else {
            proceeds = accrued;
            FHE.allowThis(accrued);
        }
        emit Claimed(bidder);
    }

    /// @dev Exact floor(request * 10,000 / max(total demand, 100)). Zama
    /// supports division by a public scalar only, so perform binary long
    /// division on encrypted values. The numerator is at most 1,000,000,
    /// the largest shifted denominator is 6,400 << 13, and the quotient
    /// is at most 10,000. These bounds fit 32, 32 and 14 bits respectively.
    function _allocation(euint64 requested) private returns (euint64) {
        euint32 remaining = FHE.mul(FHE.asEuint32(requested), uint32(OFFER_LOTS * 100));
        euint16 quotient = FHE.asEuint16(0);
        euint32 divisor = denominator;
        for (uint8 bit = 14; bit > 0;) {
            unchecked { --bit; }
            euint32 candidate = bit == 0 ? divisor : FHE.shl(divisor, bit);
            ebool fits = FHE.ge(remaining, candidate);
            // Compare and subtract in parallel. Wrapped differences are
            // discarded by encrypted selection. Only public loop state branches.
            if (bit != 0) remaining = FHE.select(fits, FHE.sub(remaining, candidate), remaining);
            quotient = FHE.select(fits, FHE.or(quotient, uint16(1) << bit), quotient);
        }
        return FHE.asEuint64(quotient);
    }

    function _own(euint64 value, address bidder) private returns (euint64) {
        FHE.allowThis(value);
        FHE.allow(value, bidder);
        return value;
    }

    /// @dev A sale and its issued asset share a contract. Disable the optional
    /// public disclosure helper to prevent accidentally publishing sale fields.
    function requestDiscloseEncryptedAmount(euint64) public pure override {
        revert NotAllowed();
    }

    /// @dev Handles can be read by anyone. The bidder alone gets user-decryption rights.
    function resultOf(address bidder) external view returns (
        euint64 requested, euint64 allocated, euint64 paid, euint64 refund, euint64 tokens
    ) {
        Result storage r = receipts[bidder];
        return (r.requested, r.allocated, r.paid, r.refund, r.tokens);
    }
}
