import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {BrowserProvider, ContractFactory, ZeroAddress} from 'ethers';
import ganache from 'ganache';
import {compile} from '../scripts/compile.js';

const contracts = compile({
  'RejectingContractor.sol': {content: `
    // SPDX-License-Identifier: MIT
    pragma solidity 0.8.28;
    import "./TaskBoard.sol";
    contract RejectingContractor {
      function submit(TaskBoard board) external { board.submitItem(1, 0); }
      function withdraw(TaskBoard board) external { board.withdraw(); }
      receive() external payable { revert(); }
    }
  `}
});

let chain, provider, client, contractor, outsider, board;

async function deploy(file, name) {
  const {abi, evm} = contracts[file][name];
  const instance = await new ContractFactory(abi, evm.bytecode.object, client).deploy();
  return instance.waitForDeployment();
}

beforeEach(async () => {
  chain = ganache.provider({logging: {quiet: true}});
  provider = new BrowserProvider(chain, undefined, {cacheTimeout: -1});
  [client, contractor, outsider] = await provider.listAccounts();
  board = await deploy('TaskBoard.sol', 'TaskBoard');
});
afterEach(async () => {
  await provider.destroy();
  await chain.disconnect();
});

const confirm = async pending => (await pending).wait();
async function draft(rewards = [1n, 2n], recipient = contractor.address) {
  const receipt = await confirm(board.createTask(recipient, 'Zadanie'));
  const id = board.interface.parseLog(receipt.logs[0]).args.taskId;
  await rewards.reduce(async (previous, reward, index) => {
    await previous;
    await confirm(board.addItem(id, 'Podpunkt ' + index, reward));
  }, Promise.resolve());
  return id;
}

async function create(rewards = [1n, 2n], recipient = contractor.address) {
  const id = await draft(rewards, recipient);
  const value = rewards.reduce((sum, reward) => sum + reward, 0n);
  await confirm(board.activateTask(id, {value}));
}

const submit = (id = 1, index = 0) => confirm(board.connect(contractor).submitItem(id, index));
const approve = (id = 1, index = 0) => confirm(board.approveItem(id, index));
const status = async (id = 1, index = 0) => (await board.getItem(id, index)).status;
const credit = () => board.withdrawable(contractor.address);
const held = async () => BigInt(await provider.send('eth_getBalance', [await board.getAddress(), 'latest']));
const reverts = (promise, name) => assert.rejects(promise, error => error.revert?.name === name);

[1, 20].forEach(count => {
  test('Tworzenie i odczyt zadania z ' + count + ' podpunktami', async () => {
    await create(Array(count).fill(1n));
    const task = await board.getTask(1);
    assert.deepEqual([...task], [client.address, contractor.address, 'Zadanie', BigInt(count), 0n, BigInt(count), true]);
    assert.deepEqual([...(await board.getItem(1, count - 1))], ['Podpunkt ' + (count - 1), 1n, 0n]);
    assert.equal(await board.taskCount(), 1n);
    assert.equal(await held(), BigInt(count));
  });
});

const invalidInputs = [
  ['adres zerowy', ZeroAddress, 'T'],
  ['pusty tytuł', null, '']
];
invalidInputs.forEach(([label, address, title]) => {
  test('Odrzucone tworzenie: ' + label, async () => {
    await reverts(board.createTask.staticCall(address ?? contractor.address, title), 'InvalidInput');
  });
});

test('Pustego szkicu nie można aktywować', async () => {
  await draft([]);
  await reverts(board.activateTask.staticCall(1), 'InvalidInput');
});

test('Podpunkt wymaga opisu, dodatniej kwoty i miejsca w limicie', async () => {
  await draft(Array(19).fill(1n));
  await reverts(board.addItem.staticCall(1, '', 1n), 'InvalidInput');
  await reverts(board.addItem.staticCall(1, 'A', 0n), 'InvalidInput');
  await confirm(board.addItem(1, 'Ostatni podpunkt', 2n));
  await reverts(board.addItem.staticCall(1, 'Poza limitem', 1n), 'InvalidInput');
  assert.equal((await board.getTask(1)).totalReward, 21n);
});

test('Szkic może uzupełnić i aktywować tylko zleceniodawca', async () => {
  await draft([1n]);
  await reverts(board.connect(outsider).addItem.staticCall(1, 'A', 1n), 'Unauthorized');
  await reverts(board.connect(contractor).activateTask.staticCall(1, {value: 1n}), 'Unauthorized');
  await reverts(board.connect(contractor).submitItem.staticCall(1, 0), 'TaskInactive');
  await reverts(board.requestRevision.staticCall(1, 0), 'TaskInactive');
  await reverts(board.approveItem.staticCall(1, 0), 'TaskInactive');
  await confirm(board.activateTask(1, {value: 1n}));
  await reverts(board.addItem.staticCall(1, 'A', 1n), 'TaskAlreadyActive');
  await reverts(board.activateTask.staticCall(1, {value: 1n}), 'TaskAlreadyActive');
});

