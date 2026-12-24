import fs from 'node:fs';
import path from 'node:path';
import solc from 'solc';
import { keccak256 } from 'ethers';

const sale = 'contracts/ConfidentialLaunchV3.sol';
const name = 'ConfidentialLaunchV3';
const errors = 'contracts/ConfidentialLaunch.sol';
const sources = Object.fromEntries([sale, errors].map(file => [file, { content: fs.readFileSync(file, 'utf8') }]));
const input = {
  language: 'Solidity',
  sources,
  settings: {
    optimizer: { enabled: true, runs: 100 },
    viaIR: true,
    evmVersion: 'cancun',
    outputSelection: { [sale]: { [name]: [
      'abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences'
    ] } }
  }
};
function resolve(name) {
  const full = path.resolve('node_modules', name);
  if (!full.startsWith(path.resolve('node_modules') + path.sep) || !fs.existsSync(full)) {
    return { error: 'Missing import ' + name };
  }
  const contents = fs.readFileSync(full, 'utf8');
  sources[name] = { content: contents };
  return { contents };
}
const output = JSON.parse(solc.compile(JSON.stringify(input), { import: resolve }));
for (const e of output.errors ?? []) console.error(e.formattedMessage);
if (output.errors?.some(e => e.severity === 'error')) process.exit(1);

fs.mkdirSync('build', { recursive: true });
const { abi, evm } = output.contracts[sale][name];
const bytecode = '0x' + evm.bytecode.object;
const deployedBytecode = '0x' + evm.deployedBytecode.object;
const codeHash = keccak256(deployedBytecode);
console.log(name, 'init', (bytecode.length - 2) / 2, 'runtime', (deployedBytecode.length - 2) / 2, codeHash);
// Include the maximum 224 bytes of ABI-encoded constructor parameters.
if ((bytecode.length - 2) / 2 + 224 > 49152 || (deployedBytecode.length - 2) / 2 > 24576 ||
    Object.keys(evm.deployedBytecode.immutableReferences).length) throw Error('Deployment size or runtime mismatch');
fs.writeFileSync('build/' + name + '.json', JSON.stringify({
  name, abi, bytecode, deployedBytecode, codeHash, compiler: solc.version()
}));
fs.writeFileSync('build/v3-standard-input.json', JSON.stringify(input, null, 2));
