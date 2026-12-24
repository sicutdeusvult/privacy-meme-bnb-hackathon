import { getAddress, formatUnits, parseUnits, isHexString, ZeroAddress, ZeroHash } from 'ethers';
import { guard } from './protocol.js';

import { USDC, WRAPPER, implementation, abi, verifyAssetAt } from './wallet-identity.js';
export { USDC, WRAPPER, USDC_ABI, WRAPPER_ABI, verifyAssetAt } from './wallet-identity.js';
export const MINT_AMOUNT=10_000_000n;

function units(value,min=1n){
  if(typeof value!=='bigint'||value<min||value>=(1n<<64n))throw Error('amount');
  return value;
}
export function parseAmount(text){
  if(typeof text!=='string'||!/^\d{1,14}(?:\.\d{1,6})?$/.test(text.trim()))throw Error('amount');
  return units(parseUnits(text.trim(),6));
}
export const formatAmount=amount=>formatUnits(amount,6).replace(/\.0$/,'');
export function recipient(address,user){
  try{
    const target=address.trim();
    if(isHexString(target,20)){
      const to=getAddress(target);
      if(![ZeroAddress,USDC,WRAPPER,implementation,getAddress(user),'0x000000000000000000000000000000000000dEaD'].includes(to))return to;
    }
  }catch{}
  throw Error('recipient');
}
function handle(value){
  if(!isHexString(value,32)||value===ZeroHash)throw Error('request');
  return value.toLowerCase();
}
function proof(value){
  if(!isHexString(value,true)||value==='0x')throw Error('action');
  return value;
}

// Read the identity, linkage and requested state at a single block. Do not
// send balances, accounts or ciphertexts to another RPC as a fallback.
async function snapshot(raw,user,read){
  await guard(raw,user);
  const rpc=(method,...params)=>raw.request({method,params});
  const block=await rpc('eth_blockNumber');
  const result=await verifyAssetAt(rpc,block,read);
  await guard(raw,user);
  return result;
}
export const verifyAsset=(raw,user)=>snapshot(raw,user);
export const readAsset=(raw,user)=>snapshot(raw,user,async(call,block)=>{
  const [balance,allowance,handle,gas]=await Promise.all([
    call(USDC,'balanceOf',user),call(USDC,'allowance',user,WRAPPER),
    call(WRAPPER,'confidentialBalanceOf',user),raw.request({method:'eth_getBalance',params:[user,block]})
  ]);
  return {balance,allowance,handle,gas:BigInt(gas)};
});
export async function pendingUnwraps(raw,user,ids){
  if(!Array.isArray(ids)||ids.length>32)throw Error('request');
  const requests=ids.map(handle);
  return snapshot(raw,user,async call=>{
    const results=[];
    async function read(id){
      const receiver=await call(WRAPPER,'unwrapRequester',id);
      if(receiver===ZeroAddress)return null;
      if(receiver!==getAddress(user)||await call(WRAPPER,'unwrapAmount',id)!==id)throw Error('request');
      return id;
    }
    for(let i=0;i<requests.length;i+=4)results.push(...await Promise.all(requests.slice(i,i+4).map(read)));
    return results;
  });
}
export async function pendingUnwrap(raw,user,requestId){
  const [amount]=await pendingUnwraps(raw,user,[requestId]);
  if(amount===null)throw Error('finalized');
  return amount;
}

// No native value, operators, arbitrary spenders, or externally supplied
// contract addresses. Only the two public boundaries take amounts in clear.
export function assetTx(user,method,input){
  const owner=getAddress(user);
  if(owner===ZeroAddress)throw Error('wallet');
  const tx=(to,name,...args)=>({to,data:abi(to).encodeFunctionData(name,args)});
  switch(method){
    case 'mint':return tx(USDC,'mint',owner,MINT_AMOUNT);
    case 'mint100':return tx(USDC,'mint',owner,100_000_000n);
    case 'approve':return tx(USDC,'approve',WRAPPER,units(input));
    case 'wrap':return tx(WRAPPER,'wrap',owner,units(input));
    case 'send':return tx(WRAPPER,'confidentialTransfer',recipient(input?.to,owner),handle(input.handle),proof(input.proof));
    case 'unwrap':return tx(WRAPPER,'unwrap',owner,owner,handle(input?.handle),proof(input.proof));
    case 'finalize':return tx(WRAPPER,'finalizeUnwrap',handle(input?.id),units(input.amount,0n),proof(input.proof));
    default:throw Error('action');
  }
}

// Success alone does not establish a payment. For an encrypted transfer the
// receipt identifies the *actual* amount via a fresh handle, possibly zero.
export function parseAssetReceipt(receipt,user,method,input){
  const owner=getAddress(user),{to}=assetTx(owner,method,input);
  if(Number(receipt?.status)!==1||getAddress(receipt.from)!==owner||getAddress(receipt.to)!==to)throw Error('receipt');
  function event(address,name,...expected){
    const iface=abi(address),topic=iface.getEvent(name).topicHash;
    const logs=receipt.logs.filter(log=>!log.removed&&getAddress(log.address)===address&&log.topics[0]===topic);
    if(logs.length!==1)throw Error('receipt');
    const args=iface.decodeEventLog(name,logs[0].data,logs[0].topics);
    if(expected.some((value,i)=>value!==args[i]))throw Error('receipt');
    return args;
  }
  if(method==='mint')event(USDC,'Transfer',ZeroAddress,owner,MINT_AMOUNT);
  if(method==='mint100')event(USDC,'Transfer',ZeroAddress,owner,100_000_000n);
  if(method==='approve')event(USDC,'Approval',owner,WRAPPER,input);
  if(method==='wrap'){
    event(USDC,'Transfer',owner,WRAPPER,input);
    return {handle:handle(event(WRAPPER,'ConfidentialTransfer',ZeroAddress,owner).amount)};
  }
  if(method==='send')return {handle:handle(event(WRAPPER,'ConfidentialTransfer',owner,recipient(input.to,owner)).amount)};
  if(method==='unwrap'){
    const id=handle(event(WRAPPER,'ConfidentialTransfer',owner,ZeroAddress).amount);
    event(WRAPPER,'UnwrapRequested',owner,id,id);
    return {id,handle:id};
  }
  if(method==='finalize'){
    const id=handle(input.id);
    event(WRAPPER,'UnwrapFinalized',owner,id,id,input.amount);
    event(USDC,'Transfer',WRAPPER,owner,input.amount);
  }
  return {};
}
