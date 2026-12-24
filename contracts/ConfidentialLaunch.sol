// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {FHE, externalEuint64, euint64, ebool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

error TestnetOnly();
error NotAllowed();
error BadTerms();
error WrongPhase();
error AlreadyUsed();
error InvalidInput();
error MissingDeposit();

/// @notice Sale-specific test credits with six decimals. No redemption or bridge.
/// A fixed faucet grant is reserved for the holder's own bid until escrowed.
/// Only the originating sale can debit this grant, exactly once per holder.
/// Refunds and proceeds are ordinary confidential transfers of test credits.
contract LaunchCash is ERC7984, ZamaBscConfig {
    uint64 public constant DEPOSIT = 45_000_000;
    address public sale;
    mapping(address => bool) public funded;
    mapping(address => bool) public spent;

    constructor() ERC7984("Launch test credits", "cUSD", "") {
        if (block.chainid != 97 && block.chainid != 31337) revert TestnetOnly();
        sale = msg.sender;
    }

    function fund() external {
        if (funded[msg.sender]) revert AlreadyUsed();
        if (block.timestamp >= ConfidentialLaunch(sale).deadline()) revert WrongPhase();
        funded[msg.sender] = true;
        _mint(msg.sender, FHE.asEuint64(DEPOSIT));
    }

    function escrow(address holder) external {
        if (msg.sender != sale) revert NotAllowed();
        if (!funded[holder] || spent[holder]) revert MissingDeposit();
        spent[holder] = true;
        _transfer(holder, sale, FHE.asEuint64(DEPOSIT));
    }

    function _update(address from, address to, euint64 amount) internal override returns (euint64) {
        if (from != address(0) && funded[from] && !spent[from] &&
            block.timestamp < ConfidentialLaunch(sale).deadline()) revert NotAllowed();
        return super._update(from, to, amount);
    }
}

/// @notice BSC testnet only. A single fixed-price, threshold-based subscription.
/// Neither the threshold flag nor individual inputs are publicly decrypted.
/// Aggregate revenue is paid once, independently of the order of claims.
/// Public addresses, deadlines, transaction timing and counts are intentional.
contract ConfidentialLaunch is ERC7984, ZamaBscConfig, ReentrancyGuard {
    uint64 public constant LOT_COST = 450_000;
    uint64 public constant LOT_UNITS = 100_000_000_000;
    uint64 public constant MAX_LOTS = 100;
    uint64 public constant MIN_DEMAND = 50;
    uint64 public constant CAPACITY = 64;
    uint64 public constant INVENTORY = 1_000_000_000_000_000;

    address public creator;
    LaunchCash public cash;
    uint256 public deadline;
    uint256 public count;
    bool public finalized;
    mapping(address => bool) public hasBid;
    mapping(address => bool) public claimed;
    euint64 private demand;
    ebool private success;
    struct Result {euint64 requested; euint64 allocated; euint64 paid; euint64 refund; euint64 tokens;}
    mapping(address => Result) private receipts;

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
        cash = new LaunchCash();
        demand = FHE.asEuint64(0);
        FHE.allowThis(demand);
        // 64 x 100 lots x 100,000 tokens fits inside the one billion inventory.
        // No recovery function for unallocated demo inventory.
        _mint(address(this), FHE.asEuint64(INVENTORY));
        emit Opened(msg.sender, address(cash), deadline);
    }

    function bid(externalEuint64 input, bytes calldata proof) external nonReentrant {
        if (block.timestamp >= deadline || count >= CAPACITY) revert WrongPhase();
        if (hasBid[msg.sender]) revert AlreadyUsed();
        if (proof.length == 0) revert InvalidInput();
        euint64 order = FHE.fromExternal(input, proof);
        // Never branch or emit events based on a private value. Zero and out-of-range
        // orders add no demand and receive a full refund at settlement.
        euint64 valid = FHE.select(FHE.le(order, MAX_LOTS), order, FHE.asEuint64(0));
        hasBid[msg.sender] = true;
        ++count;
        cash.escrow(msg.sender);
        receipts[msg.sender].requested = _own(valid);
        demand = FHE.add(demand, valid);
        FHE.allowThis(demand);
        emit BidAccepted(msg.sender);
    }

    /// @dev Anyone can trigger settlement. O(1), with no array of bidders to iterate.
    function finalize() external nonReentrant {
        if (block.timestamp < deadline || finalized) revert WrongPhase();
        finalized = true;
        success = FHE.ge(demand, MIN_DEMAND);
        FHE.allowThis(success);
        if (count != 0) {
            euint64 revenue = FHE.select(success, FHE.mul(demand, LOT_COST), FHE.asEuint64(0));
            FHE.allowTransient(revenue, address(cash));
            cash.confidentialTransfer(creator, revenue);
        }
        emit Closed(count);
    }

    function claim() external nonReentrant {
        if (!finalized || !hasBid[msg.sender]) revert WrongPhase();
        if (claimed[msg.sender]) revert AlreadyUsed();
        claimed[msg.sender] = true;
        Result storage r = receipts[msg.sender];
        r.allocated = _own(FHE.select(success, r.requested, FHE.asEuint64(0)));
        r.paid = _own(FHE.mul(r.allocated, LOT_COST));
        r.refund = _own(FHE.sub(FHE.asEuint64(LOT_COST * MAX_LOTS), r.paid));
        r.tokens = _own(FHE.mul(r.allocated, LOT_UNITS));
        // Both transfers run even if their encrypted amount is zero.
        FHE.allowTransient(r.refund, address(cash));
        cash.confidentialTransfer(msg.sender, r.refund);
        _transfer(address(this), msg.sender, r.tokens);
        emit Claimed(msg.sender);
    }

    function _own(euint64 value) private returns (euint64) {
        FHE.allowThis(value);
        FHE.allow(value, msg.sender);
        return value;
    }

    /// @dev Handles can be read by anyone. The bidder alone gets user-decryption rights.
    function resultOf(address bidder) external view returns (
        euint64 requested, euint64 allocated, euint64 paid, euint64 refund, euint64 tokens
    ) {
        Result storage r = receipts[bidder];
        return (r.requested, r.allocated, r.paid, r.refund, r.tokens);
    }
}
