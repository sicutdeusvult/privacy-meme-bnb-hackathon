const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);
const short = address => address ? address.slice(0, 6) + '…' + address.slice(-4) : '—';
const disabled = condition => condition ? ' disabled' : '';
const icons = {
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  back: '<path d="M20 12H4m6-6-6 6 6 6"/>',
  external: '<path d="M6 18 18 6M8 6h10v10"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14-4L4 10m0-5v5h5m-5 3a8 8 0 0 0 14 4l2-3m0 5v-5h-5"/>',
  link: '<path d="m9 15 6-6m-3 9-2 2a4.25 4.25 0 1 1-6-6l4-4a4.25 4.25 0 0 1 5-.8m-1-3.2 2-2a4.25 4.25 0 1 1 6 6l-4 4a4.25 4.25 0 0 1-5 .8"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
};
const icon = name => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const explorer = (value, type = 'address') => {
  const valid = type === 'address' ? /^0x[\da-f]{40}$/i : /^0x[\da-f]{64}$/i;
  if (!valid.test(value)) return '—';
  return `<a class="address" href="https://testnet.bscscan.com/${type}/${value}" target="_blank" rel="noopener noreferrer" title="${value}">${short(value)}${icon('external')}</a>`;
};
const detail = (title, value) => `<div><dt>${title}</dt><dd>${value}</dd></div>`;
const durations = [2, 5, 15, 60, 1440];

