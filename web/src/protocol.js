import { BrowserProvider, Contract, ContractFactory, Interface, JsonRpcProvider, getAddress, getCreateAddress, keccak256, formatUnits, toQuantity, isHexString, ZeroAddress, ZeroHash } from 'ethers';
import sale from '../../build/ConfidentialLaunch.json' with {type:'json'};
import cash from '../../build/LaunchCash.json' with {type:'json'};
import saleV2 from '../../build/ConfidentialLaunchV2.json' with {type:'json'};
import cashV2 from '../../build/LaunchCashV2.json' with {type:'json'};
import saleV3 from '../../build/ConfidentialLaunchV3.json' with {type:'json'};
import { WRAPPER, WRAPPER_ABI, verifyAssetAt } from './wallet-identity.js';

const payment=new Interface([...WRAPPER_ABI,
  'function isOperator(address holder,address spender) view returns(bool)',
  'function setOperator(address operator,uint48 until)',
  'event OperatorSet(address indexed holder,address indexed operator,uint48 until)'
]);

export const RPC='https://bsc-testnet.bnbchain.org';
const BACKUP='https://bsc-testnet-rpc.publicnode.com';
export const TESTNET=97;
const sources=[RPC, BACKUP].map(url=>new JsonRpcProvider(url,97,{staticNetwork:true,batchMaxCount:1,cacheTimeout:-1}));
function artifacts(version){
  if(version===3)return {sale:saleV3,cash:{abi:payment}};
  if(version===2)return {sale:saleV2,cash:cashV2};
  if(version===1)return {sale,cash};
  throw Error('unverified');
}
export function safeName(s){
  if(typeof s!=='string'||!s.trim()||s!==s.trim()||/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(s)||new TextEncoder().encode(s).length>32)throw Error('terms');
  return s;
}
export async function creation({name,symbol,minutes,version=3}){
  if(typeof symbol!=='string'||!/^[A-Z0-9]{1,10}$/.test(symbol)||![2,5,15,60,1440].includes(minutes))throw Error('terms');
  const {sale:launch}=artifacts(version);
  return new ContractFactory(launch.abi,launch.bytecode).getDeployTransaction(safeName(name),symbol,minutes*60);
}
export function contractCall(state,method,input){
  const version=state.version??1;
  const {sale:launch,cash:credit}=artifacts(version);
  let args=[];
  if(method==='bid'){
    if(!isHexString(input?.handle,32)||input.handle===ZeroHash||!isHexString(input?.proof,true)||input.proof==='0x')throw Error('action');
    args=[input.handle,input.proof];
  }else if(version>=2&&method==='claimFor'){
    const owner=getAddress(input);
    if(owner===ZeroAddress)throw Error('action');
    args=[owner];
  }else if(version>=2&&method==='setLogo'){
    if(!isHexString(input,32)||input===ZeroHash)throw Error('action');
    args=[input];
  }else if(!['fund','finalize','claim'].includes(method))throw Error('action');
  const fund=method==='fund';
  if(version===3&&(fund||state.cash!==WRAPPER))throw Error('unverified');
  if(version===3&&method==='bid'&&!state.operator)throw Error('operator');
  const address=getAddress(fund?state.cash:state.address);
  if(fund&&address!==getCreateAddress({from:state.address,nonce:1}))throw Error('unverified');
  const target=new Contract(address,fund?credit.abi:launch.abi);
  return {to:address,data:target.interface.encodeFunctionData(method,args)};
}

