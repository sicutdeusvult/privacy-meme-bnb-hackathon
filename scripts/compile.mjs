import fs from 'node:fs';
import path from 'node:path';
import solc from 'solc';
import { keccak256 } from 'ethers';
const file='contracts/ConfidentialLaunch.sol';
const sources={[file]:{content:fs.readFileSync(file,'utf8')}};
const input={language:'Solidity',sources,settings:{optimizer:{enabled:true,runs:100},viaIR:true,evmVersion:'cancun',outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object','evm.deployedBytecode.immutableReferences']}}}};
function resolve(name) {
  const full=path.resolve('node_modules',name);
  if(!full.startsWith(path.resolve('node_modules')+path.sep)||!fs.existsSync(full))return {error:'Missing import '+name};
  const contents=fs.readFileSync(full,'utf8');
  sources[name]={content:contents};
  return {contents};
}
const output=JSON.parse(solc.compile(JSON.stringify(input),{import:resolve}));
for(const e of output.errors??[]) console.error(e.formattedMessage);
if(output.errors?.some(e=>e.severity==='error'))process.exit(1);
fs.mkdirSync('build',{recursive:true});
for(const name of ['LaunchCash','ConfidentialLaunch']){
  const {abi,evm}=output.contracts[file][name];
  const bytecode='0x'+evm.bytecode.object, deployedBytecode='0x'+evm.deployedBytecode.object;
  const codeHash=keccak256(deployedBytecode);
  console.log(name, 'init', bytecode.length/2-1,'runtime',deployedBytecode.length/2-1,codeHash);
  if(bytecode.length>49152*2+2-512||deployedBytecode.length>24576*2+2||Object.keys(evm.deployedBytecode.immutableReferences).length)throw Error('Deployment size or runtime mismatch');
  fs.writeFileSync('build/'+name+'.json',JSON.stringify({name,abi,bytecode,deployedBytecode,codeHash,compiler:solc.version()}));
}
fs.writeFileSync('build/standard-input.json',JSON.stringify(input,null,2));
