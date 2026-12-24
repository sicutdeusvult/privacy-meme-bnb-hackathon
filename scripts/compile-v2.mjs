import fs from 'node:fs';
import path from 'node:path';
import solc from 'solc';
import { keccak256 } from 'ethers';

const sale = 'contracts/ConfidentialLaunchV2.sol';
const credits = 'contracts/ConfidentialLaunch.sol';
const sources = Object.fromEntries([sale, credits].map(file => [file, { content: fs.readFileSync(file, 'utf8') }]));
const input = {
  language: 'Solidity',
  sources,
  settings: {
    optimizer: { enabled: true, runs: 100 },
    viaIR: true,
    evmVersion: 'cancun',
    outputSelection: { '*': { '*': [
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
for (const [file, name, artifact] of [
  [credits, 'LaunchCash', 'LaunchCashV2'],
  [sale, 'ConfidentialLaunchV2', 'ConfidentialLaunchV2']
]) {
  const { abi, evm } = output.contracts[file][name];
  const bytecode = '0x' + evm.bytecode.object;
  const deployedBytecode = '0x' + evm.deployedBytecode.object;
  const codeHash = keccak256(deployedBytecode);
  console.log(artifact, 'init', (bytecode.length - 2) / 2, 'runtime', (deployedBytecode.length - 2) / 2, codeHash);
  // Allow for all 224 bytes of the sale's ABI-encoded constructor parameters.
  if ((bytecode.length - 2) / 2 + 224 > 49152 || (deployedBytecode.length - 2) / 2 > 24576 ||
      Object.keys(evm.deployedBytecode.immutableReferences).length) throw Error('Deployment size or runtime mismatch');
  fs.writeFileSync('build/' + artifact + '.json', JSON.stringify({
    name, abi, bytecode, deployedBytecode, codeHash, compiler: solc.version()
  }));
}
fs.writeFileSync('build/v2-standard-input.json', JSON.stringify(input, null, 2));