// V1 reports whole lots. V2 and V3 settle in hundredths and always round down.
// Check the available inventory and conservation with integer base units.
export function checkResult(values,version=1){
  if(![1,2,3].includes(version)||!Array.isArray(values)||values.length!==5)throw Error('result');
  const [requested,allocated,paid,refund,tokens]=values;
  const scale=version>=2?100n:1n;
  // Only an unbacked V3 bid may settle without a deposit. All amounts
  // including its effective order must be zero in that case.
  const deposit=version===3&&Array.from(values).every(n=>n===0n)?0n:45000000n;
  if(Array.from(values).some(n=>typeof n!=='bigint'||n<0n)||requested>100n||
    allocated>requested*scale||paid!==allocated*(450000n/scale)||
    paid+refund!==deposit||tokens!==allocated*(100000000000n/scale))throw Error('result');
  if(allocated!==requested*scale&&allocated!==0n){
    if(version===1)throw Error('result');
    // A partial fill must be possible for some integer oversubscribed demand
    // with at most 63 other wallets, each bidding no more than 100 lots.
    const numerator=requested*10000n;
    const minDemand=numerator/(allocated+1n)+1n;
    const maxDemand=numerator/allocated;
    if(minDemand>maxDemand||maxDemand<=100n||minDemand>requested+6300n)throw Error('result');
  }
  if(allocated===0n&&requested>=50n)throw Error('result');
  const units=(n,decimals=6)=>formatUnits(n,decimals).replace(/\.0$/,'');
  return {requested:String(requested),allocated:version>=2?units(allocated,2):String(allocated),
    paid:units(paid),refund:units(refund),tokens:units(tokens)};
}
export async function identity(p){
  const [accounts,id]=await Promise.all([p.request({method:'eth_accounts'}),p.request({method:'eth_chainId'})]);
  return {account:accounts[0]?getAddress(accounts[0]):null,chainId:Number(id)};
}
export async function guard(p,from){
  const current=await identity(p);
  if(!current.account||current.account===ZeroAddress||current.account!==getAddress(from)||current.chainId!==TESTNET)throw Error('wallet');
}
async function checked(provider){
  if(Number(await provider.send('eth_chainId',[]))!==TESTNET)throw Error('network');
  return provider;
}
export async function verified(provider,address,blockTag='latest'){
  const hash=keccak256(await provider.getCode(address,blockTag));
  if(hash===saleV3.codeHash){
    const tag=blockTag==='latest'?await provider.getBlockNumber():blockTag;
    await verifyAssetAt((method,...params)=>provider.send(method,params),toQuantity(tag));
    return 3;
  }
  const child=keccak256(await provider.getCode(getCreateAddress({from:address,nonce:1}),blockTag));
  if(hash===saleV2.codeHash&&child===cashV2.codeHash)return 2;
  if(hash===sale.codeHash&&child===cash.codeHash)return 1;
  throw Error('unverified');
}
export async function pair(p,address,blockTag){
  address=getAddress(address);
  if(blockTag===undefined||blockTag==='latest')blockTag=await p.getBlockNumber();
  const version=await verified(p,address,blockTag);
  const caddr=version===3?WRAPPER:getCreateAddress({from:address,nonce:1});
  const abi=artifacts(version);
  const c=new Contract(address,abi.sale.abi,p),t=new Contract(caddr,abi.cash.abi,p);
  const opts={blockTag};
  const [asset,issuer,actualVersion]=await Promise.all([c.cash(opts),version===3?null:t.sale(opts),version>=2?c.version(opts):1n]);
  if((version!==3&&issuer!==address)||asset!==caddr||Number(actualVersion)!==version)throw Error('unverified');
  return {version,caddr,c,t};
}
export async function readSale(address,user,raw){
  address=getAddress(address);
  if(user&&!raw)throw Error('wallet');
  if(user)await guard(raw,user);
  async function load(p){
    await checked(p);
    const block=await p.getBlock('latest');
    const opts={blockTag:block.number};
    const {version,caddr,c,t}=await pair(p,address,block.number);
    const [creator,name,symbol,deadline,count,finalized,hasBid,claimed,funded,claims,logo,operator]=await Promise.all([
      c.creator(opts),c.name(opts),c.symbol(opts),c.deadline(opts),c.count(opts),c.finalized(opts),
      user?c.hasBid(user,opts):false,user?c.claimed(user,opts):false,user&&version!==3?t.funded(user,opts):false,
      version>=2?c.claimedCount(opts):null,version>=2?c.logo(opts):ZeroHash,
      user&&version===3?t.isOperator(user,address,opts):false
    ]);
    if(!/^[A-Z0-9]{1,10}$/.test(symbol)||count>64n||(claims!==null&&claims>count))throw Error('unverified');
    if(user)await guard(raw,user);
    return {address,cash:caddr,version,creator,name:safeName(name),symbol,deadline:Number(deadline),now:block.timestamp,
      count:Number(count),finalized,hasBid,claimed,funded,operator,claims:claims===null?null:Number(claims),logo};
  }
  if(raw) {
    const client=new BrowserProvider(raw,'any',{cacheTimeout:-1});
    try{return await load(client);}finally{client.destroy();}
  }
  let failure;
  for(const p of sources){try{return await load(p);}catch(e){failure=e;}}
  throw failure;
}

// Never encode an operator from a listing, URL parameter, or supplied ABI.
// Read the deployed sale, cUSDCMock and its implementation from the bidder's
// provider first. ERC-7984 operator approval is time-bound, not amount-bound.
export async function operatorCall(raw,user,address,method){
  if(!['authorize','revoke'].includes(method))throw Error('action');
  const sale=await readSale(address,user,raw);
  if(sale.version!==3||sale.cash!==WRAPPER||sale.address===getAddress(user))throw Error('unverified');
  const grant=method==='authorize';
  if(grant===sale.operator)throw Error('operator');
  const now=Math.floor(Date.now()/1000);
  const until=grant?Math.min(sale.deadline-1,sale.now+300,now+300):0;
  if(grant&&(sale.finalized||sale.hasBid||sale.count>=64||!Number.isSafeInteger(until)||
     Math.abs(sale.now-now)>120||until<=Math.max(sale.now,now)))throw Error('closed');
  return {to:WRAPPER,data:payment.encodeFunctionData('setOperator',[sale.address,until])};
}

