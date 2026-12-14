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

    uint256 public constant MAX_ITEMS = 20;
    uint256 public taskCount;
    mapping(uint256 => Task) private tasks;
    mapping(uint256 => mapping(uint256 => Item)) private items;
    mapping(address => uint256) public withdrawable;

    event TaskCreated(uint256 indexed taskId, address indexed client, address indexed contractor);
    event ItemSubmitted(uint256 indexed taskId, uint256 indexed itemIndex);
    event RevisionRequested(uint256 indexed taskId, uint256 indexed itemIndex);
    event ItemApproved(uint256 indexed taskId, uint256 indexed itemIndex, uint256 reward);
    event PaymentWithdrawn(address indexed contractor, uint256 amount);

    function createTask(
        address contractor,
        string calldata title,
        string[] calldata descriptions,
        uint256[] calldata rewards
    ) external payable returns (uint256 taskId) {
        uint256 count = descriptions.length;
        if (
            contractor == address(0) || bytes(title).length == 0 ||
            count == 0 || count > MAX_ITEMS || count != rewards.length
        ) revert InvalidInput();

        taskId = ++taskCount;
        tasks[taskId] = Task(msg.sender, contractor, title, count, 0);
        uint256 total;
        for (uint256 index; index < count; ++index) {
            uint256 reward = rewards[index];
            if (reward == 0 || bytes(descriptions[index]).length == 0) revert InvalidInput();
            total += reward;
            items[taskId][index] = Item(descriptions[index], reward, Status.Open);
        }
        if (msg.value != total) revert IncorrectDeposit();
        emit TaskCreated(taskId, msg.sender, contractor);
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
        Item storage item = _item(taskId, index, task);
        if (item.status != Status.Open) revert InvalidStatus();
        item.status = Status.Submitted;
        emit ItemSubmitted(taskId, index);
    }

    function requestRevision(uint256 taskId, uint256 index) external {
        Task storage task = _task(taskId);
        if (msg.sender != task.client) revert Unauthorized();
        Item storage item = _item(taskId, index, task);
        if (item.status != Status.Submitted) revert InvalidStatus();
        item.status = Status.Open;
        emit RevisionRequested(taskId, index);
    }

    function approveItem(uint256 taskId, uint256 index) external {
        Task storage task = _task(taskId);
        if (msg.sender != task.client) revert Unauthorized();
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
        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert TransferFailed();
        emit PaymentWithdrawn(msg.sender, amount);
    }

    function _task(uint256 taskId) private view returns (Task storage task) {
        task = tasks[taskId];
        if (task.client == address(0)) revert UnknownTask();
    }

    function _item(uint256 taskId, uint256 index, Task storage task) private view returns (Item storage) {
        if (index >= task.itemCount) revert UnknownItem();
        return items[taskId][index];
    }
}
