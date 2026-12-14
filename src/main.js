import {Contract, JsonRpcProvider, formatEther, isAddress, parseEther} from 'ethers';

const abi = [
  'function taskCount() view returns (uint256)',
  'function getTask(uint256) view returns (tuple(address client,address contractor,string title,uint256 itemCount,uint256 approvedCount,uint256 totalReward,bool active))',
  'function getItem(uint256,uint256) view returns (tuple(string description,uint256 reward,uint8 status))',
  'function withdrawable(address) view returns (uint256)',
  'function createTask(address,string)',
  'function addItem(uint256,string,uint256)',
  'function activateTask(uint256) payable',
  'function submitItem(uint256,uint256)',
  'function requestRevision(uint256,uint256)',
  'function approveItem(uint256,uint256)',
  'function withdraw()',
  ...['InvalidInput','IncorrectDeposit','UnknownTask','UnknownItem','Unauthorized','InvalidStatus','EmptyBalance','TransferFailed','TaskAlreadyActive','TaskInactive'].map(name => 'error ' + name + '()')
];

const $ = id => document.getElementById(id);
const provider = new JsonRpcProvider('http://127.0.0.1:8545');
const dialog = $('dialog');
const itemDialog = $('item-dialog');
const createForm = $('create');
const itemForm = $('add-item-form');
const account = $('account');
const addressInput = $('connect').elements.address;
const statusNames = ['Otwarty', 'Do akceptacji', 'Zaakceptowany'];
let contract;
let busy = false;
let draftId;

function element(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

function report(value, error = false) {
  $('message').textContent = value;
  $('message').classList.toggle('error', error);
}

function showError(error) {
  return error.reason || error.shortMessage || error.message;
}

function setBusy(value) {
  busy = value;
  ['new-task', 'refresh', 'account', 'submit-task', 'save-item'].forEach(id => { $(id).disabled = busy || !contract; });
  document.querySelectorAll('#tasks button').forEach(button => { button.disabled = busy || button.dataset.unavailable === 'yes'; });
  $('connect').querySelector('button').disabled = busy;
  $('withdraw').disabled = busy || !contract || $('withdraw').dataset.available !== 'yes';
}

async function refresh() {
  const [count, balance] = await Promise.all([contract.taskCount(), contract.withdrawable(account.value)]);
  const taskIds = Array.from({length: Number(count)}, (_, index) => count - BigInt(index));
  const cards = await Promise.all(taskIds.map(async id => {
    const task = await contract.getTask(id);
    const card = element('article', '');
    card.className = 'task';
    card.append(element('h3', task.title));
    const progress = task.active ? task.approvedCount + '/' + task.itemCount + ' zaakceptowanych' : 'Szkic';
    card.append(element('small', 'Zadanie #' + id + ' · ' + progress + ' · Zleceniobiorca ' + task.contractor));
    const list = element('ul', '');
    const items = await Promise.all(Array.from({length: Number(task.itemCount)}, (_, index) => contract.getItem(id, index)));
    items.forEach((item, index) => {
      const row = element('li', '');
      const details = element('div', '');
      details.append(element('strong', item.description), document.createElement('br'),
        element('small', formatEther(item.reward) + ' ETH' + (task.active ? ' · ' + statusNames[Number(item.status)] : '')));
      const actions = element('div', '');
      actions.className = 'actions';
      const action = (label, method, secondary = false) => {
        const button = element('button', label);
        if (secondary) button.className = 'secondary';
        button.onclick = () => transaction(signed => signed[method](id, index));
        actions.append(button);
      };
      if (task.active && account.value === task.contractor && item.status === 0n) action('Zgłoś wykonanie', 'submitItem');
      if (task.active && account.value === task.client && item.status === 1n) {
        action('Do poprawy', 'requestRevision', true);
        action('Zaakceptuj', 'approveItem');
      }
      row.append(details, actions);
      list.append(row);
    });
    card.append(list);
    if (!task.active && account.value === task.client) {
      const actions = element('div', '');
      actions.className = 'actions';
      const add = element('button', '+ Dodaj podpunkt');
      add.className = 'secondary';
      if (task.itemCount >= 20n) add.dataset.unavailable = 'yes';
      add.onclick = () => {
        draftId = id;
        itemForm.reset();
        $('item-error').textContent = '';
        itemDialog.showModal();
      };
      const activate = element('button', 'Aktywuj i wpłać ' + formatEther(task.totalReward) + ' ETH');
      if (task.itemCount === 0n) activate.dataset.unavailable = 'yes';
      activate.onclick = () => transaction(signed => signed.activateTask(id, {value: task.totalReward}));
      actions.append(add, activate);
      card.append(actions);
    }
    return card;
  }));
  $('count').textContent = count.toString();
  $('balance').textContent = formatEther(balance) + ' ETH';
  $('withdraw').dataset.available = balance > 0n ? 'yes' : 'no';
  if (!cards.length) {
    const empty = element('p', 'Tablica jest pusta. Utwórz pierwsze zadanie.');
    empty.className = 'empty';
    cards.push(empty);
  }
  $('tasks').replaceChildren(...cards);
}

async function transaction(send, afterConfirmation, onError = report) {
  if (busy) return;
  setBusy(true);
  report('Oczekiwanie na potwierdzenie transakcji…');
  try {
    const signer = await provider.getSigner(account.value);
    const receipt = await (await send(contract.connect(signer))).wait();
    afterConfirmation?.();
    report('Transakcja potwierdzona w bloku ' + receipt.blockNumber + '.');
    try { await refresh(); } catch (error) {
      report('Transakcja potwierdzona. Błąd odświeżania: ' + showError(error), true);
    }
  } catch (error) {
    report('');
    onError(showError(error), true);
  } finally { setBusy(false); }
}

$('connect').onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  setBusy(true);
  try {
    const address = addressInput.value.trim();
    if (!isAddress(address)) throw new Error('Wpisz poprawny adres kontraktu.');
    if (await provider.getCode(address) === '0x') throw new Error('Pod tym adresem nie ma kontraktu w sieci lokalnej.');
    const next = new Contract(address, abi, provider);
    const signers = await provider.listAccounts();
    if (!signers.length) throw new Error('Ganache nie udostępnia kont testowych.');
    await next.taskCount();
    account.replaceChildren(...signers.map((signer, index) => new Option('Konto ' + (index + 1) + ' · ' + signer.address, signer.address)));
    contract = next;
    await refresh();
    report('Połączono z kontraktem.');
  } catch (error) {
    report('Błąd połączenia: ' + showError(error), true);
  } finally { setBusy(false); }
};

