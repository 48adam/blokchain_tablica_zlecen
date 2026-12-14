import fs from 'node:fs';
import solc from 'solc';

export function compile(additionalSources = {}) {
  const sources = {
    'TaskBoard.sol': {content: fs.readFileSync(new URL('../src/TaskBoard.sol', import.meta.url), 'utf8')},
    ...additionalSources
  };
  const output = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity', sources,
    settings: {evmVersion: 'shanghai', outputSelection: {'*': {'*': ['abi', 'evm.bytecode.object']}}}
  })));
  const errors = (output.errors ?? []).filter(entry => entry.severity === 'error');
  if (errors.length) throw new Error(errors.map(entry => entry.formattedMessage).join('\n'));
  return output.contracts;
}
