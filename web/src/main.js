import {getAddress,isAddress,parseUnits} from 'ethers';
import {createView} from './view.js';
import {TESTNET,RPC,identity,guard,readSale,creation,contractCall,balanceHandle,handles,checkResult,send,
  operatorCall,checkOperatorReceipt,checkBidReady} from './protocol.js';
import {verifyAsset} from './wallet-asset.js';

const RECENT='privacy.meme:confidential:97:v1', LANGUAGE='privacy.meme:lang';
const param=key=>new URL(location.href).searchParams.get(key);
function stored(key){try{return localStorage.getItem(key);}catch{return null;}}
function remember(key,value){try{localStorage.setItem(key,value);}catch{}}
function recent(){
  try{return JSON.parse(stored(RECENT)).filter(x=>isAddress(x.address)&&typeof x.name==='string'&&typeof x.symbol==='string').slice(0,8);}
  catch{return [];}
}
function message(en,zh,kind='info'){return {en,zh,kind};}
let state={lang:(param('lang')||stored(LANGUAGE))==='zh'?'zh':'en',account:null,chainId:null,sale:null,
  tab:"explore",market:null,indexError:false,inspect:null,inspecting:false,verified:null,unlocked:null,page:1,search:"",filter:"all",recent:recent(),wallets:[],busy:null,notice:null,results:null,tx:null};