[2n, 4n].forEach(value => {
  test('Odrzucona wpłata ' + value + ' wei dla wynagrodzenia 3 wei', async () => {
    await draft();
    await reverts(board.activateTask.staticCall(1, {value}), 'IncorrectDeposit');
    await assert.rejects(confirm(board.activateTask(1, {value, gasLimit: 150000})));
    assert.equal((await board.getTask(1)).active, false);
    assert.equal(await held(), 0n);
  });
});

test('Nieistniejące ID i indeks równy liczbie podpunktów', async () => {
  await create();
  await reverts(board.getTask(0), 'UnknownTask');
  await reverts(board.getTask(2), 'UnknownTask');
  await reverts(board.getItem(2, 0), 'UnknownTask');
  await reverts(board.getItem(1, 2), 'UnknownItem');
  await reverts(board.connect(contractor).submitItem.staticCall(2, 0), 'UnknownTask');
  await reverts(board.connect(contractor).submitItem.staticCall(1, 2), 'UnknownItem');
  await Promise.all(['approveItem', 'requestRevision'].map(async method => {
    await reverts(board[method].staticCall(2, 0), 'UnknownTask');
    await reverts(board[method].staticCall(1, 2), 'UnknownItem');
  }));
});

test('Zgłoszenie: uprawnienia i blokada ponownego zgłoszenia', async () => {
  await create();
  await Promise.all([client, outsider].map(async signer => {
    await reverts(board.connect(signer).submitItem.staticCall(1, 0), 'Unauthorized');
  }));
  await submit();
  assert.equal(await status(), 1n);
  await reverts(board.connect(contractor).submitItem.staticCall(1, 0), 'InvalidStatus');
  await approve();
  await reverts(board.connect(contractor).submitItem.staticCall(1, 0), 'InvalidStatus');
});

test('Zwrot do poprawy i ponowne zgłoszenie', async () => {
  await create();
  await reverts(board.requestRevision.staticCall(1, 0), 'InvalidStatus');
  await submit();
  await Promise.all([contractor, outsider].map(async signer => {
    await reverts(board.connect(signer).requestRevision.staticCall(1, 0), 'Unauthorized');
  }));
  await confirm(board.requestRevision(1, 0));
  assert.equal(await status(), 0n);
  assert.equal(await credit(), 0n);
  await submit();
  assert.equal(await status(), 1n);
  await approve();
  await reverts(board.requestRevision.staticCall(1, 0), 'InvalidStatus');
});

test('Akceptacja nalicza każdą kwotę raz i aktualizuje postęp', async () => {
  await create();
  await reverts(board.approveItem.staticCall(1, 0), 'InvalidStatus');
  await submit();
  await Promise.all([contractor, outsider].map(async signer => {
    await reverts(board.connect(signer).approveItem.staticCall(1, 0), 'Unauthorized');
  }));
  await approve();
  assert.equal(await status(), 2n);
  assert.equal(await credit(), 1n);
  assert.equal((await board.getTask(1)).approvedCount, 1n);
  await reverts(board.approveItem.staticCall(1, 0), 'InvalidStatus');
  await submit(1, 1);
  await approve(1, 1);
  assert.equal(await credit(), 3n);
  assert.equal((await board.getTask(1)).approvedCount, 2n);
});

test('Częściowa wypłata pozostawia depozyt drugiego podpunktu', async () => {
  await create();
  await submit();
  await approve();
  const before = await provider.getBalance(contractor.address);
  const receipt = await confirm(board.connect(contractor).withdraw());
  const after = await provider.getBalance(contractor.address);
  assert.equal(after + receipt.fee - before, 1n);
  assert.equal(await held(), 2n);
  assert.equal(await credit(), 0n);
});

test('Sumowanie środków z kilku zadań i izolacja sald', async () => {
  await create();
  await create([7n]);
  await submit();
  await approve();
  assert.equal(await status(2), 0n);
  await submit(2);
  await approve(2);
  assert.equal(await credit(), 8n);
  await Promise.all([client, outsider].map(async signer => {
    await reverts(board.connect(signer).withdraw.staticCall(), 'EmptyBalance');
  }));
  await confirm(board.connect(contractor).withdraw());
  assert.equal(await held(), 2n);
  await reverts(board.connect(contractor).withdraw.staticCall(), 'EmptyBalance');
});

test('Odrzucony przelew zachowuje saldo i depozyt', async () => {
  const receiver = await deploy('RejectingContractor.sol', 'RejectingContractor');
  const recipient = await receiver.getAddress();
  const boardAddress = await board.getAddress();
  await create([3n], recipient);
  await confirm(receiver.submit(boardAddress));
  await approve();
  await assert.rejects(confirm(receiver.withdraw(boardAddress, {gasLimit: 150000})));
  assert.equal(await board.withdrawable(recipient), 3n);
  assert.equal(await held(), 3n);
});
