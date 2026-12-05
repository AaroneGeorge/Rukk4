// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import {IRukka, IRukkaErrors} from "./interfaces/IRukka.sol";
import {DnsName} from "./lib/DnsName.sol";
import {EnsRead} from "./lib/EnsRead.sol";
import {OwnedAccounts} from "./lib/OwnedAccounts.sol";
import {PaymentPreference} from "./lib/PaymentPreference.sol";

/// @title Rukka: cheques payable to an ENS name, never to an address
// At cash time the contract reads the payee name through the ENS Universal Resolver: who may cash
// (ENSIP-28 consent), where the money goes (the address record that day) and which coin (ENSIP-31).
// No owner, no admin, no upgrade.
contract Rukka is IRukka, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint256 public constant NO_PREFERENCE = type(uint256).max;
    uint256 private constant MAX_LIFE = 365 days;
    string private constant POLICY_KEY = "rukka.policy";
    string private constant PREFERENCE_KEY = "payment-preference";

    address public immutable UNIVERSAL_RESOLVER;
    bytes32 public immutable CONSENT_DOMAIN_SEPARATOR;
    uint256 private immutable COIN_TYPE;

    address[] private _tender;
    mapping(address token => bool) public isTender;

    uint256 public chequeCount;
    mapping(uint256 id => Cheque) private _cheques;
    mapping(bytes32 drawerNode => mapping(address funder => mapping(address token => uint256))) public floatOf;
    mapping(bytes32 drawerNode => mapping(uint256 day => uint256)) public spentOn;
    mapping(address token => uint256) public till;

    struct Payout {
        bytes32 payeeNode;
        address payTo;
        address resolver;
        address tokenOut;
        uint256 prefIndex;
    }

    constructor(address universalResolver, address[] memory tenderTokens) {
        UNIVERSAL_RESOLVER = universalResolver;
        CONSENT_DOMAIN_SEPARATOR = OwnedAccounts.domainSeparator(block.chainid);
        COIN_TYPE = 0x80000000 | block.chainid;

        uint8 decimals;
        for (uint256 i; i < tenderTokens.length; i++) {
            address t = tenderTokens[i];
            if (t == address(0) || isTender[t]) revert IRukkaErrors.NotTender(t);
            uint8 d = IERC20Metadata(t).decimals();
            if (i == 0) decimals = d;
            else if (d != decimals) revert IRukkaErrors.NotTender(t);
            isTender[t] = true;
            _tender.push(t);
        }
    }

    /// @notice Write a personal cheque to a DNS-encoded ENS name; the tokens are pulled from the caller.
    function write(
        bytes calldata payee,
        address token,
        uint256 amount,
        uint64 payableFrom,
        uint64 staleAfter,
        bytes32 memoHash
    ) external nonReentrant returns (uint256 id) {
        _checkTerms(amount, payableFrom, staleAfter);
        bytes32 payeeNode = _requireReadable(payee);
        uint256 received = _pull(token, amount);
        id = _store(
            Cheque({
                writer: msg.sender,
                funder: msg.sender,
                payableFrom: payableFrom,
                staleAfter: staleAfter,
                status: Status.Open,
                token: token,
                amount: received,
                drawerNode: bytes32(0),
                policyHash: bytes32(0),
                memoHash: memoHash,
                payee: payee
            }),
            payeeNode
        );
    }

    /// @notice Write an agent cheque on the float `funder` put behind `drawer`, within the policy on the drawer's name.
    function writeAs(
        bytes calldata drawer,
        address funder,
        bytes32 policyHash,
        bytes calldata payee,
        uint256 amount,
        uint64 payableFrom,
        uint64 staleAfter,
        bytes32 memoHash
    ) external nonReentrant returns (uint256 id) {
        _checkTerms(amount, payableFrom, staleAfter);
        bytes32 payeeNode = _requireReadable(payee);
        bytes32 drawerNode = DnsName.namehash(drawer);
        _requireConsent(drawer, drawerNode, msg.sender);
        Policy memory p = _requirePolicy(drawer, drawerNode, policyHash);
        _spend(drawerNode, funder, p, amount, payableFrom);
        id = _store(
            Cheque({
                writer: msg.sender,
                funder: funder,
                payableFrom: payableFrom,
                staleAfter: staleAfter,
                status: Status.Open,
                token: p.token,
                amount: amount,
                drawerNode: drawerNode,
                policyHash: policyHash,
                memoHash: memoHash,
                payee: payee
            }),
            payeeNode
        );
    }

    /// @notice Cash a cheque as an ENSIP-28 account of its payee; pays the payee's address record.
    function cash(uint256 id, uint256 prefIndex) external nonReentrant {
        Cheque storage c = _cheques[id];
        (bytes memory refusal, Payout memory out) = _evaluate(id, c, msg.sender, prefIndex, false);
        if (refusal.length != 0) _revertWith(refusal);

        c.status = Status.Cashed;
        uint256 amount = c.amount;
        if (out.tokenOut != c.token) {
            till[out.tokenOut] -= amount;
            till[c.token] += amount;
        }
        emit ChequeCashed(id, out.payeeNode, msg.sender, out.payTo, out.tokenOut, prefIndex, out.resolver);
        IERC20(out.tokenOut).safeTransfer(out.payTo, amount);
    }

    /// @notice Stop an open cheque before its date; writer or funder only.
    function stop(uint256 id) external nonReentrant {
        Cheque storage c = _drawersOpenCheque(id);
        if (block.timestamp >= c.payableFrom) revert IRukkaErrors.TooLateToStop(c.payableFrom);
        c.status = Status.Stopped;
        emit ChequeStopped(id, msg.sender);
        _refund(c);
    }

    /// @notice Take back an open cheque after its stale date; writer or funder only.
    function reclaim(uint256 id) external nonReentrant {
        Cheque storage c = _drawersOpenCheque(id);
        if (block.timestamp <= c.staleAfter) revert IRukkaErrors.NotStaleYet(c.staleAfter);
        c.status = Status.Reclaimed;
        emit ChequeReclaimed(id, msg.sender);
        _refund(c);
    }

    /// @notice Put tokens behind a drawer name, credited to the caller's float.
    function fund(bytes calldata drawer, address token, uint256 amount) external nonReentrant {
        bytes32 drawerNode = DnsName.namehash(drawer);
        uint256 received = _pull(token, amount);
        floatOf[drawerNode][msg.sender][token] += received;
        emit FloatChanged(drawerNode, msg.sender, token, SafeCast.toInt256(received));
    }

    /// @notice Withdraw from the caller's own float behind a drawer name.
    function defund(bytes calldata drawer, address token, uint256 amount) external nonReentrant {
        if (amount == 0) revert IRukkaErrors.AmountZero();
        bytes32 drawerNode = DnsName.namehash(drawer);
        uint256 have = floatOf[drawerNode][msg.sender][token];
        if (have < amount) revert IRukkaErrors.FloatTooLow(have, amount);
        floatOf[drawerNode][msg.sender][token] = have - amount;
        emit FloatChanged(drawerNode, msg.sender, token, -SafeCast.toInt256(amount));
        IERC20(token).safeTransfer(msg.sender, amount);
    }

    /// @notice Add tender tokens to the till used for ENSIP-31 payouts. There is no way to withdraw them.
    function stockTill(address token, uint256 amount) external nonReentrant {
        if (!isTender[token]) revert IRukkaErrors.NotTender(token);
        uint256 received = _pull(token, amount);
        till[token] += received;
        emit TillStocked(token, msg.sender, received);
    }

    /// @notice A cheque by id; status None if it does not exist.
    function getCheque(uint256 id) external view returns (Cheque memory) {
        return _cheques[id];
    }

    /// @notice What the contract reads for a name: resolver, payout address, listed accounts, raw records.
    function inspect(bytes calldata name)
        external
        view
        returns (
            bool readable,
            address resolver,
            address payTo,
            address[] memory accounts,
            bytes memory preference,
            bytes memory policy
        )
    {
        bytes32 node = DnsName.namehash(name);
        (readable, payTo, resolver) = EnsRead.payTo(UNIVERSAL_RESOLVER, name, node, COIN_TYPE);
        if (!readable) return (false, address(0), address(0), accounts, "", "");

        // A failed read leaves the value empty.
        (, bytes memory list,) = EnsRead.data(UNIVERSAL_RESOLVER, name, node, _listKey());
        accounts = OwnedAccounts.accounts(list);
        (, preference,) = EnsRead.data(UNIVERSAL_RESOLVER, name, node, PREFERENCE_KEY);
        (, policy,) = EnsRead.data(UNIVERSAL_RESOLVER, name, node, POLICY_KEY);
    }

    /// @notice ENSIP-28 consent of `account` for `name`: 0 VALID, 1 NOT_LISTED, 2 MISSING, 3 EXPIRED, 4 INVALID.
    function consentOf(bytes calldata name, address account) external view returns (uint8 status, uint256 expiresAt) {
        return _consent(name, DnsName.namehash(name), account);
    }

    /// @notice The policy on a drawer's name and its hash; hash 0 when absent or malformed.
    function policyOf(bytes calldata drawer) external view returns (bytes32 hash, Policy memory p) {
        (bool ok, bytes memory record,) = EnsRead.data(UNIVERSAL_RESOLVER, drawer, DnsName.namehash(drawer), POLICY_KEY);
        if (!ok) return (hash, p);
        bool valid;
        (valid, p) = _decodePolicy(record);
        if (valid) hash = keccak256(record);
    }

    /// @notice What cash would do for `casher` now: refusal selector (0 = would pay), payee address, coin, index.
    function quoteCash(uint256 id, address casher)
        external
        view
        returns (bytes4 refusal, address payTo, address tokenOut, uint256 prefIndex)
    {
        (bytes memory r, Payout memory out) = _evaluate(id, _cheques[id], casher, NO_PREFERENCE, true);
        return (bytes4(r), out.payTo, out.tokenOut, out.prefIndex);
    }

    /// @notice The tender tokens, treated as one asset for ENSIP-31 payouts.
    function tender() external view returns (address[] memory) {
        return _tender;
    }

    // Every rule of cash, in order. Returns the encoded refusal (empty = pays) instead of reverting,
    // so cash and quoteCash cannot disagree. pickEarliest = choose the earliest payable entry (quote).
    function _evaluate(uint256 id, Cheque storage c, address casher, uint256 prefIndex, bool pickEarliest)
        private
        view
        returns (bytes memory refusal, Payout memory out)
    {
        out.prefIndex = NO_PREFERENCE;
        refusal = _statusRefusal(id, c.status);
        if (refusal.length != 0) return (refusal, out);
        if (block.timestamp < c.payableFrom) {
            return (abi.encodeWithSelector(IRukkaErrors.NotYetPayable.selector, c.payableFrom), out);
        }
        if (block.timestamp > c.staleAfter) {
            return (abi.encodeWithSelector(IRukkaErrors.ChequeStale.selector, c.staleAfter), out);
        }

        bytes memory payee = c.payee;
        out.payeeNode = DnsName.namehash(payee);
        bool readable;
        (readable, out.payTo, out.resolver) = EnsRead.payTo(UNIVERSAL_RESOLVER, payee, out.payeeNode, COIN_TYPE);
        if (!readable) {
            return (abi.encodeWithSelector(IRukkaErrors.NameNotReadableOnChain.selector, payee), out);
        }

        (uint8 consent, uint256 expiresAt) = _consent(payee, out.payeeNode, casher);
        if (consent != OwnedAccounts.VALID) return (_consentRefusal(consent, casher, expiresAt), out);

        if (out.payTo == address(0)) return (abi.encodeWithSelector(IRukkaErrors.NoAddressRecord.selector), out);

        (refusal, out.tokenOut, out.prefIndex) = _pickCoin(payee, out.payeeNode, c, prefIndex, pickEarliest);
    }

    // ENSIP-31: the caller's index must be the earliest entry this cheque can pay. A malformed record
    // is ignored as a whole; then, and when no entry is payable, the cheque's own token is paid.
    function _pickCoin(bytes memory payee, bytes32 node, Cheque storage c, uint256 prefIndex, bool pickEarliest)
        private
        view
        returns (bytes memory refusal, address tokenOut, uint256 index)
    {
        (bool ok, bytes memory record,) = EnsRead.data(UNIVERSAL_RESOLVER, payee, node, PREFERENCE_KEY);
        address[] memory tokens;
        bool wellFormed = true;
        if (ok) (wellFormed, tokens) = PaymentPreference.parse(record, block.chainid);

        address chequeToken = c.token;
        if (!wellFormed) {
            if (pickEarliest || prefIndex == NO_PREFERENCE) return ("", chequeToken, NO_PREFERENCE);
            return (abi.encodeWithSelector(IRukkaErrors.PreferenceMalformed.selector), address(0), prefIndex);
        }

        uint256 amount = c.amount;
        uint256 earliest = NO_PREFERENCE;
        for (uint256 i; i < tokens.length; i++) {
            if (_canPayIn(tokens[i], chequeToken, amount)) {
                earliest = i;
                break;
            }
        }
        if (pickEarliest) prefIndex = earliest;

        if (prefIndex == NO_PREFERENCE) {
            if (earliest != NO_PREFERENCE) {
                return
                    (abi.encodeWithSelector(IRukkaErrors.PreferenceIgnored.selector, earliest), address(0), prefIndex);
            }
            return ("", chequeToken, NO_PREFERENCE);
        }
        if (prefIndex >= tokens.length || !_canPayIn(tokens[prefIndex], chequeToken, amount)) {
            return (abi.encodeWithSelector(IRukkaErrors.CoinNotHeld.selector, prefIndex), address(0), prefIndex);
        }
        if (prefIndex != earliest) {
            return (
                abi.encodeWithSelector(IRukkaErrors.NotEarliestPreference.selector, prefIndex, earliest),
                address(0),
                prefIndex
            );
        }
        return ("", tokens[prefIndex], prefIndex);
    }

    // The cheque's own token, or another tender token the till holds enough of (all tender is one asset).
    function _canPayIn(address token, address chequeToken, uint256 amount) private view returns (bool) {
        if (token == address(0)) return false;
        if (token == chequeToken) return true;
        return isTender[token] && isTender[chequeToken] && till[token] >= amount;
    }

    function _consent(bytes memory name, bytes32 node, address account)
        private
        view
        returns (uint8 status, uint256 expiresAt)
    {
        (bool ok, bytes memory list,) = EnsRead.data(UNIVERSAL_RESOLVER, name, node, _listKey());
        if (!ok || !OwnedAccounts.isListed(list, account)) return (OwnedAccounts.NOT_LISTED, 0);
        bytes memory proof;
        (ok, proof,) = EnsRead.data(UNIVERSAL_RESOLVER, name, node, OwnedAccounts.proofKey(block.chainid, account));
        if (!ok) return (OwnedAccounts.MISSING, 0);
        return OwnedAccounts.verify(proof, CONSENT_DOMAIN_SEPARATOR, node, block.chainid, account);
    }

    function _requireConsent(bytes memory name, bytes32 node, address account) private view {
        (uint8 status, uint256 expiresAt) = _consent(name, node, account);
        if (status != OwnedAccounts.VALID) _revertWith(_consentRefusal(status, account, expiresAt));
    }

    function _consentRefusal(uint8 status, address account, uint256 expiresAt) private pure returns (bytes memory) {
        if (status == OwnedAccounts.NOT_LISTED) {
            return abi.encodeWithSelector(IRukkaErrors.NotAListedAccount.selector, account);
        }
        if (status == OwnedAccounts.MISSING) {
            return abi.encodeWithSelector(IRukkaErrors.ConsentMissing.selector, account);
        }
        if (status == OwnedAccounts.EXPIRED) {
            return abi.encodeWithSelector(IRukkaErrors.ConsentExpired.selector, expiresAt);
        }
        return abi.encodeWithSelector(IRukkaErrors.ConsentInvalid.selector, account);
    }

    function _requirePolicy(bytes memory drawer, bytes32 node, bytes32 presented)
        private
        view
        returns (Policy memory p)
    {
        (bool ok, bytes memory record,) = EnsRead.data(UNIVERSAL_RESOLVER, drawer, node, POLICY_KEY);
        if (!ok || record.length == 0) revert IRukkaErrors.PolicyMissing();
        bytes32 onName = keccak256(record);
        if (onName != presented) revert IRukkaErrors.PolicyMismatch(onName, presented);
        bool valid;
        (valid, p) = _decodePolicy(record);
        if (!valid) revert IRukkaErrors.PolicyMissing();
    }

    // `abi.encode(Policy)`: exactly four words, each within its type.
    function _decodePolicy(bytes memory record) private pure returns (bool valid, Policy memory p) {
        if (record.length != 128) return (false, p);
        uint256 token;
        uint256 perCheque;
        uint256 perDay;
        uint256 window;
        assembly ("memory-safe") {
            token := mload(add(record, 32))
            perCheque := mload(add(record, 64))
            perDay := mload(add(record, 96))
            window := mload(add(record, 128))
        }
        if (token == 0 || token >> 160 != 0 || perCheque >> 128 != 0 || perDay >> 128 != 0 || window >> 32 != 0) {
            return (false, p);
        }
        p = Policy(address(uint160(token)), uint128(perCheque), uint128(perDay), uint32(window));
        return (true, p);
    }

    // Caps from the drawer's policy, then the funder's float. Debits the float and the day's total.
    function _spend(bytes32 drawerNode, address funder, Policy memory p, uint256 amount, uint64 payableFrom) private {
        if (amount > p.maxPerCheque) revert IRukkaErrors.OverChequeCap(amount, p.maxPerCheque);
        uint256 day = block.timestamp / 1 days;
        uint256 wouldBe = spentOn[drawerNode][day] + amount;
        if (wouldBe > p.maxPerDay) revert IRukkaErrors.OverDailyCap(wouldBe, p.maxPerDay);
        uint64 earliest = uint64(block.timestamp) + p.minStopWindow;
        if (payableFrom < earliest) revert IRukkaErrors.StopWindowTooShort(payableFrom, earliest);
        uint256 have = floatOf[drawerNode][funder][p.token];
        if (have < amount) revert IRukkaErrors.FloatTooLow(have, amount);

        floatOf[drawerNode][funder][p.token] = have - amount;
        spentOn[drawerNode][day] = wouldBe;
        emit FloatChanged(drawerNode, funder, p.token, -SafeCast.toInt256(amount));
    }

    function _checkTerms(uint256 amount, uint64 payableFrom, uint64 staleAfter) private view {
        if (amount == 0) revert IRukkaErrors.AmountZero();
        if (
            payableFrom > staleAfter || uint256(staleAfter) > uint256(payableFrom) + MAX_LIFE
                || staleAfter < block.timestamp
        ) revert IRukkaErrors.DatesInvalid();
    }

    function _requireReadable(bytes calldata name) private view returns (bytes32 node) {
        node = DnsName.namehash(name);
        (bool readable,,) = EnsRead.payTo(UNIVERSAL_RESOLVER, name, node, COIN_TYPE);
        if (!readable) revert IRukkaErrors.NameNotReadableOnChain(name);
    }

    // Pulls `amount` and returns what actually arrived (fee-on-transfer safe).
    function _pull(address token, uint256 amount) private returns (uint256 received) {
        if (amount == 0) revert IRukkaErrors.AmountZero();
        uint256 before = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        received = IERC20(token).balanceOf(address(this)) - before;
        if (received == 0) revert IRukkaErrors.AmountZero();
    }

    function _store(Cheque memory c, bytes32 payeeNode) private returns (uint256 id) {
        id = ++chequeCount;
        _cheques[id] = c;
        emit ChequeWritten(
            id,
            payeeNode,
            c.writer,
            c.payee,
            c.drawerNode,
            c.policyHash,
            c.token,
            c.amount,
            c.payableFrom,
            c.staleAfter,
            c.memoHash
        );
    }

    function _drawersOpenCheque(uint256 id) private view returns (Cheque storage c) {
        c = _cheques[id];
        bytes memory refusal = _statusRefusal(id, c.status);
        if (refusal.length != 0) _revertWith(refusal);
        if (msg.sender != c.writer && msg.sender != c.funder) revert IRukkaErrors.NotTheDrawer(msg.sender);
    }

    // Personal cheque: back to the writer. Agent cheque: back to the funder's float (the day's cap is not restored).
    function _refund(Cheque storage c) private {
        if (c.drawerNode == bytes32(0)) {
            IERC20(c.token).safeTransfer(c.writer, c.amount);
        } else {
            floatOf[c.drawerNode][c.funder][c.token] += c.amount;
            emit FloatChanged(c.drawerNode, c.funder, c.token, SafeCast.toInt256(c.amount));
        }
    }

    function _statusRefusal(uint256 id, Status s) private pure returns (bytes memory) {
        if (s == Status.Open) return "";
        if (s == Status.None) return abi.encodeWithSelector(IRukkaErrors.NoSuchCheque.selector, id);
        if (s == Status.Cashed) return abi.encodeWithSelector(IRukkaErrors.AlreadyCashed.selector, id);
        if (s == Status.Stopped) return abi.encodeWithSelector(IRukkaErrors.ChequeStopped.selector, id);
        return abi.encodeWithSelector(IRukkaErrors.ChequeReclaimed.selector, id);
    }

    function _listKey() private view returns (string memory) {
        return OwnedAccounts.listKey(block.chainid);
    }

    function _revertWith(bytes memory refusal) private pure {
        assembly ("memory-safe") {
            revert(add(refusal, 32), mload(refusal))
        }
    }
}