let wallet, sdk, generation=0, stopListeners=()=>{},refreshing=false,hideTimer;
const render=createView(action);
function draw(patch){state={...state,...patch};render(state);}
function addressURL(sale=state.sale){
  const u=new URL(location.pathname,location.origin);
  if(!sale&&state.tab!=='explore')u.searchParams.set('tab',state.tab);
  if(!sale&&state.tab==='verify'&&state.inspect)u.searchParams.set('sale',state.inspect);
  if(sale)u.searchParams.set('sale',sale.address);
  u.searchParams.set('lang',state.lang);
  return u.href;
}
function replace(sale=state.sale){history.replaceState(null,'',addressURL(sale));}
function forget(){
  clearTimeout(hideTimer);
  sdk?.clearSession();
  draw({results:null,unlocked:null});
}
function walletReset(){
  generation++;forget();stopListeners();
  wallet=null;
  draw({account:null,chainId:null,tx:null,notice:null,busy:null,
    sale:state.sale?{...state.sale,hasBid:false,claimed:false,funded:false,operator:false}:null});
}
function watch(raw){
  stopListeners();
  wallet=raw;
  const changed=async()=>{
    const version=++generation;
    forget();
    draw({account:null,chainId:null,busy:null,notice:null,tx:null,
      sale:state.sale?{...state.sale,hasBid:false,claimed:false,funded:false,operator:false}:null});
    try{
      const current=await identity(raw);
      if(generation!==version)return;
      if(!current.account)return walletReset();
      draw(current);
      if(state.sale)await action('refresh');
    }catch{if(generation===version)walletReset();}
  };
  const events=[['chainChanged',changed],['accountsChanged',changed],['disconnect',walletReset]];
  for(const [name,fn] of events)raw.on?.(name,fn);
  stopListeners=()=>{for(const [name,fn] of events)raw.removeListener?.(name,fn);stopListeners=()=>{};};
}
const providers=new Map();
function addWallet(raw,name){
  if(typeof raw?.request!=='function'||providers.size>=32||Array.from(providers.values()).includes(raw))return;
  const id='wallet-'+providers.size;
  const label=typeof name==='string'&&name.trim()&&!/[\p{Cc}\p{Cf}]/u.test(name)?name.slice(0,42):'Browser wallet';
  providers.set(id,raw);
  draw({wallets:[...state.wallets,{id,name:label}]});
}
window.addEventListener('eip6963:announceProvider',e=>addWallet(e.detail?.provider,e.detail?.info?.name));
window.dispatchEvent(new Event('eip6963:requestProvider'));
function discover(){
  for(const [key,name] of [['trustwallet','Trust Wallet'],['okxwallet','OKX Wallet'],['bitkeep','Bitget Wallet'],['binancew3w','Binance Wallet']]){
    try{const p=window[key];addWallet(p?.ethereum||p,name);}catch{}
  }
  try{
    const list=window.ethereum?.providers;
    if(Array.isArray(list)&&list.length)for(const p of list.slice(0,32))addWallet(p,p.isRabby?'Rabby':p.isMetaMask?'MetaMask':'Browser wallet');
    else if(!providers.size)addWallet(window.ethereum,'Browser wallet');
  }catch{}
}
discover();window.addEventListener('ethereum#initialized',discover);
async function changeChain(raw){
  const chainId='0x61';
  const switchTo=()=>raw.request({method:'wallet_switchEthereumChain',params:[{chainId}]});
  try{await switchTo();}catch(e){
    if(Number(e.code)!==4902)throw e;
    await raw.request({method:'wallet_addEthereumChain',params:[{chainId,chainName:'BNB Smart Chain Testnet',
      nativeCurrency:{name:'Test BNB',symbol:'tBNB',decimals:18},rpcUrls:[RPC],blockExplorerUrls:['https://testnet.bscscan.com']}]});
    if(Number(await raw.request({method:'eth_chainId'}))!==TESTNET)await switchTo();
  }
}
function info(label,zh){draw({notice:message(label,zh)});}
async function sync(address,check){
  const same=state.sale?.address===address;
  const owner=state.chainId===TESTNET?state.account:null;
  // A verified row lets a visitor read through the site even when their browser
  // cannot reach a public RPC. All wallet operations read both contracts directly.
  const row=state.market?.sales.find(item=>item.address===address&&item.verified&&item.chainId===TESTNET);
  const sale=!owner&&!same&&row&&!state.market.stale?{...row,hasBid:false,claimed:false,funded:false,operator:false}:await readSale(address,owner,owner?wallet:null);
  check();
  const entry={address:sale.address,name:sale.name,symbol:sale.symbol};
  const items=[entry,...state.recent.filter(m=>m.address!==sale.address)].slice(0,8);
  remember(RECENT,JSON.stringify(items));
  draw({tab:'sale',sale,recent:items,...(same?{}:{results:null,unlocked:null})});
  if(same||param('sale')===address&&param('tab')!=='verify')replace();
  else history.pushState(null,'',addressURL());
}
function explain(e,stage){
  if(e.code===4001||e.code==='ACTION_REJECTED')return ['Wallet request declined.','钱包请求已取消。'];
  if(e.message==='terms')return ['Check the name, ticker and duration.','请检查名称、代号和时长。'];
  if(e.message==='timeout')return ['Still pending. Check the transaction before trying again.','交易仍在等待中，请先检查交易状态。'];
  if(e.message==='wallet')return ['Reconnect your bidding account on BSC Testnet.','请在 BSC 测试网重新连接申购账户。'];
  if(e.message==='operator')return ['Operator status changed. Refresh and authorize this sale again if needed.','操作授权状态已变更。请刷新，必要时重新授权本次发行。'];
  if(e.message==='closed')return ['Unable to authorize. Check the bidding window, wallet, and device clock.','无法授权。请检查申购期限、钱包和设备时间。'];
  if(e.message==='deposit')return ['Bid stopped. Shield at least 45 cUSDCMock in Wallet and try again.','已停止申购。请在钱包中准备至少 45 cUSDCMock，再重试。'];
  if(e.message==='changed-balance')return ['Balance changed during encryption. Check your wallet and retry. No bid sent.','加密期间余额发生了变化。请检查钱包后重试，未发送申购。'];
  if(stage==='asset')return ['Could not verify the BSC Testnet payment token. No transaction sent.','无法验证 BSC 测试网支付代币。未发送交易。'];
  if(stage==='check-funds')return ['Could not privately check the deposit. Retry after your shield has processed. No bid sent.','无法私密核对保证金。请等隐匿存款处理完成后重试。未发送申购。'];
  if(e.message==='unverified'||e.message==='badAddress')return ['Use a sale address created by this BSC Testnet version.','请使用此版本在 BSC 测试网上创建的发行地址。'];
  if(stage==='encrypt')return ['Encryption failed. Check Zama connectivity and retry. No bid sent.','加密失败，请检查 Zama 网络并重试。未发送申购。'];
  if(stage==='decrypt')return ['Decryption unavailable. Check your bidding wallet and retry after Zama processes the claim.','请确认申购钱包，等待 Zama 处理领取交易后再尝试解密。'];
  if(stage==='share')return ['Copy this page’s address to share the launch.','请复制本页地址以分享发行。'];
  if(stage==='read')return ['Could not verify the sale. Check the address and testnet RPC before retrying.','无法验证发行，请确认地址和测试网 RPC 后重试。'];
  if(stage==='wallet')return ['Check your wallet and select BSC Testnet (97).','请检查钱包并选择 BSC 测试网 (97)。'];
  if(stage==='submitted')return ['Check the transaction in the explorer and refresh before retrying.','请在浏览器检查交易并刷新后再试。'];
  return ['Transaction failed. Check tBNB for gas, your account and the launch phase.','交易失败，请检查 tBNB 燃料费余额、账户和发行阶段。'];
}
let fetching=false,inspection=0;
async function publicData(path=''){
  const response=await fetch('/api/confidential/sales'+path,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(28000)});
  if(!response.ok)throw Error('index');
  return response.json();
}
async function loadMarket(){
  if(fetching)return;
  fetching=true;
  try{
    const market=await publicData();
    if(!Array.isArray(market.sales))throw Error('index');
    draw({market,indexError:false,loaded:Date.now()});
  }catch{draw({indexError:true});}
  finally{fetching=false;}
}
async function inspect(target){
  const id=++inspection;
  draw({inspecting:true,verified:null});
  try{
    const verified=await publicData('/'+target);
    if(!verified.verified||verified.address!==target)throw Error('unverified');
    if(id===inspection)draw({verified});
  }catch{
    if(id===inspection)draw({notice:message('No verified record yet. Check the address and retry after indexing.','暂未找到验证记录。请核对地址，索引完成后再试。','error')});
  }finally{if(id===inspection)draw({inspecting:false});}
}
function route(tab,target=null,push=true){
  if(!['explore','portfolio','verify','create','scenarios'].includes(tab))tab='explore';
  if(target&&!isAddress(target))return draw({notice:message('Enter a valid sale address.','请输入有效的发行地址。','error')});
  generation++;inspection++;forget();
  const address=target?getAddress(target):null;
  draw({tab,sale:null,inspect:address,verified:null,inspecting:false,busy:null,notice:null,tx:null,page:1,search:'',filter:'all'});
  if(push&&addressURL()!==location.href)history.pushState(null,'',addressURL());
  if(tab==='verify'&&address)inspect(address);
  if(push)document.getElementById('launches').scrollIntoView?.({block:'start'});
}
function readRoute(){
  const target=param('sale');
  route(param('tab')||'explore',param('tab')==='verify'?target:null,false);
  if(target&&param('tab')!=='verify')action('open',target);
}
async function action(name,payload){
  if(name==='language'){draw({lang:payload});remember(LANGUAGE,payload);replace();return;}
  if(name==='hide'){forget();return;}
  if(state.busy)return;
  if(name==='disconnect'){walletReset();return;}
  if(name==='new'||name==='tab')return route(payload||'explore');
  if(name==='verify')return route('verify',payload);
  if(name==='reload')return loadMarket();
  if(name==='search'||name==='filter')return draw({[name]:payload,page:1});
  if(name==='page')return draw({page:Number(payload)});
  if(['open','decrypt'].includes(name))forget();
  const op=++generation;
  const check=()=>{if(op!==generation)throw Error('changed');};
  const address=state.sale?.address;
  let stage=name;
  draw({busy:name,notice:null,...(['refresh','share','decrypt'].includes(name)?{}:{tx:null})});
  try{
    if(name==='connect'||name==='switch'){
      stage='wallet';
      const raw=name==='connect'?providers.get(payload):wallet;
      if(!raw)throw Error('wallet');
      if(name==='connect')await raw.request({method:'eth_requestAccounts'});else await changeChain(raw);
      const current=await identity(raw);check();
      if(!current.account)throw Error('wallet');
      watch(raw);draw({...current,results:null});
      if(address&&current.chainId===TESTNET){stage='read';await sync(address,check);}
      return;
    }
    if(name==='open'||name==='refresh'){
      stage='read';
      const target=name==='open'?payload:address;
      if(!isAddress(target))throw Error('badAddress');
      await sync(getAddress(target),check);
      if(name==='open')document.getElementById('launches').scrollIntoView?.({block:'start'});
      return;
    }
    if(name==='share'){
      await navigator.clipboard.writeText(addressURL());check();
      draw({notice:message('Launch link copied.','已复制发行链接。','ok')});return;
    }
    const raw=wallet, user=state.account;
    if(!raw||!user||state.chainId!==TESTNET)throw Error('wallet');
    await guard(raw,user);check();
    if(name==='balance'||name==='receipt'){
      stage='decrypt';
      const [kind,target]=payload.split(':');
      const addr=getAddress(target);
      const record=state.sale?.address===addr?state.sale:state.market?.sales.find(s=>s.address===addr);
      if(!record||record.address!==addr)throw Error('unverified');
      forget();
      info('Your wallet authorizes a private read. No gas is charged.','请授权私密读取，无需燃料费。');
      sdk=await import('./zama.js');check();
      let value;
      if(name==='receipt'){
        const refs=await handles(raw,user,addr,record.version);check();
        value=checkResult(await sdk.decryptResult(raw,user,addr,refs),record.version);
      }else{
        const {contract,handle}=await balanceHandle(raw,user,addr,kind);check();
        value=await sdk.decryptBalance(raw,user,contract,handle);
        if(kind==='escrow'&&!['0','45'].includes(value))throw Error('result');
      }
      check();await guard(raw,user);check();
      if(document.hidden)return forget();
      draw({unlocked:{address:addr,kind,value},notice:null});
      hideTimer=setTimeout(forget,60000);
      return;
    }
    let tx;
    if(name==='create'){
      if((payload.version??3)===3){
        stage='asset';
        await verifyAsset(raw,user);check();
      }
      tx=await creation(payload);
    }else if(name==='authorize'||name==='revoke'){
      stage='read';
      tx=await operatorCall(raw,user,address,name);
    }else{
      stage='read';
      await sync(address,check);check();
      if(name==='decrypt'){
        stage='decrypt';
        if(!state.sale.claimed)throw Error('claim');
        info('Sign to read this sale’s result. No gas is charged.','请签名查看本轮结果，无需燃料费。');
        sdk=await import('./zama.js');check();
        const refs=await handles(raw,user,address,state.sale.version);check();
        const values=await sdk.decryptResult(raw,user,address,refs);
        check();await guard(raw,user);check();
        if(document.hidden)return forget();
        draw({results:checkResult(values,state.sale.version),notice:null});
        clearTimeout(hideTimer);hideTimer=setTimeout(forget,60000);
        return;
      }
      let input=['claimFor','setLogo'].includes(name)?payload:undefined;
      if(name==='bid'){
        let checkedHandle;
        if(state.sale.version===3){
          if(!state.sale.operator)throw Error('operator');
          stage='check-funds';
          info('Sign a private cUSDCMock balance check. Your balance stays on this device.','请签名私密核对 cUSDCMock 余额。解密后的余额仅在本机使用。');
          sdk=await import('./zama.js');check();
          const {contract,handle}=await balanceHandle(raw,user,address,'cash');check();
          const units=parseUnits(await sdk.decryptBalance(raw,user,contract,handle),6);check();
          if(units<45000000n)throw Error('deposit');
          checkedHandle=handle;
        }
        stage='encrypt';
        info('Encrypting locally with Zama. The first key download can take a minute.','正在本机使用 Zama 加密，首次下载密钥可能需要一分钟。');
        sdk=await import('./zama.js');check();
        input=await sdk.encryptLots(raw,user,address,payload);check();
        if(checkedHandle){
          stage='check-funds';
          await checkBidReady(raw,user,address,checkedHandle);check();
        }
      }
      tx=contractCall(state.sale,name,input);
    }
    check();stage='send';
    if(name==='authorize')info('Review temporary operator access on cUSDCMock. The bid needs a separate transaction.','请核对 cUSDCMock 临时操作授权。申购需另行确认交易。');
    else info('Review the BSC Testnet transaction in your wallet.','请在钱包确认 BSC 测试网交易。');
    const receipt=await send(raw,user,tx,check,hash=>{
      check();stage='submitted';draw({tx:hash,notice:message('Waiting for confirmation…','等待确认…')});
    });
    check();
    if(name==='authorize'||name==='revoke')checkOperatorReceipt(receipt,user,tx);
    const target=name==='create'?getAddress(receipt.contractAddress):address;
    if(name==='create')history.pushState(null,'',addressURL({address:target}));
    loadMarket();
    await sync(target,check);check();
    draw({notice:name==='create'?message('Launch confirmed. Copy the link to invite other test wallets.','发行已确认。复制链接邀请其他测试钱包。','ok'):
      name==='bid'&&state.sale.version===3?message('Bid recorded. Decrypt the deposit to confirm funding.','申购已记录，请解密保证金确认实际入账。','ok'):
      message('Confirmed on BSC Testnet.','已在 BSC 测试网确认。','ok')});
  }catch(e){
    if(op===generation)draw({notice:message(...explain(e,stage),'error')});
  }finally{if(op===generation)draw({busy:null});}
}

draw({});
readRoute();loadMarket();
window.addEventListener('popstate',()=>{if(state.busy){replace();return;}readRoute();});
setInterval(()=>{if(!document.hidden&&!state.busy)loadMarket();},20000);
window.addEventListener('pagehide',()=>{generation++;forget();draw({busy:null});});
window.addEventListener('pageshow',e=>{if(e.persisted)walletReset();});
setInterval(async()=>{
  if(!state.sale||state.sale.finalized||state.busy||refreshing||document.hidden)return;
  const version=generation;
  refreshing=true;
  try{
    const account=state.chainId===TESTNET?state.account:null;
    const sale=await readSale(state.sale.address,account,account?wallet:null);
    if(version===generation)draw({sale});
  }catch{if(version===generation&&!state.notice)info('Live update delayed. Refresh to retry.','更新延迟，请刷新重试。');}
  finally{refreshing=false;}
},15000);