export function createView(onAction) {
  let state = {}, dialogType, clock, previousLayout;
  let sampledAt = 0, sampledTime = 0;
  const board = $('#board'), modal = $('#modal'), status = $('#status');
  const translations = Array.from(document.querySelectorAll('[data-zh]'), item => [item, item.textContent]);
  const t = (en, zh) => state.lang === 'zh' ? zh : en;
  const currency = sale => sale.version===3?'cUSDCMock':'cUSD';
  const walletLink = (sale,label) => {
    const query=/^0x[a-f0-9]{40}$/i.test(sale?.address)?'sale='+sale.address+'&amp;':'';
    return `<a class="address wallet-link" href="https://privacy.meme/wallet/?${query}lang=${t('en','zh')}">${label||t('Open Wallet','打开钱包')}${icon('arrow')}</a>`;
  };
  const isTestnet = () => Number(state.chainId) === 97;
  const blocked = () => disabled(state.busy);
  const connectLabel = () => t('Connect wallet', '连接钱包');
  const gasLink = () => `<a class="faucet" href="https://www.bnbchain.org/en/testnet-faucet" target="_blank" rel="noopener noreferrer">${t('Get test tBNB','领取测试 tBNB')}${icon('external')}</a>`;
  const pageTitle = () => t('Confidential launches', '机密发行') + ' · privacy.meme';
  const displayTime = seconds => new Date(Number(seconds) * 1000).toLocaleString(
    t('en-US', 'zh-CN'), { month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short' }
  );
  const action = (id, label, symbol, cls = 'button primary wide') =>
    `<button type="button" class="${cls}" data-action="${id}"${id === 'hide' ? '' : blocked()}>${symbol ? icon(symbol) : ''}${label}</button>`;
  const walletGate = () => {
    if (!state.account) return action('connect', connectLabel());
    if (!isTestnet()) return action('switch', t('Switch to BSC Testnet', '切换到 BSC 测试网'));
    return '';
  };

  function showDialog(type) {
    dialogType = type;
    const guide = type === 'guide';
    const title = guide ? t('How it works', '运作方式') : state.account ? t('Wallet', '钱包') : connectLabel();
    const wallets = state.wallets || [];
    let body;
    if (guide) {
      body = `
        <ol>
          <li><b>${t('Create a test launch', '创建测试发行')}</b>
          <p>${t('V3 uses Wallet’s cUSDCMock across launches. Mint test USDCMock and shield it in Wallet. Shield and unshield amounts are public. Keep tBNB for gas. Test assets have no monetary value.', 'V3 发行共用钱包中的 cUSDCMock。先在钱包领取测试 USDCMock 并转为隐私余额。转入、转出金额公开。请预留 tBNB 支付网络费，测试资产没有实际价值。')} ${gasLink()}</p></li>
          <li><b>${t('Submit an encrypted bid', '提交加密申购')}</b>
          <p>${t('Authorize this sale for up to five minutes. Choose 1–100 lots. Sign a private balance check, then confirm the encrypted bid with a fixed 45 cUSDCMock deposit. A zero deposit counts as a zero bid. V1 and V2 use 45 separate test cUSD credits per sale.', '为本次发行授权，最长五分钟。选择 1 至 100 份，签名私密核对余额后确认加密申购。保证金固定为 45 cUSDCMock，实际入账为零则有效申购为零。V1 和 V2 各自使用本轮专用的 45 测试 cUSD。')}</p></li>
          <li><b>${t('Settle without a public reveal', '无需公开揭示即可结算')}</b>
          <p>${t('Anyone can finalize after the deadline. Zama computes on encrypted quantities. Each lot costs 0.45 payment tokens and delivers 100,000 tokens. Below 50 lots, all deposits are refunded. V2 and V3 scale demand above 100 lots proportionally, rounding down to 0.01 lot.', '截止后任何人均可发起结算。Zama 直接计算加密份数。每份以 0.45 个支付代币获配 100,000 枚代币。总需求不足 50 份则退还全部保证金。V2 和 V3 共 100 份，超额按比例分配，向下取整至 0.01 份。')}</p></li>
          <li><b>${t('Claim and decrypt privately', '领取并私密解密')}</b>
          <p>${t('Claim with the bidding wallet to receive your allocation and unused deposit. Authorize a separate decryption request to read your own result. The creator can decrypt total proceeds. In a successful sale with a single bidder, that total reveals the exact bid. Small groups can also leak individual amounts.', '使用申购钱包领取获配代币和剩余保证金。单独授权解密请求，查看个人结果。创建者可解密总收入。若成功发行且仅有一人申购，总收入会揭示该用户的确切申购金额。参与人数少时，也可能推断个人金额。')}</p></li>
        </ol>
        <div class="disclosure">${icon('eye')}<p>${t('Addresses, timing, participation and transaction counts are public. Small groups or shared devices can reveal more. Never share your wallet secrets.', '地址、时间、参与记录和交易次数均为公开信息。人数过少或共用设备可能暴露更多信息。切勿透露钱包密钥。')}</p></div>`;
    } else if (state.account) {
      body = `<p class="full-address">${escape(state.account)}</p>
        ${walletGate()}${action('disconnect', t('Disconnect', '断开连接'), null, 'button wide')}`;
    } else {
      body = wallets.length ? wallets.map(({name}, index) =>
        `<button type="button" class="button wide between" data-wallet="${index}"${blocked()}>${escape(name === 'Browser wallet' ? t(name, '浏览器钱包') : name)}${icon('arrow')}</button>`
      ).join('') :
        `<p>${t('Open this page in a wallet browser or connect a browser extension that supports BSC Testnet. Then reload this page.', '请在钱包浏览器中打开此页面，或使用支持 BSC 测试网的浏览器钱包扩展，然后刷新页面。')}</p>`;
    }
    modal.innerHTML = `
      <div class="between"><h2 id="modal-title">${title}</h2>
      <button class="close" type="button" data-local="close" aria-label="${t('Close','关闭')}">${icon('close')}</button></div>
      ${body}`;
    if (!modal.open) modal.showModal();
  }

  function press(id,value,label,cls='button'){
    return `<button type="button" class="${cls}" data-action="${id}" data-value="${escape(value)}"${blocked()}>${label}</button>`;
  }
  function tabs(){
    return [['explore',t('Explore','浏览')],['portfolio',t('Portfolio','我的资产')],['verify',t('Verify','验证')],['scenarios',t('Test cases','测试场景')],['create',t('+ Create','+ 创建')]]
      .map(([id,label])=>press('tab',id,label,id===(state.tab==='sale'?'explore':state.tab)?'selected':'')).join('');
  }
  const eq=(x,y)=>x&&y&&x.toLowerCase()===y.toLowerCase();
  const validLogo=logo=>/^0x[0-9a-f]{64}$/i.test(logo)&&BigInt(logo)!==0n;
  // No remote images or user-provided SVG. A missing bitmap gets a stable address identicon.
  function logo(sale){
    const custom=validLogo(sale.logo);
    const bits=BigInt(custom?sale.logo:(/^0x[0-9a-f]{40}$/i.test(sale.address)?sale.address:0)).toString(2).padStart(256,'0');
    let path='';
    for(let i=0;i<256;i++){
      const x=i%16,y=Math.floor(i/16);
      if(bits[custom?i:100+Math.floor(y/2)*4+Math.floor(Math.min(x,15-x)/2)]==='1')path+=`M${x} ${y}h1v1h-1Z`;
    }
    return `<svg class="pixel" aria-hidden="true" viewBox="-2 -2 20 20" shape-rendering="crispEdges"><path fill="currentColor" d="${path}"/></svg>`;
  }
  function logoEditor(s){
    if(s.version<2||validLogo(s.logo)||!eq(s.creator,state.account)||!isTestnet())return '';
    return `<details class="logo-edit"><summary>${t('Set a permanent pixel logo','设置永久像素标志')}</summary>
    <p class="note">${t('Select a high-contrast image. A 16 × 16 bitmap is stored on-chain once. Only the pixels you preview are published.','选择高对比度图片。链上仅存储预览中的 16 × 16 像素图，仅可设置一次。')}</p>
    <input type="file" id="logo-file" accept="image/png,image/webp,image/jpeg" aria-label="${t('Logo image','标志图片')}"><div id="preview"></div></details>`;
  }
  async function previewLogo(file){
    const holder=$('#preview');
    holder.textContent='';
    if(!file)return;
    try{
      if(file.size>2097152||!/^image\/(png|webp|jpeg)$/.test(file.type))throw Error();
      const bitmap=await createImageBitmap(file,{resizeWidth:16,resizeHeight:16,resizeQuality:'high'});
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=16;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(bitmap,0,0,16,16);bitmap.close();
      const data=ctx.getImageData(0,0,16,16).data;
      let bits=0n;
      for(let i=0;i<data.length;i+=4){
        const light=(data[i]*.299+data[i+1]*.587+data[i+2]*.114)*data[i+3]/255;
        bits=bits*2n+BigInt(light>112);
      }
      if(!bits||bits===(1n<<256n)-1n)throw Error();
      const hex='0x'+bits.toString(16).padStart(64,'0');
      if($('#logo-file')?.files[0]===file)holder.innerHTML=logo({logo:hex})+press('setLogo',hex,t('Publish permanently','永久发布'));
    }catch{holder.textContent=t('Choose a high-contrast PNG, WebP or JPG up to 2 MiB.','请选择不超过 2 MiB 的高对比度 PNG、WebP 或 JPG。');}
  }
  function rules(version){
    return version>=2?t('100 lots available. Below 50 lots, all deposits are refunded. Above 100, each bid receives its share of 100 lots, rounded down to 0.01 lot. You pay only for filled lots.','供应 100 份。需求不足 50 份，全额退款。超过 100 份时按申购比例分配，向下取整至 0.01 份。仅就获配部分付款。'):
      t('V1 fills every valid request if demand reaches 50 lots. Otherwise all deposits are refunded.','V1 总需求达到 50 份时全额分配有效申购，否则全额退款。');
  }
  function statusOf(s){
    return s.finalized?t('Finalized','已结算'):s.deadline<=s.now?t('Awaiting finalization','待结算'):s.count>=64?t('Full','已满'):t('Bidding','申购中');
  }
  function openForm(){
    return `<form id="open-form" class="address-form" autocomplete="off">
      <input id="sale-address" required maxlength="42" pattern="0x[a-fA-F0-9]{40}" placeholder="${t('Sale address · 0x…','发行地址 · 0x…')}" aria-label="${t('Sale address','发行地址')}">
      <button class="button"${blocked()}>${state.tab==='verify'?t('Verify','验证'):t('Open','打开')}${icon('arrow')}</button></form>`;
  }
  function indexNote(){
    const m=state.market;
    return `<div class="between index-status"><span>${state.indexError||m?.stale?t('Index delayed. Retry or open a sale directly.','索引延迟。请重试或直接打开发行。'):!m?t('Reading BSC Testnet…','正在读取 BSC 测试网…'):
      (m.complete?t('Indexed through','已索引至'):t('Syncing through','同步至'))+' #'+escape(m.indexedTo)+' · '+t('Chain 97','链 97')}</span>
      ${press('reload','',icon('refresh')+t('Refresh','刷新'),'row')}</div>`;
  }
  function privacyTools(s,claimed){
    if(!state.account||!isTestnet())return '';
    const active=state.unlocked?.address===s.address?state.unlocked:null;
    const r=active?.value;
    return `<div class="private">
      <div class="row">${icon('lock')}${t('Private reads','私密读取')}</div>
      <div class="chips">
        ${claimed&&state.tab==='portfolio'?press('receipt','receipt:'+s.address,t('Allocation & refund','获配与退款')):''}
        ${press('balance','tokens:'+s.address,'$'+escape(s.symbol))}
        ${press('balance','cash:'+s.address,currency(s))}
        ${s.version===3&&(s.hasBid||claimed||s.events?.some(e=>e.type==='BidAccepted'&&eq(e.bidder,state.account)))?
          press('balance','escrow:'+s.address,t('Check deposit','核对保证金')):''}
      </div>
      ${!active?'':`<dl class="facts">${active.kind==='receipt'?
        detail(s.version===3?t('Effective bid','有效申购'):t('Requested lots','申购份数'),escape(r.requested))+detail(t('Allocated lots','获配份数'),escape(r.allocated))+
        detail(t('Paid','实付'),escape(r.paid)+' '+currency(s))+detail(t('Refund','退款'),escape(r.refund)+' '+currency(s))+detail(t('Tokens','代币'),escape(r.tokens)):
        detail(active.kind==='escrow'?t('Actual deposit','实际保证金'):t('Balance','余额'),escape(r)+' '+(active.kind==='tokens'?escape(s.symbol):currency(s)))}</dl>
        ${s.version===3&&(active.kind==='escrow'&&r==='0'||active.kind==='receipt'&&r.paid==='0'&&r.refund==='0')?noDeposit():''}
        ${action('hide',t('Hide now','立即隐藏'),'eye','button wide')}<p class="note">${t('Hidden after 60 seconds or when you leave this tab.','60 秒后或离开标签页时自动隐藏。')}</p>`}
    </div>`;
  }
  function participants(s){
    const bids=s.events.filter(e=>e.type==='BidAccepted');
    const claims=s.events.filter(e=>e.type==='Claimed');
    return {bid:bids.find(e=>eq(e.bidder,state.account)),claim:claims.find(e=>eq(e.bidder,state.account)),creator:eq(s.creator,state.account),
      unpaid:bids.filter(b=>!claims.some(c=>eq(c.bidder,b.bidder)))};
  }
  function card(s){
    const personal=state.tab==='portfolio',who=participants(s);
    const closed=s.deadline<=s.now||s.finalized;
    return `<article class="panel market-card"><div class="between">
      <span class="row identity">${logo(s)}<span><bdi>${escape(s.name)}</bdi><small>$${escape(s.symbol)} · V${escape(s.version)}</small></span></span>
      <span class="phase">${statusOf(s)}</span></div>
      <dl class="facts">
      ${detail(t('Sale contract','发行合约'),explorer(s.address))}
      ${detail(t('Payment','支付代币'),currency(s))}
      ${detail(t('Participants','参与人数'),escape(s.count)+' / 64')}
      ${detail(s.finalized?t('Claimed','已领取'):closed?t('Closed','已截止'):t('Time left','剩余时间'),s.finalized?escape(s.claims)+' / '+escape(s.count):closed?escape(displayTime(s.deadline)):`<span data-seconds="${Number(s.deadline)-Number(s.now)}">—</span>`)}
      ${personal?(who.creator?detail(t('Role','角色'),t('Creator','创建者')):'')+(who.bid?detail(t('My bid','我的申购'),explorer(who.bid.hash,'tx')):'')+(who.claim?detail(t('My claim','我的领取'),explorer(who.claim.hash,'tx')):''):''}
      </dl>
      <div class="chips">${press('open',s.address,(personal&&s.finalized&&who.bid&&!who.claim?t('Review claim','查看领取'):t('Open sale','打开发行'))+icon('arrow'),'button primary')}
      ${press('verify',s.address,t('Verify','验证'))}</div>
      ${personal?privacyTools(s,who.claim):''}</article>`;
  }
  function market(){
    const personal=state.tab==='portfolio',verify=state.tab==='verify';
    const title=personal?t('Confidential portfolio','机密资产'):verify?t('Verify a launch','验证发行'):t('Launch explorer','发行市场');
    const gate=personal&&walletGate();
    const sales=(state.market?.sales||[]).filter(s=>{
      const who=participants(s);
      return (!personal||!!who.creator||who.bid)&&
        (!state.search||[s.name,s.symbol,s.address].join(' ').toLowerCase().includes(state.search.toLowerCase().trim()))&&
        (state.filter==='all'||(state.filter==='settled'?s.finalized:!s.finalized&&s.deadline>s.now&&s.count<64));
    });
    const pages=Math.max(1,Math.ceil(sales.length/12)),page=Math.min(pages,state.page||1);
    return `<section class="market"><div class="between market-head"><h2>${title}</h2>${!gate&&!personal?openForm():''}</div>
    ${personal?`<p class="subtitle">${t('Created sales and bids are matched in this browser. Sign to decrypt a receipt or balance. Each V3 sale shows the same shared cUSDCMock balance.','在本机匹配创建与申购记录。签名解密收据或余额。每次 V3 发行均显示同一份共享的 cUSDCMock 余额。')} ${walletLink(null,t('View holdings and transfers','查看持仓与转账'))}</p>`:''}
    ${gate?`<div class="panel gate">${gate}</div></section>`:`
    <div class="market-filter"><input type="search" maxlength="64" id="search" value="${escape(state.search)}" aria-label="${t('Search launches','搜索发行')}" placeholder="${t('Search name, symbol or address','搜索名称、代码或地址')}">
    <select id="filter" aria-label="${t('Status','状态')}"><option value="all">${t('All stages','全部阶段')}</option><option value="open">${t('Bidding','申购中')}</option><option value="settled">${t('Finalized','已结算')}</option></select></div>
    <div class="market-grid">${sales.slice((page-1)*12,page*12).map(card).join('')}</div>
    ${!sales.length&&state.market?`<p class="panel empty">${personal?t('No matching sales for this account.','此账户暂无匹配的发行。'):t('No matching launches in the indexed blocks.','已索引区块内暂无匹配的发行。')}</p>`:''}
    ${pages>1?`<div class="chips">${page>1?press('page',page-1,t('Previous','上一页')):''} ${page} / ${pages} ${page<pages?press('page',page+1,t('Next','下一页')):''}</div>`:''}
    ${indexNote()}</section>`}`;
  }
  function verification(){
    const s=state.verified;
    if(!state.inspect)return market();
    const top=`<div class="between market-head"><h2>${t('Privacy verification','隐私验证')}</h2>${openForm()}</div>`;
    if(!s)return top+`<p class="panel">${state.inspecting?t('Checking chain records…','正在核对链上记录…'):escape(state.inspect)}</p>`;
    const v=s.version>=2, suffix=s.version===3?'V3':v?'V2':'';
    const names={Opened:t('Deployed','合约部署'),BidAccepted:t('Encrypted bid','加密申购'),Closed:t('Finalized','结算'),Claimed:t('Claim','领取'),LogoSet:t('Logo published','发布标志')};
    return top+`<div class="columns"><div class="stack">
    <article class="panel">
      <div class="between"><span class="row identity">${logo(s)}<span><bdi>${escape(s.name)}</bdi><small>$${escape(s.symbol)} · V${escape(s.version)}</small></span></span>
        ${press('open',s.address,t('Open','打开')+icon('arrow'))}</div>
      <dl class="facts">
      ${detail(t('Creation','部署'),explorer(s.creationTx,'tx'))}
      ${detail(t('Sale','发行合约'),explorer(s.address))}
      ${detail(s.version===3?t('cUSDCMock wrapper','cUSDCMock 封装合约'):t('cUSD issuer link','cUSD 发行绑定'),explorer(s.cash))}
      ${detail(t('Creator','创建者'),explorer(s.creator))}
      ${detail(t('Bids / claims','申购 / 领取'),escape(s.count)+' / '+escape(s.claims))}
      ${detail(t('Stage','阶段'),statusOf(s))}
      ${detail(t('Last checked','上次核对'),'#'+escape(s.block))}
      </dl>
      <p class="success row">${icon('check')}${t('Deployment input and both runtime hashes match','部署参数及两个运行时代码哈希匹配')}</p>
      <details class="hashes"><summary>${t('Runtime hashes and source','运行时哈希与源码')}</summary><p>${escape(s.codeHash)}</p><p>${currency(s)} · ${escape(s.cashCodeHash)}</p>
      <div class="chips"><a class="address" href="./ConfidentialLaunch${suffix}.sol.txt">${t('Contract source','合约源码')}</a>
      <a class="address" href="./${v?suffix.toLowerCase()+'-':''}standard-input.json">${t('Compiler input','编译输入')}</a></div></details>
      <p class="note">${s.stale?t('Cached record. Refresh to check for newer events.','缓存记录，请刷新核对新事件。'):t('Checks are made against BSC Testnet receipts by the indexer. A matching deployment does not certify the creator or their project.','索引器核对 BSC 测试网交易回执。部署匹配不能证明创建者身份或项目可信度。')}</p>
      ${press('verify',s.address,icon('refresh')+t('Check again','重新验证'),'button wide')}
    </article>
    <section class="panel disclosure-panel"><h3>${t('Allocation & liquidity','分配与流动性')}</h3>
      <p>${rules(s.version)}</p><p>${t('Each lot costs 0.45 '+currency(s)+' and delivers 100,000 tokens. The contract holds one billion tokens. Unallocated inventory stays locked. No pool or live liquidity is created.','每份价值 0.45 '+currency(s)+'，含 100,000 枚代币。合约持有十亿枚，剩余库存锁定。不创建交易池或真实流动性。')}</p>
      ${s.version===3?`<p>${t('Each bid attempts one 45 cUSDCMock deposit. A successful transaction can transfer zero if the balance falls short. Only funded orders count toward demand. Refunds return to the bidding wallet.','每笔申购尝试扣除 45 cUSDCMock。余额不足时交易可能成功但实际扣款为零。仅足额申购计入需求，退款直接返回申购钱包。')}</p>`:''}
      <p>${v?t('Claims compute each fill and refund. The creator receives aggregate proceeds after the last claim. Anyone can trigger a claim for a bidder.','领取时计算获配及退款。最后一人领取后，创建者才收到总收入。任何人可代为触发领取。'):t('V1 pays the creator at finalization.','V1 创建者在结算时收款。')}</p>
      <h3>${t('What stays private','保密内容')}</h3>
      <p>${t('Bids, demand, fills, payments and refunds are encrypted. Finalization proves the round closed. It does not disclose whether the threshold was met. Addresses, timing and counts are public. A participant can infer demand from a partial fill. Small groups and creator proceeds can reveal individual bids.','申购、需求、获配、付款和退款均加密。结算只证明本轮结束，不公开需求是否达标。地址、时间和人数公开。部分获配可能推算出总需求，小群体及创建者收入也可暴露个人金额。')}</p>
    </section></div>
    <section class="panel"><h2>${t('Transaction history','交易历史')}</h2>
      <p class="subtitle">${t('Follow each receipt on BscScan. Proof lengths refer to direct bid inputs.','在 BscScan 查看交易回执。证明长度仅针对直接申购。')}</p>
      ${s.events.map(e=>`<div class="evidence"><div class="between"><b>${names[e.type]||escape(e.type)}</b>${explorer(e.hash,'tx')}</div>
        <div class="between"><small>#${escape(e.block)} · ${escape(displayTime(e.time))}</small>${e.bidder?explorer(e.bidder):''}</div>
        ${e.proofBytes?`<details><summary>${t('Encrypted input','密文输入')} · ${escape(e.proofBytes)} ${t('proof bytes','字节证明')}</summary><code>${escape(e.handle)}</code></details>`:''}</div>`).join('')}
    </section></div>`;
  }
  function testCases(){
    return `<h2>${t('Three testnet scenarios','三个测试场景')}</h2>
    <p class="subtitle">${t('Expected V3 results. Create a separate sale for each case. Shield at least 45 cUSDCMock per bidder in Wallet. Use one wallet per bid. Authorize, bid, then finalize after the deadline, claim and decrypt.','以下为 V3 预期结果。每个场景新建一次发行。每笔申购使用独立钱包，先在钱包准备至少 45 cUSDCMock 隐私余额。授权后申购，截止后结算、领取并解密。')}</p>
    <div class="market-grid">${[
      ['MEET',t('Threshold met','达到门槛'),'17 + 33',t('17 and 33 lots fill. Refunds are 37.35 and 30.15 cUSDCMock.','获配 17 及 33 份，分别退回 37.35 及 30.15 cUSDCMock。')],
      ['BACK',t('Full refund','全额退款'),'49',t('No tokens allocated. The wallet receives all 45 cUSDCMock back.','未获配代币，钱包收回全部 45 cUSDCMock。')],
      ['FAIR',t('Oversubscribed','超额申购'),'100 + 100',t('Each wallet gets 50 lots, or 5 million tokens, and 22.50 cUSDCMock back.','每个钱包获配 50 份，即 500 万枚，并获退 22.50 cUSDCMock。')]
    ].map(([symbol,title,bids,outcome])=>`<section class="panel disclosure-panel"><h3>${title}</h3>
      <p class="case-bids">${bids} ${t('lots','份')}</p><p>${outcome}</p>${press('case',symbol,t('Prepare launch','准备发行')+icon('arrow'),'row')}</section>`).join('')}</div>
    <p class="note">${t('Use demonstration wallets only. Public test vectors deliberately disclose bid sizes. Never publish real private receipts.','仅使用演示钱包。公开测试样例会有意披露申购金额。切勿发布实际私密收据。')}</p>`;
  }
  function pendingClaims(s){
    const row=state.market?.sales.find(item=>item.address===s.address);
    if(!row||s.version<2||!s.finalized||s.claims>=s.count||!state.account||!isTestnet())return '';
    const pending=participants(row).unpaid.filter(e=>!eq(e.bidder,state.account));
    if(!pending.length)return '';
    return `<details class="hashes"><summary>${t('Trigger pending claims','代为触发待领取款项')}</summary><p class="note">${t('You pay test gas. Each bidder receives their own assets. The creator gets aggregate proceeds after the last claim.','你支付测试网燃料费，资产直接转给各申购者。最后一人领取后创建者收到总收入。')}</p>
      ${pending.map(e=>press('claimFor',e.bidder,t('Claim for ','代领 ')+escape(short(e.bidder)),'button wide')).join('')}</details>`;
  }

  function home() {
    const choices = durations.map(m => {
      const label = m === 1440 ? t('1 day', '1 天') : m === 60 ? t('1 hour', '1 小时') : m + t(' minutes', ' 分钟');
      return `<option value="${m}"${m === 15 ? ' selected' : ''}>${label}</option>`;
    }).join('');
    const recent = state.recent || [];
    return `
    <div class="columns">
      <section class="panel">
        <h2>${t('Create a launch', '创建发行')} · V3</h2>
        <p class="subtitle">${t('Create a confidential token on BSC Testnet. Bidders pay in cUSDCMock from Wallet and receive encrypted refunds there.', '在 BSC 测试网上部署机密代币。参与者使用钱包中的 cUSDCMock 申购，退款加密返回钱包。')}</p>
        <form id="create-form" autocomplete="off">
          <div class="split">
            <label>${t('Token name', '代币名称')}
              <input id="token-name" required maxlength="32" placeholder="${t('Night Owl', '夜猫子')}" spellcheck="false">
            </label>
            <label>${t('Ticker', '代币代码')}
              <input id="symbol" required maxlength="10" placeholder="OWL" pattern="[A-Z0-9]{1,10}" spellcheck="false">
            </label>
          </div>
          <label>${t('Bidding window', '申购时长')}<select id="minutes">${choices}</select></label>
          ${walletGate() || `<button type="submit" class="button primary wide"${blocked()}>${t('Deploy launch', '部署发行')}${icon('arrow')}</button>`}
          <p class="note">${t('Gas is paid in tBNB. Test tokens have no monetary value. No DEX pool is created.', '使用 tBNB 支付网络费。测试代币没有实际价值，不会创建交易池。')} ${gasLink()}</p>
          <p class="note">${rules(3)} ${t('You can set a permanent pixel logo after deployment.','部署后可设置永久像素标志。')}</p>
          <dl class="facts">
            ${detail(t('Total supply','代币总量'),'1,000,000,000')}
            ${detail(t('Test valuation target','测试估值目标'),'4,500 cUSDCMock')}
            ${detail(t('One lot','每份'),t('100,000 tokens · 0.45 cUSDCMock','100,000 枚 · 0.45 cUSDCMock'))}
            ${detail(t('Minimum total demand','最低总需求'),t('50 lots','50 份'))}
            ${detail(t('Wallet limit','钱包数量上限'), '64')}
          </dl>
        </form>
      </section>
      <div class="stack">
        <section class="panel">
          <h2>${t('Open a launch', '打开发行')}</h2>
          <p class="subtitle">${t('Use the confidential sale address shared by the creator.', '使用创建者分享的机密发行合约地址。')}</p>
          <form id="open-form" class="address-form" autocomplete="off">
            <input id="sale-address" aria-label="${t('Sale contract address','发行合约地址')}" required maxlength="42" pattern="0x[A-Fa-f0-9]{40}" spellcheck="false" placeholder="0x…">
            <button type="submit" class="button"${blocked()}>${t('Open', '打开')}${icon('arrow')}</button>
          </form>
          <div class="recent">
            <h3>${t('Recent on this device', '本机最近访问')}</h3>
            ${recent.length ? recent.map(({name, symbol, address}, index) =>
              `<button type="button" data-recent="${index}" class="between"${blocked()}>
                <span><bdi>${escape(name)}</bdi> <small>$${escape(symbol)}</small></span>
                <span class="row">${escape(short(address))}${icon('arrow')}</span>
              </button>`).join('') :
              `<p>${t('Launches you create or open here will appear on this device.', '此处会显示你在这台设备上创建或访问过的发行。')}</p>`}
          </div>
        </section>
        <section class="panel disclosure-panel">
          <h3 class="row">${icon('lock')}${t('What stays private?', '哪些信息保密？')}</h3>
          <p>${t('Zama computes on encrypted quantities. Only your wallet can request your bid result. Wallet addresses, timing and bid counts remain public.', 'Zama 直接处理已加密的份数。只有你的钱包可申请解密个人结果。钱包地址、时间和申购笔数仍然公开。')}</p>
          <button type="button" data-local="guide" class="row">${t('See the full process','查看完整流程')}${icon('arrow')}</button>
        </section>
      </div>
    </div>`;
  }

  function remaining() {
    // The display follows the latest sampled block time. Transactions still
    // use contract time, and a fresh block is needed to show the settle action.
    return Math.max(0, Number(state.sale.deadline) - sampledTime - Math.floor((Date.now() - sampledAt) / 1000));
  }
  function updateClock() {
    clearTimeout(clock);
    const counters=board.querySelectorAll('[data-seconds]');
    for(const node of counters){
      const seconds=Math.max(0,Number(node.dataset.seconds)-Math.floor((Date.now()-state.loaded)/1000));
      node.textContent=seconds?[Math.floor(seconds/3600), Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':'):t('Refresh status','刷新状态');
    }
    if(counters.length)clock=setTimeout(updateClock,1000);
    const el = $('#remaining');
    if (!el || !state.sale) return;
    const left = remaining();
    const parts = [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60];
    el.textContent = left ? parts.map(n => String(n).padStart(2, '0')).join(':') : t('Refresh status', '刷新状态');
    if (left) clock = setTimeout(updateClock, 1000);
    for (const button of board.querySelectorAll('#bid-form button,[data-action="fund"],[data-action="authorize"]')) {
      button.disabled = !left || !!state.busy;
    }
  }

  function noDeposit(){
    return `<p class="note shortfall">${t('No funds moved. This bid used its slot and receives no tokens or refund.','实际入账为零。本次申购已占用名额，无代币或退款。')}</p>`;
  }
  function authorizeSale(sale){
    return `<ol class="payment-steps">
      <li><b>${t('Shield 45 cUSDCMock or more','准备至少 45 cUSDCMock')}</b>
        <p>${t('Mint test USDCMock and shield it in Wallet. Shield and unshield amounts are public.','在钱包领取测试 USDCMock 并转为隐私余额。转入、转出金额公开。')} ${walletLink(sale)}</p></li>
      <li><b>${t('Authorize this sale','授权本次发行')}</b>
        <p>${t('The wrapper grants operator access to your entire cUSDCMock balance for up to 5 minutes, ending before bids close. This verified sale can pull 45 only once, when you bid.','封装合约会授权本次发行操作你的全部 cUSDCMock 余额。最多 5 分钟，在申购截止前失效。经核验的发行代码仅能在你申购时扣取一次 45。')}</p>
        <p class="operator-address">${escape(sale.address)}</p>
        ${action('authorize',t('Authorize for up to 5 min','授权最长 5 分钟'),'lock')}</li>
      <li><b>${t('Place one encrypted bid','提交一次加密申购')}</b>
        <p>${t('You’ll sign a private balance check and confirm a separate bid transaction.','你将签名私密核对余额，并另行确认申购交易。')}</p></li>
    </ol>`;
  }
  function activeOperator(s){
    if(!state.account||!isTestnet()||s.version!==3||!s.operator)return '';
    return `<div class="between operator"><span>${t('cUSDCMock operator active','cUSDCMock 操作授权生效中')}</span>
      ${action('revoke',t('Revoke access','撤销授权'),null,'button')}</div>`;
  }
  function myBid(sale, ended) {
    const gate = walletGate();
    const note = text => `<p class="subtitle">${text}</p>`;
    if (gate) {
      return note(t('Use your bidding wallet to check your status or take the next step.', '连接申购钱包，查看状态或进行下一步。')) + gate;
    }
    if (sale.finalized) {
      if (!sale.hasBid) return note(t('This launch has ended. No bid from this wallet.', '本轮已结束。此钱包没有参与申购。'));
      if (!sale.claimed) return note(t('Claim your encrypted allocation and refund. You can decrypt them afterwards with this wallet.', '领取加密的获配代币和退款。随后可用此钱包解密查看。')) +
        action('claim', t('Claim allocation & refund', '领取代币和退款'),'lock');
      const r = state.results;
      if (!r) return note(t('Claimed. Sign a decryption request to read your own result on this device.', '已领取。签署解密请求，在本机查看个人结果。')) +
        action('decrypt', t('Decrypt my result','解密我的结果'), 'lock');
      return `<dl class="facts result" aria-live="polite">
          ${detail(sale.version===3?t('Effective bid','有效申购'):t('Requested lots','申购份数'),escape(r.requested))}
          ${detail(t('Allocated lots','获配份数'),escape(r.allocated))}
          ${detail(t('Payment','实付金额'),escape(r.paid) + ' '+currency(sale))}
          ${detail(t('Refund','退款'),escape(r.refund) + ' '+currency(sale))}
          ${detail(t('Tokens received','获得的代币'),escape(r.tokens) + ' ' + escape(sale.symbol))}
        </dl>
        ${sale.version===3&&r.paid==='0'&&r.refund==='0'?noDeposit():''}
        ${action('hide', t('Hide my result', '隐藏我的结果'), 'eye', 'button wide')}
        <p class="note">${t('Hide these values before sharing your screen. They disappear after 60 seconds or when you leave this tab.', '录屏或共享屏幕前请隐藏结果。60 秒后或离开此标签页时会自动隐藏。')}</p>`;
    }
    if (ended) return note(t('Bidding has closed. Anyone can finalize the round without a public reveal. The contract checks the 50-lot minimum on encrypted demand.', '申购已截止。任何人均可发起结算，无需公开揭示。合约将根据已加密的总需求检查是否达到 50 份门槛。')) +
      action('finalize', t('Finalize launch','发起结算'));
    if (sale.hasBid) return `
      <div class="success row">${icon('check')}${t('Encrypted bid submitted','加密申购已提交')}</div>
      ${sale.version===3?note(t('Use Check deposit below to verify the amount received. A successful transaction can still transfer zero.','请点击下方的“核对保证金”确认实际入账。交易成功时扣款仍可能为零。')):''}
      ${note(t('Return here after the deadline. Once the launch is finalized, claim and decrypt your result with the same wallet.', '请在截止后返回。结算完成后，使用同一钱包领取并解密结果。'))}
      ${action('share', t('Copy launch link','复制发行链接'), 'link', 'button wide')}`;
    if (Number(sale.count) >= 64) return note(t('All 64 places are taken.', '64 个申购名额已满。'));
    if (sale.version===3&&!sale.operator) return authorizeSale(sale);
    if (sale.version!==3&&!sale.funded) return note(t('Get 45 test cUSD for this launch. Each wallet can use this faucet once. You will need tBNB for network fees.', '领取本轮专用的 45 测试 cUSD。每个钱包仅限领取一次。需使用 tBNB 支付网络费。')) +
      action('fund', t('Get 45 test cUSD', '领取 45 测试 cUSD'));
    return `
      ${note(t('Choose a whole number of lots. You can submit once per wallet.', '请选择整数份数。每个钱包限申购一次。'))}
      <form id="bid-form" autocomplete="off">
        <label>${t('Bid quantity','申购份数')}
          <span class="amount">
            <input id="lots" type="text" inputmode="numeric" maxlength="3" pattern="[1-9][0-9]?|100" required placeholder="1–100" spellcheck="false" autocomplete="off">
            <span>${t('lots','份')}</span>
          </span>
        </label>
        <dl class="facts">
          ${detail(t('Fixed deposit','固定保证金'), '45 '+currency(sale))}
          ${detail(t('Maximum cost','最高支出'), '<span id="cost">—</span>')}
        </dl>
        ${sale.version===3?`<p class="note">${t('Sign to check your encrypted balance privately, then confirm the bid. Keep 45 cUSDCMock available until confirmation. A zero deposit uses your only bid.','签名私密核对加密余额，然后确认申购。在交易确认前请保留 45 cUSDCMock。入账为零也会占用唯一申购名额。')} ${walletLink(sale)}</p>`:''}
        <button type="submit" class="button primary wide"${blocked()}>${icon('lock')}${sale.version===3?t('Check balance, encrypt & bid','核对余额并加密申购'):t('Encrypt & submit bid','加密并提交申购')}</button>
      </form>`;
  }

  function launch(sale) {
    const ended = sale.finalized || Number(sale.now) >= Number(sale.deadline);
    const phase = sale.finalized ? t('Finalized','已结算') : ended ? t('Bidding closed','申购已截止') : Number(sale.count) >= 64 ? t('Full','已满') : t('Bidding open','申购中');
    return `
      <div class="between toolbar">
        ${action('new', t('Back','返回'), 'back', 'row')}
        <div class="row">
          ${action('share', t('Copy link','复制链接'), 'link', 'button')}
          ${action('refresh', t('Refresh','刷新'), 'refresh', 'button')}
        </div>
      </div>
      <div class="columns launch">
        <section class="panel sale">
          <div class="between title">
            <h2 class="row">${logo(sale)}<bdi>${escape(sale.name)}</bdi> <small>$${escape(sale.symbol)}</small></h2>
            <span class="phase">${phase}</span>
          </div>
          <p class="subtitle">V${escape(sale.version)} · ${rules(sale.version)}</p>
          <div class="metrics">
            <div><p>${t('Bids','申购笔数')}</p><strong>${escape(sale.count)} <small>/ 64</small></strong></div>
            <div><p>${ended ? t('Status','状态') : t('Time left','剩余时间')}</p>
              <strong${ended ? '' : ' id="remaining"'}>${ended ? phase : '—'}</strong>
            </div>
          </div>
          <dl class="facts">
            ${detail(t('Bidding closes','申购截止'),escape(displayTime(sale.deadline)))}
            ${detail(t('Price per lot','每份价格'),'0.45 '+currency(sale))}
            ${detail(t('Tokens per lot','每份代币数量'),'100,000')}
            ${detail(t('Minimum total demand','最低总需求'),t('50 lots','50 份'))}
            ${detail(t('Fixed deposit','固定保证金'),'45 '+currency(sale))}
          </dl>
          <dl class="facts addresses">
            ${detail(t('Sale token','发行代币'),explorer(sale.address))}
            ${detail(t('Payment token','支付代币'),explorer(sale.cash))}
            ${detail(t('Creator','创建者'),explorer(sale.creator))}
          </dl>
          ${press('verify',sale.address,t('Verify on-chain history','验证链上历史')+icon('arrow'),'button wide')}
          ${logoEditor(sale)}${pendingClaims(sale)}
        </section>
        <div class="stack">
          <section class="panel">
            <div class="compact-id"><span><bdi>${escape(sale.name)}</bdi> · $${escape(sale.symbol)}</span>${explorer(sale.address)}</div>
            <h2 class="row">${icon('lock')}${t('My bid','我的申购')}</h2>
            ${myBid(sale,ended)}${activeOperator(sale)}
            ${sale.claimed?`<p class="note">${walletLink(sale,t('View holdings and transfers','查看持仓与转账'))}</p>`:''}
            ${privacyTools(sale,sale.claimed)}
          </section>
          <aside class="panel disclosure-panel">
            <h3>${t('No public reveal','无需公开揭示')}</h3>
            <p>${t('Zama keeps bid sizes encrypted. Wallet addresses, timing and bid counts are public. Demand below 50 lots triggers a full refund at claim.', 'Zama 始终对申购数量保密。钱包地址、时间和申购笔数公开。若总需求不足 50 份，领取时将全额退款。')}</p>
            <p>${t('The creator can decrypt total proceeds. A single successful bid can be inferred from that total.', '创建者可解密总收入。若仅有一笔成功申购，可由此推算出申购金额。')}</p>
            <p>${t('Test assets only. No monetary value or DEX listing.', '仅限测试资产。没有实际价值，不会上架交易所。')} ${gasLink()}</p>
            <button type="button" class="row" data-local="guide">${t('How it works','运作方式')}${icon('arrow')}</button>
          </aside>
        </div>
      </div>`;
  }

  function validateField(input, trimmed) {
    const invalid = input.id === 'token-name' && (!trimmed || new TextEncoder().encode(trimmed).length > 32);
    input.setCustomValidity(invalid ? t('Enter a name of 1–32 UTF-8 bytes.', '请输入 1 至 32 个 UTF-8 字节的名称。') : '');
    return input.reportValidity();
  }

  function updateCost() {
    const field = $('#lots');
    if (!field) return;
    const lots = Number(field.value);
    $('#cost').textContent = field.validity.valid && lots > 0 ? (lots * 45 / 100).toFixed(2) + ' ' + currency(state.sale) : '—';
  }

  board.addEventListener('compositionend',({target})=>{if(target.id==='search')onAction('search',target.value);});
  board.addEventListener('change',({target})=>{
    if(target.id==='filter')onAction('filter',target.value);
    if(target.id==='logo-file')previewLogo(target.files[0]);
  });
  board.addEventListener('input', ({target,isComposing}) => {
    if(target.id==='search'&&!isComposing)return onAction('search',target.value);
    target.setCustomValidity?.('');
    if (target.id === 'symbol') target.value = target.value.toUpperCase();
    if (target.id === 'lots') updateCost();
  });
  board.addEventListener('submit', event => {
    event.preventDefault();
    if (state.busy) return;
    const id = event.target.id;
    if (id === 'open-form') return onAction(state.tab==='verify'?'verify':'open', $('#sale-address').value.trim());
    if (!state.account || !isTestnet()) return;
    if (id === 'create-form') {
      const field = $('#token-name'), name = field.value.trim();
      if (!validateField(field, name)) return;
      return onAction('create', { name, symbol: $('#symbol').value, minutes: Number($('#minutes').value), version:3 });
    }
    if (id === 'bid-form') {
      const input = $('#lots'), lots = Number(input.value);
      if (!input.validity.valid || !Number.isInteger(lots) || lots < 1 || lots > 100) return;
      if (!remaining()) return onAction('refresh');
      input.value = '';
      updateCost();
      return onAction('bid', lots);
    }
  });

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const {action, local, recent, wallet} = button.dataset;
    if (local === 'close') return modal.close();
    if (local === 'guide') return showDialog('guide');
    if (button.id === 'language') return onAction('language', t('zh','en'));
    if (state.busy && action !== 'hide') return;
    if (action==='case'){
      onAction('tab','create');
      const code=button.dataset.value;
      $('#symbol').value=code;
      $('#token-name').value=({FAIR:'Proportional',MEET:'Threshold',BACK:'Below minimum'})[code]+' V3';
      return;
    }
    if (local === 'create') {
      onAction('tab','create');
      $('#token-name')?.focus({preventScroll:true});
      return $('#launches').scrollIntoView?.({block:'start'});
    }
    if (wallet != null) {
      const item = state.wallets?.[Number(wallet)];
      modal.close();
      if (item) onAction('connect', item.id);
      return;
    }
    if (recent != null) return onAction('open', state.recent[Number(recent)].address);
    if (action === 'connect') {
      if (state.account || state.wallets?.length !== 1) return showDialog('wallet');
      return onAction('connect', state.wallets[0].id);
    }
    if (action) {
      if (['fund','authorize'].includes(action) && !remaining()) return onAction('refresh');
      if (modal.open) modal.close();
      onAction(action,button.dataset.value);
    }
  });

  function erasePrivateView() {
    if ($('#lots')) { $('#lots').value = ''; updateCost(); }
    if (state.results||state.unlocked) onAction('hide');
  }
  window.addEventListener('pagehide', erasePrivateView);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (state.results||state.unlocked)) onAction('hide');
  });

  function render(next) {
    const prev = state;
    state = { ...next, sale:next.sale && {...next.sale} };
    if (prev.lang !== state.lang || !previousLayout) {
      document.documentElement.lang = t('en','zh-CN');
      document.title = pageTitle();
      const summary = document.querySelector('meta[name=description]');
      if (summary) summary.content = t('Encrypted token bids, allocations and refunds with Zama on BSC Testnet.', '在 BSC 测试网上通过 Zama 加密处理代币申购、获配和退款。');
      for (const [node,en] of translations) node.textContent = t(en,node.dataset.zh);
      const toggle = $('#language');
      toggle.lang = t('zh-CN','en');
      toggle.textContent = t('中文','EN');
      toggle.setAttribute('aria-label', t('切换至简体中文','Switch to English'));
    }
    const {sale, account, notice, busy, tx} = state;
    $('#wallet-label').textContent = account ? short(account) : t('Wallet','钱包');
    $('#wallet').disabled = !!busy;
    $('#create').disabled = !!busy;
    document.body.classList.toggle('view-sale', !!sale||state.tab!=='explore');
    if(prev.tab!==state.tab||prev.lang!==state.lang||prev.busy!==state.busy)$('#sections').innerHTML=tabs();
    const msg = notice?.[t('en', 'zh')] || (busy ? t('Working…','处理中…') : '');
    const markup = (msg ? `<span>${escape(msg)}</span>` : '') + (tx ? `<span class="row">${t('Transaction','交易')}${explorer(tx,'tx')}</span>` : '');
    if (markup !== status.innerHTML) {
      status.innerHTML = markup;
      const rect = status.getBoundingClientRect();
      if (msg && (rect.top < 0 || rect.top > window.innerHeight - 80)) {
        status.scrollIntoView?.({ block:'start' });
      }
    }
    status.className = busy ? 'busy' : (notice?.kind === 'error' ? 'error' : 'info');
    if (sale && (sampledTime !== Number(sale.now) || prev.sale?.address !== sale.address)) {
      sampledAt = Date.now();
      sampledTime = Number(sale.now);
    }
    // Preserve form edits across asynchronous updates. The quantity never
    // leaves this document before submission, and is cleared on account change.
    const layout = JSON.stringify([state.tab,state.page,state.search,state.filter,state.inspect,state.inspecting,state.indexError,state.lang, account, isTestnet(), !!busy, !!state.results, state.recent,
      sale && [sale.address, sale.name, sale.symbol, sale.cash, sale.creator, sale.deadline, Number(sale.now) >= Number(sale.deadline),
               sale.count, sale.version, sale.claims, sale.logo, sale.funded, sale.operator, sale.hasBid, sale.finalized, sale.claimed]]);
    if (layout !== previousLayout || prev.results !== state.results || prev.unlocked!==state.unlocked || prev.verified!==state.verified || (prev.market!==state.market&&state.tab!=='create'&&(!sale||sale.finalized))) {
      const drafts = new Map(Array.from(board.querySelectorAll('input,select'), el => [el.id, el.value]));
      const focus = document.activeElement?.id;
      if (prev.sale?.address !== sale?.address || prev.account !== account || prev.chainId !== state.chainId) drafts.delete('lots');
      const position=$('#search')?.selectionStart;
      if(prev.tab!==state.tab)drafts.clear();
      board.innerHTML = sale ? launch(sale) : state.tab==='create'?home():state.tab==='verify'?verification():state.tab==='scenarios'?testCases():market();
      for (const [id,value] of drafts) {
        const element = document.getElementById(id);
        if (element&&element.type!=='file') element.value = value;
      }
      if (focus && drafts.has(focus)) document.getElementById(focus)?.focus({preventScroll:true});
      if(focus==='search'&&position!=null)$('#search')?.setSelectionRange(position,position);
      updateCost();
      previousLayout = layout;
    }
    if (modal.open && (dialogType === 'wallet' || prev.lang !== state.lang)) showDialog(dialogType);
    updateClock();
  }
  return render;
}
