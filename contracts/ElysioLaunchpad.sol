// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {Context} from "@openzeppelin/contracts/utils/Context.sol";
import {ERC2771Context} from "@openzeppelin/contracts/metatx/ERC2771Context.sol";
import {ERC2771Forwarder} from "@openzeppelin/contracts/metatx/ERC2771Forwarder.sol";

struct TokenProfile {
    string name;
    string symbol;
    string description;
    string logo;
    string website;
    string social;
}

/// A fixed supply, transferable ERC-20 with its own continuous HYPE market.
contract ElysioMarket is ERC20, ERC2771Context, ReentrancyGuard {
    uint256 public constant SUPPLY = 1_000_000_000 ether;
    uint256 public constant VIRTUAL_HYPE = 10 ether;
    address public constant TREASURY = 0x0aA6Ad9c88F570f0D70eC289Dc1bAba74C39dC51;
    uint16 public immutable buyFeeBps;
    uint16 public immutable sellFeeBps;
    uint256 public totalFees;
    mapping(address => uint256) public claimable;
    event FeesPaid(address indexed recipient, uint256 hype);
    address public immutable launchpad;
    address public immutable creator;
    uint256 public immutable createdAt;
    TokenProfile private details;
    uint256 public inventory = SUPPLY;
    uint256 public reserve;
    uint256 public trades;

    // A bounded history keeps the public market page readable without an external indexer.
    struct Trade {
        address trader;
        uint48 time;
        bool buy;
        uint128 tokens;
        uint128 hype;
    }
    Trade[48] private recent;
    event Swap(
        address indexed trader,
        bool buy,
        uint256 tokens,
        uint256 hype,
        uint256 fee,
        uint256 reserveAfter,
        uint256 inventoryAfter
    );

    constructor(address creator_, TokenProfile memory profile_, uint16 buyBps, uint16 sellBps, address forwarder)
        ERC20(profile_.name, profile_.symbol)
        ERC2771Context(forwarder)
    {
        require(buyBps < 10000 && sellBps < 10000, "Fee must be below 100%");
        buyFeeBps = buyBps;
        sellFeeBps = sellBps;
        launchpad = msg.sender;
        creator = creator_;
        createdAt = block.timestamp;
        details = profile_;
        _mint(address(this), SUPPLY);
    }

    function _msgSender() internal view override(Context, ERC2771Context) returns (address) {
        return ERC2771Context._msgSender();
    }

    function _msgData() internal view override(Context, ERC2771Context) returns (bytes calldata) {
        return ERC2771Context._msgData();
    }

    function _contextSuffixLength() internal view override(Context, ERC2771Context) returns (uint256) {
        return ERC2771Context._contextSuffixLength();
    }

    function contractURI() external view returns (string memory) {
        return string.concat("https://www.elysio.io/api/elysio/tokens/", Strings.toHexString(address(this)));
    }

    function profile() external view returns (TokenProfile memory) {
        return details;
    }

    function history() external view returns (Trade[] memory rows) {
        uint256 count = Math.min(trades, recent.length);
        rows = new Trade[](count);
        for (uint256 i; i < count; ++i) {
            rows[i] = recent[(trades - count + i) % recent.length];
        }
    }

    function quoteBuy(uint256 hype) public view returns (uint256) {
        uint256 net = hype - Math.mulDiv(hype, buyFeeBps, 10000);
        return Math.mulDiv(inventory, net, VIRTUAL_HYPE + reserve + net);
    }

    function quoteSell(uint256 tokens) public view returns (uint256) {
        uint256 gross = Math.mulDiv(VIRTUAL_HYPE + reserve, tokens, inventory + tokens);
        return gross - Math.mulDiv(gross, sellFeeBps, 10000);
    }

    function buy(uint256 minTokens, uint256 deadline) external payable nonReentrant {
        require(block.timestamp <= deadline && minTokens != 0, "Invalid buy limit");
        uint256 out = quoteBuy(msg.value);
        require(out >= minTokens, "Buy below minimum");
        inventory -= out;
        uint256 fee = Math.mulDiv(msg.value, buyFeeBps, 10000);
        reserve += msg.value - fee;
        _accrue(fee);
        _transfer(address(this), _msgSender(), out);
        _record(true, out, msg.value, fee);
    }

    function sell(uint256 tokens, uint256 minHype, uint256 deadline) external nonReentrant {
        require(block.timestamp <= deadline && minHype != 0, "Invalid sell limit");
        uint256 gross = Math.mulDiv(VIRTUAL_HYPE + reserve, tokens, inventory + tokens);
        uint256 fee = Math.mulDiv(gross, sellFeeBps, 10000);
        uint256 out = gross - fee;
        require(out >= minHype && gross <= reserve, "Sell below minimum or reserve");
        _transfer(_msgSender(), address(this), tokens);
        inventory += tokens;
        reserve -= gross;
        _accrue(fee);
        _record(false, tokens, out, fee);
        (bool paid,) = payable(_msgSender()).call{value: out}("");
        require(paid, "HYPE payment failed");
    }

    function _accrue(uint256 fee) private {
        if (fee == 0) return;
        uint256 previous = totalFees;
        totalFees += fee;
        // Allocate rounding dust across trades, preserving the cumulative 80/20 split.
        uint256 protocol = Math.mulDiv(totalFees, 4, 5) - Math.mulDiv(previous, 4, 5);
        claimable[TREASURY] += protocol;
        claimable[creator] += fee - protocol;
    }

    function payFees(address payable recipient) external nonReentrant {
        uint256 amount = claimable[recipient];
        require(amount != 0, "No fees available");
        claimable[recipient] = 0;
        (bool paid,) = recipient.call{value: amount}("");
        require(paid, "Fee payment failed");
        emit FeesPaid(recipient, amount);
    }

    function _record(bool buySide, uint256 tokens, uint256 hype, uint256 fee) private {
        require(hype <= type(uint128).max, "HYPE amount too large");
        recent[trades % recent.length] =
            Trade(_msgSender(), uint48(block.timestamp), buySide, uint128(tokens), uint128(hype));
        ++trades;
        emit Swap(_msgSender(), buySide, tokens, hype, fee, reserve, inventory);
    }
}

