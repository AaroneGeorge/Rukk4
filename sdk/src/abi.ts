import { parseAbi } from 'viem';

/** Rukka's frozen interface (PLAN 2.1). `test/abi.test.ts` checks it against contracts/abi/Rukka.json. */
export const rukkaAbi = parseAbi([
  'struct Cheque { address writer; address funder; uint64 payableFrom; uint64 staleAfter; uint8 status; address token; uint256 amount; bytes32 drawerNode; bytes32 policyHash; bytes32 memoHash; bytes payee; }',
  'struct Policy { address token; uint128 maxPerCheque; uint128 maxPerDay; uint32 minStopWindow; }',

  'function write(bytes payee, address token, uint256 amount, uint64 payableFrom, uint64 staleAfter, bytes32 memoHash) returns (uint256 id)',
  'function writeAs(bytes drawer, address funder, bytes32 policyHash, bytes payee, uint256 amount, uint64 payableFrom, uint64 staleAfter, bytes32 memoHash) returns (uint256 id)',
  'function cash(uint256 id, uint256 prefIndex)',
  'function stop(uint256 id)',
  'function reclaim(uint256 id)',
  'function fund(bytes drawer, address token, uint256 amount)',
  'function defund(bytes drawer, address token, uint256 amount)',
  'function stockTill(address token, uint256 amount)',

  'function getCheque(uint256 id) view returns (Cheque)',
  'function inspect(bytes name) view returns (bool readable, address resolver, address payTo, address[] accounts, bytes preference, bytes policy)',
  'function consentOf(bytes name, address account) view returns (uint8 status, uint256 expiresAt)',
  'function policyOf(bytes drawer) view returns (bytes32 hash, Policy p)',
  'function quoteCash(uint256 id, address casher) view returns (bytes4 refusal, address payTo, address tokenOut, uint256 prefIndex)',
  'function chequeCount() view returns (uint256)',
  'function floatOf(bytes32 node, address funder, address token) view returns (uint256)',
  'function spentOn(bytes32 node, uint256 day) view returns (uint256)',
  'function till(address token) view returns (uint256)',
  'function tender() view returns (address[])',
  'function isTender(address token) view returns (bool)',
  'function UNIVERSAL_RESOLVER() view returns (address)',
  'function CONSENT_DOMAIN_SEPARATOR() view returns (bytes32)',
  'function NO_PREFERENCE() view returns (uint256)',

  'event ChequeWritten(uint256 indexed id, bytes32 indexed payeeNode, address indexed writer, bytes payee, bytes32 drawerNode, bytes32 policyHash, address token, uint256 amount, uint64 payableFrom, uint64 staleAfter, bytes32 memoHash)',
  'event ChequeCashed(uint256 indexed id, bytes32 indexed payeeNode, address indexed casher, address payTo, address tokenPaid, uint256 prefIndex, address resolver)',
  'event ChequeStopped(uint256 indexed id, address indexed by)',
  'event ChequeReclaimed(uint256 indexed id, address indexed by)',
  'event FloatChanged(bytes32 indexed drawerNode, address indexed funder, address token, int256 delta)',
  'event TillStocked(address indexed token, address indexed from, uint256 amount)',

  'error NameMalformed()',
  'error NameNotReadableOnChain(bytes name)',
  'error AmountZero()',
  'error DatesInvalid()',
  'error NotAListedAccount(address account)',
  'error ConsentMissing(address account)',
  'error ConsentExpired(uint256 expiresAt)',
  'error ConsentInvalid(address account)',
  'error PolicyMissing()',
  'error PolicyMismatch(bytes32 onName, bytes32 presented)',
  'error OverChequeCap(uint256 amount, uint256 cap)',
  'error OverDailyCap(uint256 wouldBe, uint256 cap)',
  'error StopWindowTooShort(uint64 payableFrom, uint64 earliest)',
  'error FloatTooLow(uint256 have, uint256 need)',
  'error NoSuchCheque(uint256 id)',
  'error AlreadyCashed(uint256 id)',
  'error ChequeStopped(uint256 id)',
  'error ChequeReclaimed(uint256 id)',
  'error NotYetPayable(uint64 payableFrom)',
  'error ChequeStale(uint64 staleAfter)',
  'error NoAddressRecord()',
  'error PreferenceMalformed()',
  'error CoinNotHeld(uint256 index)',
  'error NotEarliestPreference(uint256 given, uint256 earliest)',
  'error PreferenceIgnored(uint256 earliest)',
  'error NotTheDrawer(address caller)',
  'error TooLateToStop(uint64 payableFrom)',
  'error NotStaleYet(uint64 staleAfter)',
  'error NotTender(address token)',
  'error ReentrancyGuardReentrantCall()',
  'error SafeERC20FailedOperation(address token)',
  'error SafeCastOverflowedUintToInt(uint256 value)',
  'error StringsInsufficientHexLength(uint256 value, uint256 length)',
]);

export const universalResolverAbi = parseAbi([
  'function resolve(bytes name, bytes data) view returns (bytes result, address resolver)',
  'function findResolver(bytes name) view returns (address resolver, bytes32 node, uint256 offset)',
  'error ResolverNotFound(bytes name)',
  'error ResolverNotContract(bytes name, address resolver)',
  'error UnsupportedResolverProfile(bytes4 selector)',
  'error ResolverError(bytes errorData)',
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)',
]);

/** Read profiles, used inside `resolve(name, data)` calls. */
export const resolverProfileAbi = parseAbi([
  'function addr(bytes32 node) view returns (address)',
  'function addr(bytes32 node, uint256 coinType) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function data(bytes32 node, string key) view returns (bytes)',
]);

/** ENSv2 PermissionedResolver: setters take the DNS-encoded name. */
export const permissionedResolverAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
  'function multicall(bytes[] calls) returns (bytes[])',
  'function setText(bytes name, string key, string value)',
  'function setData(bytes name, string key, bytes value)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
  'function grantSetterRoles(bytes setter, address account) returns (bool)',
  'function grantRootRoles(uint256 roleBitmap, address account) returns (bool)',
  'function revokeRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)',
  'function revokeRootRoles(uint256 roleBitmap, address account) returns (bool)',
  'function roleCount(uint256 resource) view returns (uint256)',
  'function roles(uint256 resource, address account) view returns (uint256)',
  'function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)',
  'function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)',
  'function resolve(bytes name, bytes data) view returns (bytes)',
  'event EACRolesChanged(uint256 indexed resource, address indexed account, uint256 oldRoleBitmap, uint256 newRoleBitmap)',
  'error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)',
  'error EACCannotGrantRoles(uint256 resource, uint256 roleBitmap, address account)',
  'error EACCannotRevokeRoles(uint256 resource, uint256 roleBitmap, address account)',
  'error EACRootResourceNotAllowed()',
  'error EACMaxAssignees(uint256 resource, uint256 role)',
  'error EACMinAssignees(uint256 resource, uint256 role)',
  'error EACInvalidRoleBitmap(uint256 roleBitmap)',
  'error EACInvalidAccount()',
]);

/** Errors a Rukka transaction can surface from the tokens it moves. */
export const libraryErrorsAbi = parseAbi([
  'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
  'error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)',
]);
