// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

// Kept apart from IRukka: ChequeStopped and ChequeReclaimed are both an error and an event.
interface IRukkaErrors {
    error NameMalformed();
    error NameNotReadableOnChain(bytes name);
    error AmountZero();
    error DatesInvalid();
    error NotAListedAccount(address account);
    error ConsentMissing(address account);
    error ConsentExpired(uint256 expiresAt);
    error ConsentInvalid(address account);
    error PolicyMissing();
    error PolicyMismatch(bytes32 onName, bytes32 presented);
    error OverChequeCap(uint256 amount, uint256 cap);
    error OverDailyCap(uint256 wouldBe, uint256 cap);
    error StopWindowTooShort(uint64 payableFrom, uint64 earliest);
    error FloatTooLow(uint256 have, uint256 need);
    error NoSuchCheque(uint256 id);
    error AlreadyCashed(uint256 id);
    error ChequeStopped(uint256 id);
    error ChequeReclaimed(uint256 id);
    error NotYetPayable(uint64 payableFrom);
    error ChequeStale(uint64 staleAfter);
    error NoAddressRecord();
    error PreferenceMalformed();
    error CoinNotHeld(uint256 index);
    error NotEarliestPreference(uint256 given, uint256 earliest);
    error PreferenceIgnored(uint256 earliest);
    error NotTheDrawer(address caller);
    error TooLateToStop(uint64 payableFrom);
    error NotStaleYet(uint64 staleAfter);
    error NotTender(address token);
}

/// @title Rukka: a cheque payable to an ENS name, never to an address
interface IRukka {
    enum Status {
        None,
        Open,
        Cashed,
        Stopped,
        Reclaimed
    }

    struct Cheque {
        address writer;
        address funder;
        uint64 payableFrom;
        uint64 staleAfter;
        Status status;
        address token;
        uint256 amount;
        bytes32 drawerNode;
        bytes32 policyHash;
        bytes32 memoHash;
        bytes payee;
    }

    struct Policy {
        address token;
        uint128 maxPerCheque;
        uint128 maxPerDay;
        uint32 minStopWindow;
    }

    event ChequeWritten(
        uint256 indexed id,
        bytes32 indexed payeeNode,
        address indexed writer,
        bytes payee,
        bytes32 drawerNode,
        bytes32 policyHash,
        address token,
        uint256 amount,
        uint64 payableFrom,
        uint64 staleAfter,
        bytes32 memoHash
    );
    event ChequeCashed(
        uint256 indexed id,
        bytes32 indexed payeeNode,
        address indexed casher,
        address payTo,
        address tokenPaid,
        uint256 prefIndex,
        address resolver
    );
    event ChequeStopped(uint256 indexed id, address indexed by);
    event ChequeReclaimed(uint256 indexed id, address indexed by);
    event FloatChanged(bytes32 indexed drawerNode, address indexed funder, address token, int256 delta);
    event TillStocked(address indexed token, address indexed from, uint256 amount);

    /// @notice Write a personal cheque to a DNS-encoded ENS name; the tokens are pulled from the caller.
    function write(
        bytes calldata payee,
        address token,
        uint256 amount,
        uint64 payableFrom,
        uint64 staleAfter,
        bytes32 memoHash
    ) external returns (uint256 id);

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
    ) external returns (uint256 id);

    /// @notice Cash a cheque as an ENSIP-28 account of its payee; pays the payee's address record.
    function cash(uint256 id, uint256 prefIndex) external;

    /// @notice Stop an open cheque before its date; writer or funder only.
    function stop(uint256 id) external;

    /// @notice Take back an open cheque after its stale date; writer or funder only.
    function reclaim(uint256 id) external;

    /// @notice Put tokens behind a drawer name, credited to the caller's float.
    function fund(bytes calldata drawer, address token, uint256 amount) external;

    /// @notice Withdraw from the caller's own float behind a drawer name.
    function defund(bytes calldata drawer, address token, uint256 amount) external;

    /// @notice Add tender tokens to the till used for ENSIP-31 payouts. There is no way to withdraw them.
    function stockTill(address token, uint256 amount) external;

    /// @notice A cheque by id; status None if it does not exist.
    function getCheque(uint256 id) external view returns (Cheque memory);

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
        );

    /// @notice ENSIP-28 consent of `account` for `name`: 0 VALID, 1 NOT_LISTED, 2 MISSING, 3 EXPIRED, 4 INVALID.
    function consentOf(bytes calldata name, address account) external view returns (uint8 status, uint256 expiresAt);

    /// @notice The policy on a drawer's name and its hash; hash 0 when absent or malformed.
    function policyOf(bytes calldata drawer) external view returns (bytes32 hash, Policy memory p);

    /// @notice What cash would do for `casher` now: refusal selector (0 = would pay), payee address, coin, index.
    function quoteCash(uint256 id, address casher)
        external
        view
        returns (bytes4 refusal, address payTo, address tokenOut, uint256 prefIndex);

    /// @notice The prefIndex meaning "no payment preference applies".
    function NO_PREFERENCE() external view returns (uint256);

    /// @notice The ENS Universal Resolver every read goes through.
    function UNIVERSAL_RESOLVER() external view returns (address);

    /// @notice EIP-712 domain separator of ENSIP-28 consent on this chain.
    function CONSENT_DOMAIN_SEPARATOR() external view returns (bytes32);

    /// @notice The tender tokens, treated as one asset for ENSIP-31 payouts.
    function tender() external view returns (address[] memory);

    function isTender(address token) external view returns (bool);

    function chequeCount() external view returns (uint256);

    function floatOf(bytes32 drawerNode, address funder, address token) external view returns (uint256);

    function spentOn(bytes32 drawerNode, uint256 day) external view returns (uint256);

    function till(address token) external view returns (uint256);
}