contract ElysioLaunchpad is ERC2771Context {
    string public constant name = "Elysio";
    address private forwarder;

    constructor() ERC2771Context(address(0)) {
        forwarder = address(new ERC2771Forwarder("Elysio Launchpad"));
    }

    function trustedForwarder() public view override returns (address) {
        return forwarder;
    }
    address[] public markets;
    mapping(address => bool) public isMarket;
    mapping(address => mapping(bytes32 => address)) public launches;
    event MarketCreated(address indexed market, address indexed creator, bytes32 indexed launchId);

    function count() external view returns (uint256) {
        return markets.length;
    }

    function launch(bytes32 launchId, TokenProfile calldata p, uint16 buyBps, uint16 sellBps)
        external
        returns (address)
    {
        require(
            launchId != bytes32(0) && launches[_msgSender()][launchId] == address(0),
            "Launch already exists or invalid ID"
        );
        require(bytes(p.name).length != 0 && bytes(p.name).length <= 64, "Invalid name");
        require(bytes(p.symbol).length != 0 && bytes(p.symbol).length <= 10, "Invalid ticker");
        for (uint256 i; i < bytes(p.symbol).length; ++i) {
            bytes1 c = bytes(p.symbol)[i];
            require((c >= "A" && c <= "Z") || (c >= "0" && c <= "9"), "Invalid ticker");
        }
        require(
            bytes(p.description).length <= 500 && bytes(p.logo).length <= 300 && bytes(p.website).length <= 250
                && bytes(p.social).length <= 250,
            "Profile too long"
        );
        address market = address(new ElysioMarket(_msgSender(), p, buyBps, sellBps, trustedForwarder()));
        launches[_msgSender()][launchId] = market;
        markets.push(market);
        isMarket[market] = true;
        emit MarketCreated(market, _msgSender(), launchId);
        return market;
    }
}
