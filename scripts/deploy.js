import {ContractFactory, JsonRpcProvider} from 'ethers';
import {compile} from './compile.js';

const provider = new JsonRpcProvider('http://127.0.0.1:8545');
const signer = await provider.getSigner(0);
const {abi, evm} = compile()['TaskBoard.sol'].TaskBoard;
const contract = await new ContractFactory(abi, evm.bytecode.object, signer).deploy();
await contract.waitForDeployment();
console.log('Adres kontraktu:', await contract.getAddress());
await provider.destroy();