async function reload() {
  if (busy || !contract) return;
  setBusy(true);
  try { await refresh(); report(''); }
  catch (error) { report(showError(error), true); }
  finally { setBusy(false); }
}

account.onchange = reload;
$('refresh').onclick = reload;
$('withdraw').onclick = () => transaction(signed => signed.withdraw());

$('new-task').onclick = () => {
  createForm.reset();
  createForm.elements.contractor.replaceChildren(...[...account.options].map(option => new Option(option.text, option.value)));
  createForm.elements.contractor.value = [...account.options].find(option => option.value !== account.value)?.value ?? account.value;
  $('create-error').textContent = '';
  dialog.showModal();
};
$('close').onclick = () => { if (!busy) dialog.close(); };
$('close-item').onclick = () => { if (!busy) itemDialog.close(); };
[dialog, itemDialog].forEach(modal => {
  modal.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
});
createForm.onsubmit = event => {
  event.preventDefault();
  if (busy) return;
  const errorOutput = $('create-error');
  errorOutput.textContent = '';
  const data = new FormData(createForm);
  const title = data.get('title').trim();
  if (!title) {
    errorOutput.textContent = 'Uzupełnij tytuł.';
    return;
  }
  transaction(
    signed => signed.createTask(data.get('contractor'), title),
    () => dialog.close(),
    error => { errorOutput.textContent = error; }
  );
};

itemForm.onsubmit = event => {
  event.preventDefault();
  if (busy) return;
  const data = new FormData(itemForm);
  const description = data.get('description').trim();
  const errorOutput = $('item-error');
  errorOutput.textContent = '';
  if (!description) {
    errorOutput.textContent = 'Uzupełnij opis.';
    return;
  }
  let reward;
  try {
    reward = parseEther(data.get('reward').trim().replace(',', '.'));
    if (reward <= 0n) throw new Error();
  } catch {
    errorOutput.textContent = 'Wpisz dodatnią kwotę z maksymalnie 18 miejscami po przecinku.';
    return;
  }
  transaction(
    signed => signed.addItem(draftId, description, reward),
    () => itemDialog.close(),
    error => { errorOutput.textContent = error; }
  );
};
