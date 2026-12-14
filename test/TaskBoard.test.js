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

const create = (rewards = [1n, 2n], recipient = contractor.address) =>
  board.createTask(recipient, 'Zadanie', rewards.map((_, index) => 'Podpunkt ' + index), rewards,
    {value: rewards.reduce((sum, reward) => sum + reward, 0n)});

const confirm = async pending => (await pending).wait();
const submit = (id = 1, index = 0) => confirm(board.connect(contractor).submitItem(id, index));
const approve = (id = 1, index = 0) => confirm(board.approveItem(id, index));
const status = async (id = 1, index = 0) => (await board.getItem(id, index)).status;
const credit = () => board.withdrawable(contractor.address);
const held = async () => BigInt(await provider.send('eth_getBalance', [await board.getAddress(), 'latest']));
const reverts = (promise, name) => assert.rejects(promise, error => error.revert?.name === name);

for (const count of [1, 20]) {
  test('Tworzenie i odczyt zadania z ' + count + ' podpunktami', async () => {
    await confirm(create(Array(count).fill(1n)));
    const task = await board.getTask(1);
    assert.deepEqual([...task], [client.address, contractor.address, 'Zadanie', BigInt(count), 0n]);
    assert.deepEqual([...(await board.getItem(1, count - 1))], ['Podpunkt ' + (count - 1), 1n, 0n]);
    assert.equal(await board.taskCount(), 1n);
    assert.equal(await held(), BigInt(count));
  });
}

const invalidInputs = [
  ['adres zerowy', ZeroAddress, 'T', ['A'], [1n]],
  ['pusty tytuł', null, '', ['A'], [1n]],
  ['brak podpunktów', null, 'T', [], []],
  ['21 podpunktów', null, 'T', Array(21).fill('A'), Array(21).fill(1n)],
  ['różne długości tablic', null, 'T', ['A'], [1n, 2n]],
  ['pusty opis', null, 'T', [''], [1n]],
  ['zerowa kwota', null, 'T', ['A'], [0n]]
];
for (const [label, address, title, descriptions, rewards] of invalidInputs) {
  test('Odrzucone tworzenie: ' + label, async () => {
    await reverts(board.createTask.staticCall(address ?? contractor.address, title, descriptions, rewards), 'InvalidInput');
  });
}

for (const value of [2n, 4n]) {
  test('Odrzucona wpłata ' + value + ' wei dla wynagrodzenia 3 wei', async () => {
    await reverts(board.createTask.staticCall(contractor.address, 'T', ['A', 'B'], [1n, 2n], {value}), 'IncorrectDeposit');
    await assert.rejects(confirm(board.createTask(contractor.address, 'T', ['A', 'B'], [1n, 2n], {value, gasLimit: 700000})));
    assert.equal(await board.taskCount(), 0n);
    assert.equal(await held(), 0n);
  });
}

test('Nieistniejące ID i indeks równy liczbie podpunktów', async () => {
  await confirm(create());
  await reverts(board.getTask(0), 'UnknownTask');
  await reverts(board.getTask(2), 'UnknownTask');
  await reverts(board.getItem(2, 0), 'UnknownTask');
  await reverts(board.getItem(1, 2), 'UnknownItem');
  await reverts(board.connect(contractor).submitItem.staticCall(2, 0), 'UnknownTask');
  await reverts(board.connect(contractor).submitItem.staticCall(1, 2), 'UnknownItem');
  for (const method of ['approveItem', 'requestRevision']) {
    await reverts(board[method].staticCall(2, 0), 'UnknownTask');
    await reverts(board[method].staticCall(1, 2), 'UnknownItem');
  }
});

test('Zgłoszenie: uprawnienia i blokada ponownego zgłoszenia', async () => {
  await confirm(create());
  for (const signer of [client, outsider]) {
    await reverts(board.connect(signer).submitItem.staticCall(1, 0), 'Unauthorized');
  }
  await submit();
  assert.equal(await status(), 1n);
  await reverts(board.connect(contractor).submitItem.staticCall(1, 0), 'InvalidStatus');
  await approve();
  await reverts(board.connect(contractor).submitItem.staticCall(1, 0), 'InvalidStatus');
});

test('Zwrot do poprawy i ponowne zgłoszenie', async () => {
  await confirm(create());
  await reverts(board.requestRevision.staticCall(1, 0), 'InvalidStatus');
  await submit();
  for (const signer of [contractor, outsider]) {
    await reverts(board.connect(signer).requestRevision.staticCall(1, 0), 'Unauthorized');
  }
  await confirm(board.requestRevision(1, 0));
  assert.equal(await status(), 0n);
  assert.equal(await credit(), 0n);
  await submit();
  assert.equal(await status(), 1n);
  await approve();
  await reverts(board.requestRevision.staticCall(1, 0), 'InvalidStatus');
});

test('Akceptacja nalicza każdą kwotę raz i aktualizuje postęp', async () => {
  await confirm(create());
  await reverts(board.approveItem.staticCall(1, 0), 'InvalidStatus');
  await submit();
  for (const signer of [contractor, outsider]) {
    await reverts(board.connect(signer).approveItem.staticCall(1, 0), 'Unauthorized');
  }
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
  await confirm(create());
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
  await confirm(create());
  await confirm(create([7n]));
  await submit();
  await approve();
  assert.equal(await status(2), 0n);
  await submit(2);
  await approve(2);
  assert.equal(await credit(), 8n);
  for (const signer of [client, outsider]) {
    await reverts(board.connect(signer).withdraw.staticCall(), 'EmptyBalance');
  }
  await confirm(board.connect(contractor).withdraw());
  assert.equal(await held(), 2n);
  await reverts(board.connect(contractor).withdraw.staticCall(), 'EmptyBalance');
});

test('Odrzucony przelew zachowuje saldo i depozyt', async () => {
  const receiver = await deploy('RejectingContractor.sol', 'RejectingContractor');
  const recipient = await receiver.getAddress();
  const boardAddress = await board.getAddress();
  await confirm(create([3n], recipient));
  await confirm(receiver.submit(boardAddress));
  await approve();
  await assert.rejects(confirm(receiver.withdraw(boardAddress, {gasLimit: 150000})));
  assert.equal(await board.withdrawable(recipient), 3n);
  assert.equal(await held(), 3n);
});
