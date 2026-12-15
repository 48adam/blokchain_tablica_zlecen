// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

contract TaskBoard {
    enum Status { Open, Submitted, Approved }

    struct Task {
        address client;
        address contractor;
        string title;
        uint256 itemCount;
        uint256 approvedCount;
        uint256 totalReward;
        bool active;
    }

    struct Item {
        string description;
        uint256 reward;
        Status status;
    }

    error InvalidInput();
    error IncorrectDeposit();
    error UnknownTask();
    error UnknownItem();
    error Unauthorized();
    error InvalidStatus();
    error EmptyBalance();
    error TransferFailed();
    error TaskAlreadyActive();
    error TaskInactive();

    uint256 public constant MAX_ITEMS = 20;
    uint256 public taskCount;
    mapping(uint256 => Task) private tasks;
    mapping(uint256 => mapping(uint256 => Item)) private items;
    mapping(address => uint256) public withdrawable;

    event TaskCreated(uint256 indexed taskId, address indexed client, address indexed contractor);
    event ItemAdded(uint256 indexed taskId, uint256 indexed itemIndex, uint256 reward);
    event TaskActivated(uint256 indexed taskId, uint256 deposit);
    event ItemSubmitted(uint256 indexed taskId, uint256 indexed itemIndex);
    event RevisionRequested(uint256 indexed taskId, uint256 indexed itemIndex);
    event ItemApproved(uint256 indexed taskId, uint256 indexed itemIndex, uint256 reward);
    event PaymentWithdrawn(address indexed contractor, uint256 amount);

    function createTask(
        address contractor,
        string calldata title
    ) external returns (uint256 taskId) {
        if (contractor == address(0) || bytes(title).length == 0) revert InvalidInput();
        taskId = ++taskCount;
        tasks[taskId] = Task(msg.sender, contractor, title, 0, 0, 0, false);
        emit TaskCreated(taskId, msg.sender, contractor);
    }

    function addItem(uint256 taskId, string calldata description, uint256 reward) external {
        Task storage task = _draft(taskId);
        uint256 index = task.itemCount;
        if (index >= MAX_ITEMS || reward == 0 || bytes(description).length == 0) revert InvalidInput();
        items[taskId][index] = Item(description, reward, Status.Open);
        task.itemCount = index + 1;
        task.totalReward += reward;
        emit ItemAdded(taskId, index, reward);
    }

    function activateTask(uint256 taskId) external payable {
        Task storage task = _draft(taskId);
        if (task.itemCount == 0) revert InvalidInput();
        if (msg.value != task.totalReward) revert IncorrectDeposit();
        task.active = true;
        emit TaskActivated(taskId, msg.value);
    }

    function getTask(uint256 taskId) external view returns (Task memory) {
        return _task(taskId);
    }

    function getItem(uint256 taskId, uint256 index) external view returns (Item memory) {
        return _item(taskId, index, _task(taskId));
    }

    function submitItem(uint256 taskId, uint256 index) external {
        Task storage task = _task(taskId);
        if (msg.sender != task.contractor) revert Unauthorized();
        if (!task.active) revert TaskInactive();
        Item storage item = _item(taskId, index, task);
        if (item.status != Status.Open) revert InvalidStatus();
        item.status = Status.Submitted;
        emit ItemSubmitted(taskId, index);
    }

    function requestRevision(uint256 taskId, uint256 index) external {
        Task storage task = _task(taskId);
        if (msg.sender != task.client) revert Unauthorized();
        if (!task.active) revert TaskInactive();
        Item storage item = _item(taskId, index, task);
        if (item.status != Status.Submitted) revert InvalidStatus();
        item.status = Status.Open;
        emit RevisionRequested(taskId, index);
    }

    function approveItem(uint256 taskId, uint256 index) external {
        Task storage task = _task(taskId);
        if (msg.sender != task.client) revert Unauthorized();
        if (!task.active) revert TaskInactive();
        Item storage item = _item(taskId, index, task);
        if (item.status != Status.Submitted) revert InvalidStatus();
        item.status = Status.Approved;
        ++task.approvedCount;
        withdrawable[task.contractor] += item.reward;
        emit ItemApproved(taskId, index, item.reward);
    }

    function withdraw() external {
        uint256 amount = withdrawable[msg.sender];
        if (amount == 0) revert EmptyBalance();
        withdrawable[msg.sender] = 0;
        emit PaymentWithdrawn(msg.sender, amount);
        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert TransferFailed();
    }

    function _task(uint256 taskId) private view returns (Task storage task) {
        task = tasks[taskId];
        if (task.client == address(0)) revert UnknownTask();
    }

    function _draft(uint256 taskId) private view returns (Task storage task) {
        task = _task(taskId);
        if (msg.sender != task.client) revert Unauthorized();
        if (task.active) revert TaskAlreadyActive();
    }

    function _item(uint256 taskId, uint256 index, Task storage task) private view returns (Item storage) {
        if (index >= task.itemCount) revert UnknownItem();
        return items[taskId][index];
    }
}
