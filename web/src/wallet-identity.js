import { Interface, isHexString, keccak256 } from 'ethers';

// Zama's BSC testnet mocks. Pin both the ERC-1967 proxy and its current
// implementation. A wrapper upgrade requires an explicit review of this list.
export const USDC='0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
export const WRAPPER='0xbD875FBC6048461f703691793049Da082CeF9e78';
export const implementation='0xc2200ccdB8900A7678F0223528536332c2496795';
const slot='0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const runtimes=[
  [USDC,'0x30c5c5fee30da7c6725cffb2af65daaa880f21c0cb60d62ad7d8e34ad714ae45'],
  [WRAPPER,'0x4dd1ec8423d73471628d29a7581964d9133e1b2ba7922f242d2a7466fc61af83'],
  [implementation,'0x6d98842582269352d60edda8eb3537701b4efbbfcbbab4b4081e454d0a1908be']
];
export const USDC_ABI=[
  'function decimals() view returns(uint8)',
  'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)',
  'function mint(address,uint256)',
  'event Transfer(address indexed from,address indexed to,uint256 amount)',
  'event Approval(address indexed owner,address indexed spender,uint256 amount)'
];
export const WRAPPER_ABI=[
  'function decimals() view returns(uint8)',
  'function rate() view returns(uint256)',
  'function underlying() view returns(address)',
  'function confidentialBalanceOf(address) view returns(bytes32)',
  'function unwrapRequester(bytes32) view returns(address)',
  'function unwrapAmount(bytes32) view returns(bytes32)',
  'function wrap(address,uint256) returns(bytes32)',
  'function confidentialTransfer(address,bytes32,bytes) returns(bytes32)',
  'function unwrap(address,address,bytes32,bytes) returns(bytes32)',
  'function finalizeUnwrap(bytes32,uint64,bytes)',
  'event ConfidentialTransfer(address indexed from,address indexed to,bytes32 indexed amount)',
  'event UnwrapRequested(address indexed receiver,bytes32 indexed unwrapRequestId,bytes32 amount)',
  'event UnwrapFinalized(address indexed receiver,bytes32 indexed unwrapRequestId,bytes32 encryptedAmount,uint64 cleartextAmount)'
];
const token=new Interface(USDC_ABI),wrapper=new Interface(WRAPPER_ABI);
export const abi=address=>address===USDC?token:wrapper;

// Bind wallet reads and sale contract checks to identical code pins, linkage
// and decimal checks at a single numeric BSC testnet block.
export async function verifyAssetAt(rpc,block,read) {
  if(!/^0x[0-9a-f]+$/i.test(block))throw Error('unverified');
  const call=async(to,name,...args)=>{
    const iface=abi(to),data=iface.encodeFunctionData(name,args);
    const result=await rpc('eth_call',{to,data},block);
    return iface.decodeFunctionResult(name,result)[0];
  };
  const [codes,word,underlying,rate,decimals,wrappedDecimals,result]=await Promise.all([
    Promise.all(runtimes.map(async([address,hash])=>keccak256(await rpc('eth_getCode',address,block))===hash)),
    rpc('eth_getStorageAt',WRAPPER,slot,block),call(WRAPPER,'underlying'),call(WRAPPER,'rate'),
    call(USDC,'decimals'),call(WRAPPER,'decimals'),read?.(call,block)
  ]);
  if(!codes.every(Boolean)||!isHexString(word,32)||word.toLowerCase()!=='0x'+'0'.repeat(24)+implementation.slice(2).toLowerCase()||
     underlying!==USDC||rate!==1n||decimals!==6n||wrappedDecimals!==6n)throw Error('unverified');
  return result;
}