export function checkOperatorReceipt(receipt,user,tx){
  if(Number(receipt?.status)!==1||getAddress(receipt.from)!==getAddress(user)||
    getAddress(receipt.to)!==WRAPPER||tx.to!==WRAPPER)throw Error('receipt');
  const [sale,expiry]=payment.decodeFunctionData('setOperator',tx.data);
  const topic=payment.getEvent('OperatorSet').topicHash;
  const logs=receipt.logs.filter(log=>!log.removed&&getAddress(log.address)===WRAPPER&&log.topics[0]===topic);
  if(logs.length!==1)throw Error('receipt');
  const [holder,operator,until]=payment.decodeEventLog('OperatorSet',logs[0].data,logs[0].topics);
  if(holder!==getAddress(user)||operator!==sale||until!==expiry)throw Error('receipt');
}

// Pin both runtime checks, issuer checks and ciphertext read to the same block.
async function walletRead(raw,user,address,read){
  await guard(raw,user);
  const p=new BrowserProvider(raw,'any',{cacheTimeout:-1});
  try{
    const blockTag=await p.getBlockNumber();
    const contracts=await pair(p,getAddress(address),blockTag);
    const result=await read(contracts,{blockTag});
    await guard(raw,user);
    return result;
  }finally{p.destroy();}
}
export async function handles(raw,user,address,expectedVersion){
  return walletRead(raw,user,address,async({c,version},opts)=>{
    if(expectedVersion!==undefined&&expectedVersion!==version)throw Error('unverified');
    const refs=Array.from(await c.resultOf(user,opts));
    if(refs.some(ref=>ref===ZeroHash))throw Error('claim');
    return refs;
  });
}
// Encryption and private reads can take long enough for an operator permission
// to expire or the balance to change. Recheck both before opening the wallet.
export async function checkBidReady(raw,user,address,expectedHandle){
  return walletRead(raw,user,address,async({c,t,version},opts)=>{
    if(version!==3||!isHexString(expectedHandle,32)||expectedHandle===ZeroHash)throw Error('unverified');
    const [active,handle]=await Promise.all([t.isOperator(user,c.target,opts),t.confidentialBalanceOf(user,opts)]);
    if(!active)throw Error('operator');
    if(handle!==expectedHandle)throw Error('changed-balance');
  });
}

// A zero balance handle means an uninitialized ERC-7984 balance. Bind that
// interpretation and every decryption request to a fresh, verified local read.
let pendingBalances=new WeakMap();
export function clearBalanceRequests(){pendingBalances=new WeakMap();}
export async function balanceHandle(raw,user,saleAddress,kind){
  if(!['tokens','cash','escrow'].includes(kind))throw Error('balance');
  const request={account:getAddress(user)};
  pendingBalances.set(raw,request);
  const result=await walletRead(raw,user,saleAddress,async({c,t,version},opts)=>{
    const target=kind==='cash'?t:c;
    if(kind==='escrow'&&version!==3)throw Error('balance');
    const handle=kind==='escrow'?await c.escrowOf(user,opts):await target.confidentialBalanceOf(user,opts);
    if(!isHexString(handle,32)||(kind==='escrow'&&handle===ZeroHash))throw Error('balance');
    return {contract:target.target,handle};
  });
  if(pendingBalances.get(raw)!==request)throw Error('wallet');
  Object.assign(request,result,{expires:Date.now()+60000});
  return result;
}
export function consumeBalanceRequest(raw,user,contract,handle){
  const request=pendingBalances.get(raw);
  pendingBalances.delete(raw);
  if(!request||request.account!==getAddress(user)||request.contract!==getAddress(contract)||
     request.handle!==handle||!request.expires||Date.now()>=request.expires)throw Error('unverified');
}

export async function send(raw,user,tx,check,submitted) {
  await guard(raw,user);
  const request={...tx,from:user,value:'0x0',chainId:'0x61'};
  const gas=BigInt(await raw.request({method:'eth_estimateGas',params:[request]}));
  if(gas>12000000n)throw Error('gas');
  request.gas=toQuantity(gas*12n/10n+30000n);
  await guard(raw,user);
  check();
  const hash=await raw.request({method:'eth_sendTransaction',params:[request]});
  if(!isHexString(hash,32))throw Error('hash');
  submitted(hash);
  for(let n=0;n<100;n++){
    check();
    const receipt=await raw.request({method:'eth_getTransactionReceipt',params:[hash]});
    if(receipt){
      if(Number(receipt.status)!==1||receipt.transactionHash.toLowerCase()!==hash.toLowerCase()||getAddress(receipt.from)!==user)throw Error('revert');
      return receipt;
    }
    await new Promise(r=>setTimeout(r,1400));
  }
  throw Error('timeout');
}
