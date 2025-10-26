pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";


contract DelegateCrypt_FHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    error NotOwner();
    error NotProvider();
    error Paused();
    error CooldownActive();
    error InvalidBatch();
    error InvalidState();
    error ReplayAttempt();
    error DecryptionFailed();
    error AlreadyInitialized();
    error NotInitialized();
    error InvalidParameter();

    address public owner;
    mapping(address => bool) public providers;
    bool public paused;
    uint256 public cooldownSeconds;
    mapping(address => uint256) public lastSubmissionTime;
    mapping(address => uint256) public lastDecryptionRequestTime;

    struct Delegation {
        euint32 delegatedAmount;
    }
    struct Batch {
        bool isOpen;
        uint256 totalDelegatedAmountEncrypted; // euint32, but stored as bytes32 for simplicity in hashing
        mapping(address => Delegation) delegations; // delegations[delegatee][delegator]
    }

    uint256 public currentBatchId;
    mapping(uint256 => Batch) public batches;

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    event OwnershipTransferred(address indexed oldOwner, address indexed newOwner);
    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event PauseToggled(bool indexed paused);
    event CooldownSecondsSet(uint256 indexed oldCooldown, uint256 indexed newCooldown);
    event BatchOpened(uint256 indexed batchId);
    event BatchClosed(uint256 indexed batchId);
    event DelegationSubmitted(address indexed delegator, address indexed delegatee, uint256 amount, uint256 indexed batchId);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, uint256 totalDelegatedAmount);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!providers[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier respectCooldown() {
        if (block.timestamp < lastSubmissionTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        lastSubmissionTime[msg.sender] = block.timestamp;
        _;
    }

    modifier respectDecryptionCooldown() {
        if (block.timestamp < lastDecryptionRequestTime[msg.sender] + cooldownSeconds) {
            revert CooldownActive();
        }
        lastDecryptionRequestTime[msg.sender] = block.timestamp;
        _;
    }

    constructor() {
        owner = msg.sender;
        providers[owner] = true;
        cooldownSeconds = 60; // Default cooldown
    }

    function transferOwnership(address newOwner) external onlyOwner {
        address oldOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(oldOwner, newOwner);
    }

    function addProvider(address provider) external onlyOwner {
        providers[provider] = true;
        emit ProviderAdded(provider);
    }

    function removeProvider(address provider) external onlyOwner {
        providers[provider] = false;
        emit ProviderRemoved(provider);
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit PauseToggled(_paused);
    }

    function setCooldownSeconds(uint256 newCooldownSeconds) external onlyOwner {
        if (newCooldownSeconds == 0) revert InvalidParameter();
        uint256 oldCooldown = cooldownSeconds;
        cooldownSeconds = newCooldownSeconds;
        emit CooldownSecondsSet(oldCooldown, newCooldownSeconds);
    }

    function openBatch() external onlyOwner whenNotPaused {
        currentBatchId++;
        Batch storage batch = batches[currentBatchId];
        batch.isOpen = true;
        // Initialize totalDelegatedAmountEncrypted to 0 (plaintext 0)
        // This ensures FHE.isInitialized will pass for the sum.
        batch.totalDelegatedAmountEncrypted = FHE.asEuint32(0).toBytes32();
        emit BatchOpened(currentBatchId);
    }

    function closeBatch() external onlyOwner whenNotPaused {
        if (currentBatchId == 0 || !batches[currentBatchId].isOpen) {
            revert InvalidBatch();
        }
        batches[currentBatchId].isOpen = false;
        emit BatchClosed(currentBatchId);
    }

    function submitDelegation(
        address delegatee,
        uint32 amount
    ) external onlyProvider whenNotPaused respectCooldown {
        if (currentBatchId == 0 || !batches[currentBatchId].isOpen) {
            revert InvalidBatch();
        }
        // Ensure FHE library is initialized for this contract if not already
        _initIfNeeded();

        Batch storage batch = batches[currentBatchId];
        Delegation storage delegation = batch.delegations[delegatee][msg.sender];

        // Initialize encrypted amount if it's the first delegation from this delegator to this delegatee
        if (!FHE.isInitialized(delegation.delegatedAmount)) {
            delegation.delegatedAmount = FHE.asEuint32(0);
        }

        euint32 memory amountEnc = FHE.asEuint32(amount);
        delegation.delegatedAmount = delegation.delegatedAmount.add(amountEnc);

        // Add to batch total
        euint32 memory currentTotalEnc = FHE.euint32FromBytes32(batch.totalDelegatedAmountEncrypted);
        batch.totalDelegatedAmountEncrypted = currentTotalEnc.add(amountEnc).toBytes32();

        emit DelegationSubmitted(msg.sender, delegatee, amount, currentBatchId);
    }

    function requestBatchTotalDecryption(uint256 batchId) external onlyProvider whenNotPaused respectDecryptionCooldown {
        if (batchId == 0 || batches[batchId].isOpen) {
            revert InvalidBatch();
        }
        // Ensure FHE library is initialized for this contract if not already
        _initIfNeeded();

        // 1. Prepare Ciphertexts
        bytes32[] memory cts = new bytes32[](1);
        cts[0] = batches[batchId].totalDelegatedAmountEncrypted;

        // 2. Compute State Hash
        bytes32 stateHash = _hashCiphertexts(cts);

        // 3. Request Decryption
        uint256 requestId = FHE.requestDecryption(cts, this.myCallback.selector);

        // 4. Store Context
        decryptionContexts[requestId] = DecryptionContext({ batchId: batchId, stateHash: stateHash, processed: false });
        emit DecryptionRequested(requestId, batchId);
    }

    function myCallback(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        DecryptionContext storage ctx = decryptionContexts[requestId];

        // a. Replay Guard
        if (ctx.processed) {
            revert ReplayAttempt();
        }

        // b. State Verification
        // Rebuild cts array in the exact same order as in requestBatchTotalDecryption
        bytes32[] memory cts = new bytes32[](1);
        cts[0] = batches[ctx.batchId].totalDelegatedAmountEncrypted;
        bytes32 currentHash = _hashCiphertexts(cts);

        if (currentHash != ctx.stateHash) {
            revert InvalidState();
        }

        // c. Proof Verification
        if (!FHE.checkSignatures(requestId, cleartexts, proof)) {
            revert DecryptionFailed();
        }

        // d. Decode & Finalize
        // Decode cleartexts in the same order as cts
        uint32 totalDelegatedAmount = abi.decode(cleartexts, (uint32));

        ctx.processed = true;
        emit DecryptionCompleted(requestId, ctx.batchId, totalDelegatedAmount);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded() internal {
        if (FHE.isInitialized(FHE.asEuint32(0))) {
            // Already initialized by a previous call that created an euint32
            return;
        }
        // This call will trigger the FHE library's initialization logic for this contract
        // if it hasn't been initialized yet. We discard the result.
        FHE.asEuint32(0);
        // A subsequent call to FHE.isInitialized(euint32) will now return true
        // if initialization was successful.
        if (!FHE.isInitialized(FHE.asEuint32(0))) {
            revert NotInitialized();
        }
    }

    function _requireInitialized(euint32 x) internal view {
        if (!FHE.isInitialized(x)) {
            revert NotInitialized();
        }
    }
}