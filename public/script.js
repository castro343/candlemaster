import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { SUPABASE_URL, SUPABASE_KEY, API_BASE } from './config.js';
const supabase=createClient(SUPABASE_URL,SUPABASE_KEY),$=id=>document.getElementById(id);
let session=null,side='buy',candles=[],price=null,walletUsd=100000,light=false,accountMode='demo',quoteSocket=null,quoteRetry=null,quoteGeneration=0,lastQuoteAt=0;
let marketSymbol='EUR/USD',marketInterval='1m',displayCurrency=localStorage.getItem('candlemaster_currency')==='KES'?'KES':'USD',kesPerUsd=null;
const money=n=>{const value=Number(n||0)*(displayCurrency==='KES'?(kesPerUsd||1):1);return (displayCurrency==='KES'?'KSh ':'
const tvSymbols={'EUR/USD':'OANDA:EURUSD','GBP/USD':'OANDA:GBPUSD','USD/JPY':'OANDA:USDJPY','AUD/USD':'OANDA:AUDUSD','USD/CHF':'OANDA:USDCHF','USD/CAD':'OANDA:USDCAD'};
const tvIntervals={'1m':'1','5m':'5','15m':'15','30m':'30','1h':'60','4h':'240','1d':'D'};
function syncTradeButton(){
  const button=$('trade-submit');if(!button)return;
  if(accountMode==='live'){button.disabled=true;button.textContent='LIVE TRADING UNAVAILABLE';return}
  if(!session){button.disabled=false;button.textContent='LOGIN TO TRADE';return}
  const fresh=Number.isFinite(price)&&price>0&&Date.now()-lastQuoteAt<=120000;
  button.disabled=!fresh;
  button.textContent=fresh?'OPEN DEMO POSITION':'WAITING FOR LIVE PRICE';
}
function setFeedState(status,detail=''){
  $('feed-state').textContent=status;
  $('chart-connection').textContent=detail||status;
  $('market-status').innerHTML='<i></i> TWELVE DATA EXECUTION FEED';
  $('market-status').classList.remove('live-unavailable');
  syncTradeButton();
}
function connectQuoteStream(){
  const generation=++quoteGeneration;
  if(quoteRetry){clearTimeout(quoteRetry);quoteRetry=null}
  if(quoteSocket){const old=quoteSocket;quoteSocket=null;old.close()}
  const wsUrl=API_BASE.replace(/^http/,'ws')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);
  try{
    const socket=new WebSocket(wsUrl);quoteSocket=socket;
    socket.onopen=()=>{if(generation===quoteGeneration)setFeedState('CONNECTING','Connected to CANDLEMASTER quote gateway…')};
    socket.onmessage=event=>{
      if(generation!==quoteGeneration)return;
      let message;try{message=JSON.parse(event.data)}catch{return}
      if(message.type==='status'){
        const connected=message.connected===true;
        setFeedState(connected?'LIVE':'WAITING',connected?'Twelve Data live mid-price · Demo orders use this feed':'Waiting for a fresh Twelve Data quote');
      }
      if(message.type==='quote'&&message.quote?.symbol===marketSymbol){
        const q=message.quote;price=Number(q.price);lastQuoteAt=Date.now();
        $('market-price').textContent=price.toFixed(5);
        $('price-source').textContent='Twelve Data live quote · mid-price';
        $('updated').textContent='Quote received '+new Date(q.timestamp*1000).toLocaleTimeString();
        $('chart-disclaimer').textContent='TradingView candles are for chart display. Demo entries and exits use the Twelve Data mid-price feed.';
        setFeedState('LIVE','Twelve Data live mid-price · Practice positions track this quote');
      }
    };
    socket.onerror=()=>{if(generation===quoteGeneration)setFeedState('RECONNECTING','Quote feed reconnecting…')};
    socket.onclose=()=>{if(generation===quoteGeneration){quoteSocket=null;setFeedState('RECONNECTING','Quote feed disconnected · retrying');quoteRetry=setTimeout(connectQuoteStream,4000)}};
  }catch{setFeedState('UNAVAILABLE','Could not open live quote stream')}
}
function loadTradingViewChart(){
  price=null;lastQuoteAt=0;syncTradeButton();
  const container=$('tv-chart-container');
  if(!container)return;
  const symbol=tvSymbols[marketSymbol]||'OANDA:EURUSD';
  const interval=tvIntervals[marketInterval]||'1';
  container.replaceChildren();
  const wrapper=document.createElement('div');
  wrapper.className='tradingview-widget-container';
  wrapper.style.cssText='display:block;width:100%;height:100%;min-height:320px;position:relative;';
  const widget=document.createElement('div');
  widget.className='tradingview-widget-container__widget';
  widget.style.cssText='display:block;width:100%;height:100%;min-height:320px;';
  wrapper.appendChild(widget);
  container.appendChild(wrapper);
  const script=document.createElement('script');
  script.type='text/javascript';
  script.src='https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.async=true;
  script.textContent=JSON.stringify({
    autosize:true,
    symbol,
    interval,
    timezone:'Africa/Nairobi',
    theme:'dark',
    style:'1',
    locale:'en',
    hide_side_toolbar:true,
    allow_symbol_change:false,
    withdateranges:true,
    save_image:false,
    calendar:false,
    support_host:'https://www.tradingview.com'
  });
  script.onerror=()=>{
    widget.innerHTML='<div class="tv-chart-loading">TradingView could not load. Check the connection and tap a market or timeframe to retry.</div>';
  };
  wrapper.appendChild(script);
  window.setTimeout(()=>{
    if(!wrapper.querySelector('iframe')&&!widget.querySelector('.tv-chart-loading')){
      widget.innerHTML='<div class="tv-chart-loading">Chart provider is taking too long to respond. Check your connection and retry.</div>';
    }
  },12000);
  $('market-symbol').textContent=marketSymbol;
  $('market-price').textContent='—';
  $('price-source').textContent='TradingView market chart · Quote feed is separate';
  $('updated').textContent='TradingView candles · Market-data availability and delays depend on the instrument';
  $('chart-disclaimer').textContent='TradingView market data · May be delayed; not connected to demo order execution.';
  setFeedState('CONNECTING','TradingView candles · Twelve Data powers demo entry and exit prices');connectQuoteStream();
}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;loadTradingViewChart()};
$('timeframe-select').onchange=()=>{marketInterval=$('timeframe-select').value;loadTradingViewChart()};
$('chart-fullscreen').onclick=async()=>{const el=$('tv-chart-container').parentElement;if(!document.fullscreenElement){await el.requestFullscreen?.()}else{await document.exitFullscreen?.()}};
async function api(path,options={}){let current=(await supabase.auth.getSession()).data.session||session;if(!current)throw new Error('Please sign in first.');session=current;const send=token=>fetch(API_BASE+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...options.headers}});let r=await send(current.access_token);if(r.status===401){const refreshed=await supabase.auth.refreshSession();if(refreshed.error||!refreshed.data.session){session=null;showSession(null);throw new Error('Your sign-in session expired. Please sign in again.')}current=refreshed.data.session;session=current;r=await send(current.access_token)}let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||'Trading service is unavailable.');return d}
async function refreshPositions(){
  const panel=$('positions-preview');
  if(!panel)return;
  if(!session){panel.innerHTML='';return}
  try{
    const d=await api('/api/trades');
    const open=(d.trades||[]).filter(t=>t.status==='open');
    if(!open.length){panel.innerHTML='<div class="positions-empty">No open demo positions.</div>';return}
    panel.innerHTML='<div class="positions-heading">OPEN POSITIONS <span>'+open.length+'</span></div>'+open.map(t=>{
      const pnl=Number(t.floating_pnl_usd||0);
      const sign=pnl>0?'+':'';
      return '<article class="position-card"><div class="position-top"><b>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+'</b><strong class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+sign+money(pnl)+'</strong></div><div class="position-meta"><span>Stake '+money(t.stake_usd)+'</span><span>Entry '+Number(t.entry_price).toFixed(5)+'</span><span>Now '+Number(t.current_price).toFixed(5)+'</span></div><button class="close-position" data-close-id="'+safe(t.id)+'" data-symbol="'+safe(t.symbol)+'">CLOSE POSITION</button></article>';
    }).join('');
  }catch(e){panel.innerHTML='<div class="positions-empty">'+safe(e.message)+'</div>'}
}
async function closePosition(id,symbol,button){
  if(button){button.disabled=true;button.textContent='CLOSING…'}
  try{
    const d=await api('/api/trades/'+encodeURIComponent(id)+'/close',{method:'POST',body:JSON.stringify({symbol})});
    const me=await api('/api/me');walletUsd=Number(me.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);
    const pnl=Number(d.trade.virtual_pnl_usd||0);
    $('trade-message').textContent='Position closed · '+(pnl>=0?'Virtual gain ':'Virtual loss ')+money(Math.abs(pnl));
    await refreshPositions();
    if($('history-list')) await refreshHistory();
  }catch(e){$('trade-message').textContent=e.message;if(button){button.disabled=false;button.textContent='CLOSE POSITION'}}
}
async function refreshHistory(){
  const target=$('history-list');
  if(!target||!session)return;
  const d=await api('/api/trades');
  target.innerHTML=(d.trades||[]).length?(d.trades||[]).map(t=>{
    const pnl=t.status==='open'?Number(t.floating_pnl_usd||0):Number(t.virtual_pnl_usd||0);
    return '<div class="history-row"><span>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+' · '+money(t.stake_usd)+'<small>'+safe(t.status.toUpperCase())+'</small></span><b class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+(pnl>0?'+':'')+money(pnl)+(t.status==='open'?'<button class="close-position" data-close-id="'+safe(t.id)+'" data-symbol="'+safe(t.symbol)+'">CLOSE</button>':'')+'</b></div>';
  }).join(''):'No demo positions yet.';
  target.querySelectorAll('[data-close-id]').forEach(button=>button.onclick=()=>closePosition(button.dataset.closeId,button.dataset.symbol,button));
}

function authOpen(mode='login'){$('auth').classList.remove('hidden');$('auth-title').textContent=mode==='register'?'Create your account':'Welcome back';$('display-name').classList.toggle('hidden',mode!=='register');$('signin').textContent=mode==='register'?'Sign in instead':'Sign in';$('email').focus()}
function authClose(){$('auth').classList.add('hidden')}
async function showSession(s){session=s;$('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout').classList.toggle('hidden',!s);if(s){$('drawer-name').textContent=s.user.user_metadata?.display_name||s.user.email.split('@')[0];$('drawer-email').textContent=s.user.email;try{const d=await api('/api/me');walletUsd=Number(d.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);await refreshPositions()}catch(e){$('trade-message').textContent=e.message}syncTradeButton();authClose()}else{$('drawer-name').textContent='Guest account';$('drawer-email').textContent='Sign in to access your account';walletUsd=1000;$('wallet').textContent=money(walletUsd);if($('positions-preview'))$('positions-preview').innerHTML='';syncTradeButton()}}
$('open-login').onclick=()=>authOpen('login');$('open-register').onclick=()=>authOpen('register');$('close-auth').onclick=authClose;$('auth').onclick=e=>{if(e.target===$('auth'))authClose()};
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-message').textContent='Signing in…';const{data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error){$('auth-message').textContent=error.message;return}await showSession(data.session)};
$('signup').onclick=async()=>{const email=$('email').value.trim(),password=$('password').value;if(!email||password.length<6){$('auth-message').textContent='Enter a valid email and password of at least 6 characters.';return}$('auth-message').textContent='Creating account…';const{data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:$('display-name').value.trim()}}});$('auth-message').textContent=error?error.message:data.session?'Account created. Welcome!':'Account created. Sign in to continue.';if(data.session)await showSession(data.session)};
$('toggle-password').onclick=()=>{const p=$('password'),show=p.type==='password';p.type=show?'text':'password';$('toggle-password').textContent=show?'Hide':'Show'};
function setAccountMode(mode){accountMode=mode;const live=mode==='live';$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE · UNAVAILABLE':'DEMO ACCOUNT';$('account-description').textContent=live?'Live trading is not connected yet. No real-money orders can be placed.':'Practice with a virtual balance.';$('market-status').innerHTML='<i></i> '+(live?'LIVE BROKER NOT CONNECTED':'DEMO ACCOUNT · VIRTUAL RESULTS');$('market-status').classList.toggle('live-unavailable',live);syncTradeButton();$('trade-message').textContent=live?'Live broker connection, real-time pricing and order execution are not enabled.':'';}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('direction').textContent=v.toUpperCase()}
$('buy').onclick=()=>setSide('buy');$('sell').onclick=()=>setSide('sell');
function amountUsdFromField(){const shown=Number($('amount').value)||0;return displayCurrency==='KES'?(kesPerUsd?shown/kesPerUsd:0):shown}
function setAmountUsd(usd){usd=Math.max(1,Math.min(100000,Number(usd)||1));const shown=displayCurrency==='KES'?usd*(kesPerUsd||1):usd;$('amount').value=String(Math.round(shown*100)/100);$('stake').textContent=money(usd)}
$('amount').oninput=()=>$('stake').textContent=money(amountUsdFromField());
$('currency-select').value=displayCurrency;
$('currency-select').onchange=()=>{const next=$('currency-select').value;if(next==='KES'&&!kesPerUsd){$('currency-select').value='USD';$('trade-message').textContent='KES exchange rate is not loaded yet. Please try again.';return}const usd=amountUsdFromField();displayCurrency=next;localStorage.setItem('candlemaster_currency',next);setAmountUsd(usd);refreshCurrencyLabels();if(session){$('wallet').textContent=money(walletUsd);refreshPositions();if($('history-list'))refreshHistory()}};
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountUsd(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountUsd(amountUsdFromField()-100);
$('amount-plus').onclick=()=>setAmountUsd(amountUsdFromField()+100);
$('amount-min').onclick=()=>setAmountUsd(1);
$('amount-max').onclick=()=>setAmountUsd(100000);
$('trade-submit').onclick=async()=>{if(accountMode==='live'){$('trade-message').textContent='Live trading is not connected yet. Switch to Demo to continue.';return}if(!session){authOpen();return}const amount=amountUsdFromField();if(!Number.isFinite(amount)||amount<1||amount>100000){$('trade-message').textContent='Choose an amount equivalent to USD 1–100,000.';return}$('trade-submit').disabled=true;$('trade-submit').textContent='OPENING POSITION…';try{const d=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});$('trade-message').textContent='Demo position opened at '+Number(d.referencePrice).toFixed(5)+' · '+d.priceSource+' mid-price. It remains open until you close it.';const me=await api('/api/me');walletUsd=Number(me.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);await refreshPositions()}catch(e){$('trade-message').textContent=e.message}finally{syncTradeButton()}};
function showDrawer(open){$('drawer').classList.toggle('open',open);$('drawer-backdrop').classList.toggle('hidden',!open)}$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);
const pages={
profile:['Profile','Your member account details.'],deposit:['Deposit','Deposit services are not connected yet.'],withdraw:['Withdraw','Withdrawals are not enabled. Demo funds cannot be withdrawn.'],history:['History','Your demo trading activity.'],referrals:['Referrals','Referral tracking and commissions are not active yet.'],support:['Support','Support ticket submission is not connected yet.'],bonus:['Bonus','No promotions or bonus credits are active yet.'],'how-to-trade':['How to trade','Learn the basics before placing a demo trade.']};
function pageContent(id){if(id==='profile')return session?'<div class="info-grid"><div class="info-card"><small>DISPLAY NAME</small><strong>'+safe(session.user.user_metadata?.display_name||'Member')+'</strong></div><div class="info-card"><small>EMAIL</small><strong>'+safe(session.user.email)+'</strong></div><div class="info-card"><small>ACCOUNT TYPE</small><strong>Demo member</strong></div><div class="info-card"><small>VIRTUAL BALANCE</small><strong>'+money(walletUsd)+'</strong></div></div>':'<div class="status-note">Sign in to view your profile details.</div>';
if(id==='deposit')return '<div class="status-note"><b>Deposits are not available yet.</b><br>Payment provider integration and verification are not connected. No payment will be requested or marked as received here. Planned minimum deposit: KES 300.</div>';
if(id==='withdraw')return '<div class="status-note"><b>Withdrawals are not available.</b><br>Your demo wallet is virtual and has no cash value. Real-money payout services have not been enabled.</div>';
if(id==='history')return '<div id="history-list" class="page-copy">Loading your demo trade history…</div>';
if(id==='referrals')return '<div class="status-note">Referral links, tracking and commission payments are not active. No referral earnings are being accrued.</div>';
if(id==='support')return '<div class="page-form"><label>Topic<select><option>Account access</option><option>Demo trading</option><option>Other</option></select></label><label>Message<textarea rows="4" placeholder="Describe your issue"></textarea></label><div class="status-note">Support ticket delivery is not connected yet. This form does not send a message.</div></div>';
if(id==='bonus')return '<div class="status-note">There are no active promo codes or bonus credits. Any future promotion will show its eligibility rules before activation.</div>';
return '<div class="page-copy"><h3>1. Choose your amount</h3><p>Set a demo stake between $1 and $100,000. Only virtual practice funds are used.</p><h3>2. Choose BUY or SELL</h3><p>BUY is a practice position based on an upward move. SELL is based on a downward move.</p><h3>3. Review the result</h3><p>Demo outcomes can be gains or losses. They are fictional and cannot be withdrawn.</p><h3>4. Protect your balance</h3><p>Never risk an amount you cannot afford to lose in real markets. This platform is for practice only and is not connected to a broker.</p></div>'}
function safe(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function openPage(id){showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');$('subpage-title').textContent=pages[id][0];$('subpage-description').textContent=pages[id][1];$('subpage-content').innerHTML=pageContent(id);document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.toggle('selected',b.dataset.page===id));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id));if(id==='history'){if(!session){$('history-list').textContent='Sign in to view your history.';return}try{await refreshHistory()}catch(e){$('history-list').textContent=e.message}}}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));$('back-home').onclick=()=>{$('subpage').classList.remove('active');$('home-page').classList.add('active');document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.remove('selected'));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.hasAttribute('data-home')))};document.querySelectorAll('[data-home]').forEach(b=>b.addEventListener('click',e=>{e.preventDefault();$('back-home').click()}));
$('logout').onclick=async()=>{await supabase.auth.signOut();session=null;await showSession(null);$('trade-message').textContent='You have been signed out.'};
$('theme-toggle').onclick=()=>{light=!light;document.body.classList.toggle('light',light);$('theme-toggle').classList.toggle('on',!light);$('theme-toggle').setAttribute('aria-pressed',String(!light))};
setAccountMode('demo');loadTradingViewChart();loadExchangeRate();refreshCurrencyLabels();setSide('buy');
$('positions-preview')?.addEventListener('click',e=>{const b=e.target.closest('[data-close-id]');if(b)closePosition(b.dataset.closeId,b.dataset.symbol,b)});
window.setInterval(()=>{syncTradeButton();if(session&&$('home-page').classList.contains('active'))refreshPositions()},5000);
const {data:{subscription:authSubscription}}=supabase.auth.onAuthStateChange((event,s)=>{if(event==='SIGNED_OUT'){session=null;queueMicrotask(()=>showSession(null));return}if(s)queueMicrotask(()=>showSession(s))});
await supabase.auth.getSession().then(({data})=>{if(data.session)showSession(data.session);else showSession(null)});
)+value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})};
const currencySymbol=()=>displayCurrency==='KES'?'KSh':'
const tvSymbols={'EUR/USD':'OANDA:EURUSD','GBP/USD':'OANDA:GBPUSD','USD/JPY':'OANDA:USDJPY','AUD/USD':'OANDA:AUDUSD','USD/CHF':'OANDA:USDCHF','USD/CAD':'OANDA:USDCAD'};
const tvIntervals={'1m':'1','5m':'5','15m':'15','30m':'30','1h':'60','4h':'240','1d':'D'};
function syncTradeButton(){
  const button=$('trade-submit');if(!button)return;
  if(accountMode==='live'){button.disabled=true;button.textContent='LIVE TRADING UNAVAILABLE';return}
  if(!session){button.disabled=false;button.textContent='LOGIN TO TRADE';return}
  const fresh=Number.isFinite(price)&&price>0&&Date.now()-lastQuoteAt<=120000;
  button.disabled=!fresh;
  button.textContent=fresh?'OPEN DEMO POSITION':'WAITING FOR LIVE PRICE';
}
function setFeedState(status,detail=''){
  $('feed-state').textContent=status;
  $('chart-connection').textContent=detail||status;
  $('market-status').innerHTML='<i></i> TWELVE DATA EXECUTION FEED';
  $('market-status').classList.remove('live-unavailable');
  syncTradeButton();
}
function connectQuoteStream(){
  const generation=++quoteGeneration;
  if(quoteRetry){clearTimeout(quoteRetry);quoteRetry=null}
  if(quoteSocket){const old=quoteSocket;quoteSocket=null;old.close()}
  const wsUrl=API_BASE.replace(/^http/,'ws')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);
  try{
    const socket=new WebSocket(wsUrl);quoteSocket=socket;
    socket.onopen=()=>{if(generation===quoteGeneration)setFeedState('CONNECTING','Connected to CANDLEMASTER quote gateway…')};
    socket.onmessage=event=>{
      if(generation!==quoteGeneration)return;
      let message;try{message=JSON.parse(event.data)}catch{return}
      if(message.type==='status'){
        const connected=message.connected===true;
        setFeedState(connected?'LIVE':'WAITING',connected?'Twelve Data live mid-price · Demo orders use this feed':'Waiting for a fresh Twelve Data quote');
      }
      if(message.type==='quote'&&message.quote?.symbol===marketSymbol){
        const q=message.quote;price=Number(q.price);lastQuoteAt=Date.now();
        $('market-price').textContent=price.toFixed(5);
        $('price-source').textContent='Twelve Data live quote · mid-price';
        $('updated').textContent='Quote received '+new Date(q.timestamp*1000).toLocaleTimeString();
        $('chart-disclaimer').textContent='TradingView candles are for chart display. Demo entries and exits use the Twelve Data mid-price feed.';
        setFeedState('LIVE','Twelve Data live mid-price · Practice positions track this quote');
      }
    };
    socket.onerror=()=>{if(generation===quoteGeneration)setFeedState('RECONNECTING','Quote feed reconnecting…')};
    socket.onclose=()=>{if(generation===quoteGeneration){quoteSocket=null;setFeedState('RECONNECTING','Quote feed disconnected · retrying');quoteRetry=setTimeout(connectQuoteStream,4000)}};
  }catch{setFeedState('UNAVAILABLE','Could not open live quote stream')}
}
function loadTradingViewChart(){
  price=null;lastQuoteAt=0;syncTradeButton();
  const container=$('tv-chart-container');
  if(!container)return;
  const symbol=tvSymbols[marketSymbol]||'OANDA:EURUSD';
  const interval=tvIntervals[marketInterval]||'1';
  container.replaceChildren();
  const wrapper=document.createElement('div');
  wrapper.className='tradingview-widget-container';
  wrapper.style.cssText='display:block;width:100%;height:100%;min-height:320px;position:relative;';
  const widget=document.createElement('div');
  widget.className='tradingview-widget-container__widget';
  widget.style.cssText='display:block;width:100%;height:100%;min-height:320px;';
  wrapper.appendChild(widget);
  container.appendChild(wrapper);
  const script=document.createElement('script');
  script.type='text/javascript';
  script.src='https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.async=true;
  script.textContent=JSON.stringify({
    autosize:true,
    symbol,
    interval,
    timezone:'Africa/Nairobi',
    theme:'dark',
    style:'1',
    locale:'en',
    hide_side_toolbar:true,
    allow_symbol_change:false,
    withdateranges:true,
    save_image:false,
    calendar:false,
    support_host:'https://www.tradingview.com'
  });
  script.onerror=()=>{
    widget.innerHTML='<div class="tv-chart-loading">TradingView could not load. Check the connection and tap a market or timeframe to retry.</div>';
  };
  wrapper.appendChild(script);
  window.setTimeout(()=>{
    if(!wrapper.querySelector('iframe')&&!widget.querySelector('.tv-chart-loading')){
      widget.innerHTML='<div class="tv-chart-loading">Chart provider is taking too long to respond. Check your connection and retry.</div>';
    }
  },12000);
  $('market-symbol').textContent=marketSymbol;
  $('market-price').textContent='—';
  $('price-source').textContent='TradingView market chart · Quote feed is separate';
  $('updated').textContent='TradingView candles · Market-data availability and delays depend on the instrument';
  $('chart-disclaimer').textContent='TradingView market data · May be delayed; not connected to demo order execution.';
  setFeedState('CONNECTING','TradingView candles · Twelve Data powers demo entry and exit prices');connectQuoteStream();
}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;loadTradingViewChart()};
$('timeframe-select').onchange=()=>{marketInterval=$('timeframe-select').value;loadTradingViewChart()};
$('chart-fullscreen').onclick=async()=>{const el=$('tv-chart-container').parentElement;if(!document.fullscreenElement){await el.requestFullscreen?.()}else{await document.exitFullscreen?.()}};
async function api(path,options={}){if(!session)throw new Error('Please sign in first.');const r=await fetch(API_BASE+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token,...options.headers}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||'Trading service is unavailable.');return d}
async function refreshPositions(){
  const panel=$('positions-preview');
  if(!panel)return;
  if(!session){panel.innerHTML='';return}
  try{
    const d=await api('/api/trades');
    const open=(d.trades||[]).filter(t=>t.status==='open');
    if(!open.length){panel.innerHTML='<div class="positions-empty">No open demo positions.</div>';return}
    panel.innerHTML='<div class="positions-heading">OPEN POSITIONS <span>'+open.length+'</span></div>'+open.map(t=>{
      const pnl=Number(t.floating_pnl_usd||0);
      const sign=pnl>0?'+':'';
      return '<article class="position-card"><div class="position-top"><b>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+'</b><strong class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+sign+money(pnl)+'</strong></div><div class="position-meta"><span>Stake '+money(t.stake_usd)+'</span><span>Entry '+Number(t.entry_price).toFixed(5)+'</span><span>Now '+Number(t.current_price).toFixed(5)+'</span></div><button class="close-position" data-close-id="'+safe(t.id)+'" data-symbol="'+safe(t.symbol)+'">CLOSE POSITION</button></article>';
    }).join('');
  }catch(e){panel.innerHTML='<div class="positions-empty">'+safe(e.message)+'</div>'}
}
async function closePosition(id,symbol,button){
  if(button){button.disabled=true;button.textContent='CLOSING…'}
  try{
    const d=await api('/api/trades/'+encodeURIComponent(id)+'/close',{method:'POST',body:JSON.stringify({symbol})});
    const me=await api('/api/me');walletUsd=Number(me.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);
    const pnl=Number(d.trade.virtual_pnl_usd||0);
    $('trade-message').textContent='Position closed · '+(pnl>=0?'Virtual gain ':'Virtual loss ')+money(Math.abs(pnl));
    await refreshPositions();
    if($('history-list')) await refreshHistory();
  }catch(e){$('trade-message').textContent=e.message;if(button){button.disabled=false;button.textContent='CLOSE POSITION'}}
}
async function refreshHistory(){
  const target=$('history-list');
  if(!target||!session)return;
  const d=await api('/api/trades');
  target.innerHTML=(d.trades||[]).length?(d.trades||[]).map(t=>{
    const pnl=t.status==='open'?Number(t.floating_pnl_usd||0):Number(t.virtual_pnl_usd||0);
    return '<div class="history-row"><span>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+' · '+money(t.stake_usd)+'<small>'+safe(t.status.toUpperCase())+'</small></span><b class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+(pnl>0?'+':'')+money(pnl)+(t.status==='open'?'<button class="close-position" data-close-id="'+safe(t.id)+'" data-symbol="'+safe(t.symbol)+'">CLOSE</button>':'')+'</b></div>';
  }).join(''):'No demo positions yet.';
  target.querySelectorAll('[data-close-id]').forEach(button=>button.onclick=()=>closePosition(button.dataset.closeId,button.dataset.symbol,button));
}

function authOpen(mode='login'){$('auth').classList.remove('hidden');$('auth-title').textContent=mode==='register'?'Create your account':'Welcome back';$('display-name').classList.toggle('hidden',mode!=='register');$('signin').textContent=mode==='register'?'Sign in instead':'Sign in';$('email').focus()}
function authClose(){$('auth').classList.add('hidden')}
async function showSession(s){session=s;$('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout').classList.toggle('hidden',!s);if(s){$('drawer-name').textContent=s.user.user_metadata?.display_name||s.user.email.split('@')[0];$('drawer-email').textContent=s.user.email;try{const d=await api('/api/me');walletUsd=Number(d.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);await refreshPositions()}catch(e){$('trade-message').textContent=e.message}syncTradeButton();authClose()}else{$('drawer-name').textContent='Guest account';$('drawer-email').textContent='Sign in to access your account';walletUsd=1000;$('wallet').textContent=money(walletUsd);if($('positions-preview'))$('positions-preview').innerHTML='';syncTradeButton()}}
$('open-login').onclick=()=>authOpen('login');$('open-register').onclick=()=>authOpen('register');$('close-auth').onclick=authClose;$('auth').onclick=e=>{if(e.target===$('auth'))authClose()};
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-message').textContent='Signing in…';const{data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error){$('auth-message').textContent=error.message;return}await showSession(data.session)};
$('signup').onclick=async()=>{const email=$('email').value.trim(),password=$('password').value;if(!email||password.length<6){$('auth-message').textContent='Enter a valid email and password of at least 6 characters.';return}$('auth-message').textContent='Creating account…';const{data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:$('display-name').value.trim()}}});$('auth-message').textContent=error?error.message:data.session?'Account created. Welcome!':'Account created. Sign in to continue.';if(data.session)await showSession(data.session)};
$('toggle-password').onclick=()=>{const p=$('password'),show=p.type==='password';p.type=show?'text':'password';$('toggle-password').textContent=show?'Hide':'Show'};
function setAccountMode(mode){accountMode=mode;const live=mode==='live';$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE · UNAVAILABLE':'DEMO ACCOUNT';$('account-description').textContent=live?'Live trading is not connected yet. No real-money orders can be placed.':'Practice with a virtual balance.';$('market-status').innerHTML='<i></i> '+(live?'LIVE BROKER NOT CONNECTED':'DEMO ACCOUNT · VIRTUAL RESULTS');$('market-status').classList.toggle('live-unavailable',live);syncTradeButton();$('trade-message').textContent=live?'Live broker connection, real-time pricing and order execution are not enabled.':'';}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('direction').textContent=v.toUpperCase()}
$('buy').onclick=()=>setSide('buy');$('sell').onclick=()=>setSide('sell');
function amountUsdFromField(){return Number($('amount').value)||0}
function setAmountUsd(usd){usd=Math.max(1,Math.min(100000,Number(usd)||1));$('amount').value=String(Math.round(usd*100)/100);$('stake').textContent=money(usd)}
$('amount').oninput=()=>$('stake').textContent=money(amountUsdFromField());
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountUsd(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountUsd(amountUsdFromField()-100);
$('amount-plus').onclick=()=>setAmountUsd(amountUsdFromField()+100);
$('amount-min').onclick=()=>setAmountUsd(1);
$('amount-max').onclick=()=>setAmountUsd(100000);
$('trade-submit').onclick=async()=>{if(accountMode==='live'){$('trade-message').textContent='Live trading is not connected yet. Switch to Demo to continue.';return}if(!session){authOpen();return}const amount=amountUsdFromField();if(!Number.isFinite(amount)||amount<1||amount>100000){$('trade-message').textContent='Choose an amount from $1 to $100,000.';return}$('trade-submit').disabled=true;$('trade-submit').textContent='OPENING POSITION…';try{const d=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});$('trade-message').textContent='Demo position opened at '+Number(d.referencePrice).toFixed(5)+' · '+d.priceSource+' mid-price. It remains open until you close it.';const me=await api('/api/me');walletUsd=Number(me.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);await refreshPositions()}catch(e){$('trade-message').textContent=e.message}finally{syncTradeButton()}};
function showDrawer(open){$('drawer').classList.toggle('open',open);$('drawer-backdrop').classList.toggle('hidden',!open)}$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);
const pages={
profile:['Profile','Your member account details.'],deposit:['Deposit','Deposit services are not connected yet.'],withdraw:['Withdraw','Withdrawals are not enabled. Demo funds cannot be withdrawn.'],history:['History','Your demo trading activity.'],referrals:['Referrals','Referral tracking and commissions are not active yet.'],support:['Support','Support ticket submission is not connected yet.'],bonus:['Bonus','No promotions or bonus credits are active yet.'],'how-to-trade':['How to trade','Learn the basics before placing a demo trade.']};
function pageContent(id){if(id==='profile')return session?'<div class="info-grid"><div class="info-card"><small>DISPLAY NAME</small><strong>'+safe(session.user.user_metadata?.display_name||'Member')+'</strong></div><div class="info-card"><small>EMAIL</small><strong>'+safe(session.user.email)+'</strong></div><div class="info-card"><small>ACCOUNT TYPE</small><strong>Demo member</strong></div><div class="info-card"><small>VIRTUAL BALANCE</small><strong>'+money(walletUsd)+'</strong></div></div>':'<div class="status-note">Sign in to view your profile details.</div>';
if(id==='deposit')return '<div class="status-note"><b>Deposits are not available yet.</b><br>Payment provider integration and verification are not connected. No payment will be requested or marked as received here. Planned minimum deposit: KES 300.</div>';
if(id==='withdraw')return '<div class="status-note"><b>Withdrawals are not available.</b><br>Your demo wallet is virtual and has no cash value. Real-money payout services have not been enabled.</div>';
if(id==='history')return '<div id="history-list" class="page-copy">Loading your demo trade history…</div>';
if(id==='referrals')return '<div class="status-note">Referral links, tracking and commission payments are not active. No referral earnings are being accrued.</div>';
if(id==='support')return '<div class="page-form"><label>Topic<select><option>Account access</option><option>Demo trading</option><option>Other</option></select></label><label>Message<textarea rows="4" placeholder="Describe your issue"></textarea></label><div class="status-note">Support ticket delivery is not connected yet. This form does not send a message.</div></div>';
if(id==='bonus')return '<div class="status-note">There are no active promo codes or bonus credits. Any future promotion will show its eligibility rules before activation.</div>';
return '<div class="page-copy"><h3>1. Choose your amount</h3><p>Set a demo stake between $1 and $100,000. Only virtual practice funds are used.</p><h3>2. Choose BUY or SELL</h3><p>BUY is a practice position based on an upward move. SELL is based on a downward move.</p><h3>3. Review the result</h3><p>Demo outcomes can be gains or losses. They are fictional and cannot be withdrawn.</p><h3>4. Protect your balance</h3><p>Never risk an amount you cannot afford to lose in real markets. This platform is for practice only and is not connected to a broker.</p></div>'}
function safe(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function openPage(id){showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');$('subpage-title').textContent=pages[id][0];$('subpage-description').textContent=pages[id][1];$('subpage-content').innerHTML=pageContent(id);document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.toggle('selected',b.dataset.page===id));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id));if(id==='history'){if(!session){$('history-list').textContent='Sign in to view your history.';return}try{await refreshHistory()}catch(e){$('history-list').textContent=e.message}}}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));$('back-home').onclick=()=>{$('subpage').classList.remove('active');$('home-page').classList.add('active');document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.remove('selected'));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.hasAttribute('data-home')))};document.querySelectorAll('[data-home]').forEach(b=>b.addEventListener('click',e=>{e.preventDefault();$('back-home').click()}));
$('theme-toggle').onclick=()=>{light=!light;document.body.classList.toggle('light',light);$('theme-toggle').classList.toggle('on',!light);$('theme-toggle').setAttribute('aria-pressed',String(!light))};
setAccountMode('demo');loadTradingViewChart();
$('positions-preview')?.addEventListener('click',e=>{const b=e.target.closest('[data-close-id]');if(b)closePosition(b.dataset.closeId,b.dataset.symbol,b)});
window.setInterval(()=>{syncTradeButton();if(session&&$('home-page').classList.contains('active'))refreshPositions()},5000);
await supabase.auth.getSession().then(({data})=>showSession(data.session));
supabase.auth.onAuthStateChange((_e,s)=>{if(s!==session)showSession(s)});
;
function refreshCurrencyLabels(){const rate=displayCurrency==='KES'?kesPerUsd:1;const min=rate?1*rate:1,max=rate?100000*rate:100000;const fmt=n=>(displayCurrency==='KES'?'KSh ':'
const tvSymbols={'EUR/USD':'OANDA:EURUSD','GBP/USD':'OANDA:GBPUSD','USD/JPY':'OANDA:USDJPY','AUD/USD':'OANDA:AUDUSD','USD/CHF':'OANDA:USDCHF','USD/CAD':'OANDA:USDCAD'};
const tvIntervals={'1m':'1','5m':'5','15m':'15','30m':'30','1h':'60','4h':'240','1d':'D'};
function syncTradeButton(){
  const button=$('trade-submit');if(!button)return;
  if(accountMode==='live'){button.disabled=true;button.textContent='LIVE TRADING UNAVAILABLE';return}
  if(!session){button.disabled=false;button.textContent='LOGIN TO TRADE';return}
  const fresh=Number.isFinite(price)&&price>0&&Date.now()-lastQuoteAt<=120000;
  button.disabled=!fresh;
  button.textContent=fresh?'OPEN DEMO POSITION':'WAITING FOR LIVE PRICE';
}
function setFeedState(status,detail=''){
  $('feed-state').textContent=status;
  $('chart-connection').textContent=detail||status;
  $('market-status').innerHTML='<i></i> TWELVE DATA EXECUTION FEED';
  $('market-status').classList.remove('live-unavailable');
  syncTradeButton();
}
function connectQuoteStream(){
  const generation=++quoteGeneration;
  if(quoteRetry){clearTimeout(quoteRetry);quoteRetry=null}
  if(quoteSocket){const old=quoteSocket;quoteSocket=null;old.close()}
  const wsUrl=API_BASE.replace(/^http/,'ws')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);
  try{
    const socket=new WebSocket(wsUrl);quoteSocket=socket;
    socket.onopen=()=>{if(generation===quoteGeneration)setFeedState('CONNECTING','Connected to CANDLEMASTER quote gateway…')};
    socket.onmessage=event=>{
      if(generation!==quoteGeneration)return;
      let message;try{message=JSON.parse(event.data)}catch{return}
      if(message.type==='status'){
        const connected=message.connected===true;
        setFeedState(connected?'LIVE':'WAITING',connected?'Twelve Data live mid-price · Demo orders use this feed':'Waiting for a fresh Twelve Data quote');
      }
      if(message.type==='quote'&&message.quote?.symbol===marketSymbol){
        const q=message.quote;price=Number(q.price);lastQuoteAt=Date.now();
        $('market-price').textContent=price.toFixed(5);
        $('price-source').textContent='Twelve Data live quote · mid-price';
        $('updated').textContent='Quote received '+new Date(q.timestamp*1000).toLocaleTimeString();
        $('chart-disclaimer').textContent='TradingView candles are for chart display. Demo entries and exits use the Twelve Data mid-price feed.';
        setFeedState('LIVE','Twelve Data live mid-price · Practice positions track this quote');
      }
    };
    socket.onerror=()=>{if(generation===quoteGeneration)setFeedState('RECONNECTING','Quote feed reconnecting…')};
    socket.onclose=()=>{if(generation===quoteGeneration){quoteSocket=null;setFeedState('RECONNECTING','Quote feed disconnected · retrying');quoteRetry=setTimeout(connectQuoteStream,4000)}};
  }catch{setFeedState('UNAVAILABLE','Could not open live quote stream')}
}
function loadTradingViewChart(){
  price=null;lastQuoteAt=0;syncTradeButton();
  const container=$('tv-chart-container');
  if(!container)return;
  const symbol=tvSymbols[marketSymbol]||'OANDA:EURUSD';
  const interval=tvIntervals[marketInterval]||'1';
  container.replaceChildren();
  const wrapper=document.createElement('div');
  wrapper.className='tradingview-widget-container';
  wrapper.style.cssText='display:block;width:100%;height:100%;min-height:320px;position:relative;';
  const widget=document.createElement('div');
  widget.className='tradingview-widget-container__widget';
  widget.style.cssText='display:block;width:100%;height:100%;min-height:320px;';
  wrapper.appendChild(widget);
  container.appendChild(wrapper);
  const script=document.createElement('script');
  script.type='text/javascript';
  script.src='https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.async=true;
  script.textContent=JSON.stringify({
    autosize:true,
    symbol,
    interval,
    timezone:'Africa/Nairobi',
    theme:'dark',
    style:'1',
    locale:'en',
    hide_side_toolbar:true,
    allow_symbol_change:false,
    withdateranges:true,
    save_image:false,
    calendar:false,
    support_host:'https://www.tradingview.com'
  });
  script.onerror=()=>{
    widget.innerHTML='<div class="tv-chart-loading">TradingView could not load. Check the connection and tap a market or timeframe to retry.</div>';
  };
  wrapper.appendChild(script);
  window.setTimeout(()=>{
    if(!wrapper.querySelector('iframe')&&!widget.querySelector('.tv-chart-loading')){
      widget.innerHTML='<div class="tv-chart-loading">Chart provider is taking too long to respond. Check your connection and retry.</div>';
    }
  },12000);
  $('market-symbol').textContent=marketSymbol;
  $('market-price').textContent='—';
  $('price-source').textContent='TradingView market chart · Quote feed is separate';
  $('updated').textContent='TradingView candles · Market-data availability and delays depend on the instrument';
  $('chart-disclaimer').textContent='TradingView market data · May be delayed; not connected to demo order execution.';
  setFeedState('CONNECTING','TradingView candles · Twelve Data powers demo entry and exit prices');connectQuoteStream();
}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;loadTradingViewChart()};
$('timeframe-select').onchange=()=>{marketInterval=$('timeframe-select').value;loadTradingViewChart()};
$('chart-fullscreen').onclick=async()=>{const el=$('tv-chart-container').parentElement;if(!document.fullscreenElement){await el.requestFullscreen?.()}else{await document.exitFullscreen?.()}};
async function api(path,options={}){if(!session)throw new Error('Please sign in first.');const r=await fetch(API_BASE+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token,...options.headers}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||'Trading service is unavailable.');return d}
async function refreshPositions(){
  const panel=$('positions-preview');
  if(!panel)return;
  if(!session){panel.innerHTML='';return}
  try{
    const d=await api('/api/trades');
    const open=(d.trades||[]).filter(t=>t.status==='open');
    if(!open.length){panel.innerHTML='<div class="positions-empty">No open demo positions.</div>';return}
    panel.innerHTML='<div class="positions-heading">OPEN POSITIONS <span>'+open.length+'</span></div>'+open.map(t=>{
      const pnl=Number(t.floating_pnl_usd||0);
      const sign=pnl>0?'+':'';
      return '<article class="position-card"><div class="position-top"><b>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+'</b><strong class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+sign+money(pnl)+'</strong></div><div class="position-meta"><span>Stake '+money(t.stake_usd)+'</span><span>Entry '+Number(t.entry_price).toFixed(5)+'</span><span>Now '+Number(t.current_price).toFixed(5)+'</span></div><button class="close-position" data-close-id="'+safe(t.id)+'" data-symbol="'+safe(t.symbol)+'">CLOSE POSITION</button></article>';
    }).join('');
  }catch(e){panel.innerHTML='<div class="positions-empty">'+safe(e.message)+'</div>'}
}
async function closePosition(id,symbol,button){
  if(button){button.disabled=true;button.textContent='CLOSING…'}
  try{
    const d=await api('/api/trades/'+encodeURIComponent(id)+'/close',{method:'POST',body:JSON.stringify({symbol})});
    const me=await api('/api/me');walletUsd=Number(me.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);
    const pnl=Number(d.trade.virtual_pnl_usd||0);
    $('trade-message').textContent='Position closed · '+(pnl>=0?'Virtual gain ':'Virtual loss ')+money(Math.abs(pnl));
    await refreshPositions();
    if($('history-list')) await refreshHistory();
  }catch(e){$('trade-message').textContent=e.message;if(button){button.disabled=false;button.textContent='CLOSE POSITION'}}
}
async function refreshHistory(){
  const target=$('history-list');
  if(!target||!session)return;
  const d=await api('/api/trades');
  target.innerHTML=(d.trades||[]).length?(d.trades||[]).map(t=>{
    const pnl=t.status==='open'?Number(t.floating_pnl_usd||0):Number(t.virtual_pnl_usd||0);
    return '<div class="history-row"><span>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+' · '+money(t.stake_usd)+'<small>'+safe(t.status.toUpperCase())+'</small></span><b class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+(pnl>0?'+':'')+money(pnl)+(t.status==='open'?'<button class="close-position" data-close-id="'+safe(t.id)+'" data-symbol="'+safe(t.symbol)+'">CLOSE</button>':'')+'</b></div>';
  }).join(''):'No demo positions yet.';
  target.querySelectorAll('[data-close-id]').forEach(button=>button.onclick=()=>closePosition(button.dataset.closeId,button.dataset.symbol,button));
}

function authOpen(mode='login'){$('auth').classList.remove('hidden');$('auth-title').textContent=mode==='register'?'Create your account':'Welcome back';$('display-name').classList.toggle('hidden',mode!=='register');$('signin').textContent=mode==='register'?'Sign in instead':'Sign in';$('email').focus()}
function authClose(){$('auth').classList.add('hidden')}
async function showSession(s){session=s;$('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout').classList.toggle('hidden',!s);if(s){$('drawer-name').textContent=s.user.user_metadata?.display_name||s.user.email.split('@')[0];$('drawer-email').textContent=s.user.email;try{const d=await api('/api/me');walletUsd=Number(d.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);await refreshPositions()}catch(e){$('trade-message').textContent=e.message}syncTradeButton();authClose()}else{$('drawer-name').textContent='Guest account';$('drawer-email').textContent='Sign in to access your account';walletUsd=1000;$('wallet').textContent=money(walletUsd);if($('positions-preview'))$('positions-preview').innerHTML='';syncTradeButton()}}
$('open-login').onclick=()=>authOpen('login');$('open-register').onclick=()=>authOpen('register');$('close-auth').onclick=authClose;$('auth').onclick=e=>{if(e.target===$('auth'))authClose()};
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-message').textContent='Signing in…';const{data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error){$('auth-message').textContent=error.message;return}await showSession(data.session)};
$('signup').onclick=async()=>{const email=$('email').value.trim(),password=$('password').value;if(!email||password.length<6){$('auth-message').textContent='Enter a valid email and password of at least 6 characters.';return}$('auth-message').textContent='Creating account…';const{data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:$('display-name').value.trim()}}});$('auth-message').textContent=error?error.message:data.session?'Account created. Welcome!':'Account created. Sign in to continue.';if(data.session)await showSession(data.session)};
$('toggle-password').onclick=()=>{const p=$('password'),show=p.type==='password';p.type=show?'text':'password';$('toggle-password').textContent=show?'Hide':'Show'};
function setAccountMode(mode){accountMode=mode;const live=mode==='live';$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE · UNAVAILABLE':'DEMO ACCOUNT';$('account-description').textContent=live?'Live trading is not connected yet. No real-money orders can be placed.':'Practice with a virtual balance.';$('market-status').innerHTML='<i></i> '+(live?'LIVE BROKER NOT CONNECTED':'DEMO ACCOUNT · VIRTUAL RESULTS');$('market-status').classList.toggle('live-unavailable',live);syncTradeButton();$('trade-message').textContent=live?'Live broker connection, real-time pricing and order execution are not enabled.':'';}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('direction').textContent=v.toUpperCase()}
$('buy').onclick=()=>setSide('buy');$('sell').onclick=()=>setSide('sell');
function amountUsdFromField(){return Number($('amount').value)||0}
function setAmountUsd(usd){usd=Math.max(1,Math.min(100000,Number(usd)||1));$('amount').value=String(Math.round(usd*100)/100);$('stake').textContent=money(usd)}
$('amount').oninput=()=>$('stake').textContent=money(amountUsdFromField());
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountUsd(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountUsd(amountUsdFromField()-100);
$('amount-plus').onclick=()=>setAmountUsd(amountUsdFromField()+100);
$('amount-min').onclick=()=>setAmountUsd(1);
$('amount-max').onclick=()=>setAmountUsd(100000);
$('trade-submit').onclick=async()=>{if(accountMode==='live'){$('trade-message').textContent='Live trading is not connected yet. Switch to Demo to continue.';return}if(!session){authOpen();return}const amount=amountUsdFromField();if(!Number.isFinite(amount)||amount<1||amount>100000){$('trade-message').textContent='Choose an amount from $1 to $100,000.';return}$('trade-submit').disabled=true;$('trade-submit').textContent='OPENING POSITION…';try{const d=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});$('trade-message').textContent='Demo position opened at '+Number(d.referencePrice).toFixed(5)+' · '+d.priceSource+' mid-price. It remains open until you close it.';const me=await api('/api/me');walletUsd=Number(me.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);await refreshPositions()}catch(e){$('trade-message').textContent=e.message}finally{syncTradeButton()}};
function showDrawer(open){$('drawer').classList.toggle('open',open);$('drawer-backdrop').classList.toggle('hidden',!open)}$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);
const pages={
profile:['Profile','Your member account details.'],deposit:['Deposit','Deposit services are not connected yet.'],withdraw:['Withdraw','Withdrawals are not enabled. Demo funds cannot be withdrawn.'],history:['History','Your demo trading activity.'],referrals:['Referrals','Referral tracking and commissions are not active yet.'],support:['Support','Support ticket submission is not connected yet.'],bonus:['Bonus','No promotions or bonus credits are active yet.'],'how-to-trade':['How to trade','Learn the basics before placing a demo trade.']};
function pageContent(id){if(id==='profile')return session?'<div class="info-grid"><div class="info-card"><small>DISPLAY NAME</small><strong>'+safe(session.user.user_metadata?.display_name||'Member')+'</strong></div><div class="info-card"><small>EMAIL</small><strong>'+safe(session.user.email)+'</strong></div><div class="info-card"><small>ACCOUNT TYPE</small><strong>Demo member</strong></div><div class="info-card"><small>VIRTUAL BALANCE</small><strong>'+money(walletUsd)+'</strong></div></div>':'<div class="status-note">Sign in to view your profile details.</div>';
if(id==='deposit')return '<div class="status-note"><b>Deposits are not available yet.</b><br>Payment provider integration and verification are not connected. No payment will be requested or marked as received here. Planned minimum deposit: KES 300.</div>';
if(id==='withdraw')return '<div class="status-note"><b>Withdrawals are not available.</b><br>Your demo wallet is virtual and has no cash value. Real-money payout services have not been enabled.</div>';
if(id==='history')return '<div id="history-list" class="page-copy">Loading your demo trade history…</div>';
if(id==='referrals')return '<div class="status-note">Referral links, tracking and commission payments are not active. No referral earnings are being accrued.</div>';
if(id==='support')return '<div class="page-form"><label>Topic<select><option>Account access</option><option>Demo trading</option><option>Other</option></select></label><label>Message<textarea rows="4" placeholder="Describe your issue"></textarea></label><div class="status-note">Support ticket delivery is not connected yet. This form does not send a message.</div></div>';
if(id==='bonus')return '<div class="status-note">There are no active promo codes or bonus credits. Any future promotion will show its eligibility rules before activation.</div>';
return '<div class="page-copy"><h3>1. Choose your amount</h3><p>Set a demo stake between $1 and $100,000. Only virtual practice funds are used.</p><h3>2. Choose BUY or SELL</h3><p>BUY is a practice position based on an upward move. SELL is based on a downward move.</p><h3>3. Review the result</h3><p>Demo outcomes can be gains or losses. They are fictional and cannot be withdrawn.</p><h3>4. Protect your balance</h3><p>Never risk an amount you cannot afford to lose in real markets. This platform is for practice only and is not connected to a broker.</p></div>'}
function safe(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function openPage(id){showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');$('subpage-title').textContent=pages[id][0];$('subpage-description').textContent=pages[id][1];$('subpage-content').innerHTML=pageContent(id);document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.toggle('selected',b.dataset.page===id));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id));if(id==='history'){if(!session){$('history-list').textContent='Sign in to view your history.';return}try{await refreshHistory()}catch(e){$('history-list').textContent=e.message}}}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));$('back-home').onclick=()=>{$('subpage').classList.remove('active');$('home-page').classList.add('active');document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.remove('selected'));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.hasAttribute('data-home')))};document.querySelectorAll('[data-home]').forEach(b=>b.addEventListener('click',e=>{e.preventDefault();$('back-home').click()}));
$('theme-toggle').onclick=()=>{light=!light;document.body.classList.toggle('light',light);$('theme-toggle').classList.toggle('on',!light);$('theme-toggle').setAttribute('aria-pressed',String(!light))};
setAccountMode('demo');loadTradingViewChart();
$('positions-preview')?.addEventListener('click',e=>{const b=e.target.closest('[data-close-id]');if(b)closePosition(b.dataset.closeId,b.dataset.symbol,b)});
window.setInterval(()=>{syncTradeButton();if(session&&$('home-page').classList.contains('active'))refreshPositions()},5000);
await supabase.auth.getSession().then(({data})=>showSession(data.session));
supabase.auth.onAuthStateChange((_e,s)=>{if(s!==session)showSession(s)});
)+Math.round(n).toLocaleString('en-US');$('amount-prefix').textContent=currencySymbol();$('min-label').textContent=fmt(min);$('max-label').textContent=fmt(max);$('amount').min=String(min);$('amount').max=String(max);document.querySelector('.stake-heading span').textContent=fmt(min)+' – '+fmt(max);document.querySelectorAll('[data-amount]').forEach(b=>{const usd=Number(b.dataset.amount);b.textContent=fmt(usd*rate)});$('stake').textContent=money(amountUsdFromField());}
async function loadExchangeRate(){try{const r=await fetch('https://open.er-api.com/v6/latest/USD',{cache:'no-store'});if(!r.ok)throw new Error('rate request failed');const d=await r.json();const rate=Number(d?.rates?.KES);if(!Number.isFinite(rate)||rate<=0)throw new Error('KES rate missing');kesPerUsd=rate;if(displayCurrency==='KES')setAmountUsd(amountUsdFromField());refreshCurrencyLabels();$('currency-rate-note').textContent='Indicative live conversion · 1 USD = '+rate.toFixed(2)+' KES. Demo wallet remains stored in USD.';}catch{$('currency-rate-note').textContent='Live KES conversion is unavailable right now. Switch to USD or try again later.';if(displayCurrency==='KES'){displayCurrency='USD';$('currency-select').value='USD';localStorage.setItem('candlemaster_currency','USD')}refreshCurrencyLabels()}}
const tvSymbols={'EUR/USD':'OANDA:EURUSD','GBP/USD':'OANDA:GBPUSD','USD/JPY':'OANDA:USDJPY','AUD/USD':'OANDA:AUDUSD','USD/CHF':'OANDA:USDCHF','USD/CAD':'OANDA:USDCAD'};
const tvIntervals={'1m':'1','5m':'5','15m':'15','30m':'30','1h':'60','4h':'240','1d':'D'};
function syncTradeButton(){
  const button=$('trade-submit');if(!button)return;
  if(accountMode==='live'){button.disabled=true;button.textContent='LIVE TRADING UNAVAILABLE';return}
  if(!session){button.disabled=false;button.textContent='LOGIN TO TRADE';return}
  const fresh=Number.isFinite(price)&&price>0&&Date.now()-lastQuoteAt<=120000;
  button.disabled=!fresh;
  button.textContent=fresh?'OPEN DEMO POSITION':'WAITING FOR LIVE PRICE';
}
function setFeedState(status,detail=''){
  $('feed-state').textContent=status;
  $('chart-connection').textContent=detail||status;
  $('market-status').innerHTML='<i></i> TWELVE DATA EXECUTION FEED';
  $('market-status').classList.remove('live-unavailable');
  syncTradeButton();
}
function connectQuoteStream(){
  const generation=++quoteGeneration;
  if(quoteRetry){clearTimeout(quoteRetry);quoteRetry=null}
  if(quoteSocket){const old=quoteSocket;quoteSocket=null;old.close()}
  const wsUrl=API_BASE.replace(/^http/,'ws')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);
  try{
    const socket=new WebSocket(wsUrl);quoteSocket=socket;
    socket.onopen=()=>{if(generation===quoteGeneration)setFeedState('CONNECTING','Connected to CANDLEMASTER quote gateway…')};
    socket.onmessage=event=>{
      if(generation!==quoteGeneration)return;
      let message;try{message=JSON.parse(event.data)}catch{return}
      if(message.type==='status'){
        const connected=message.connected===true;
        setFeedState(connected?'LIVE':'WAITING',connected?'Twelve Data live mid-price · Demo orders use this feed':'Waiting for a fresh Twelve Data quote');
      }
      if(message.type==='quote'&&message.quote?.symbol===marketSymbol){
        const q=message.quote;price=Number(q.price);lastQuoteAt=Date.now();
        $('market-price').textContent=price.toFixed(5);
        $('price-source').textContent='Twelve Data live quote · mid-price';
        $('updated').textContent='Quote received '+new Date(q.timestamp*1000).toLocaleTimeString();
        $('chart-disclaimer').textContent='TradingView candles are for chart display. Demo entries and exits use the Twelve Data mid-price feed.';
        setFeedState('LIVE','Twelve Data live mid-price · Practice positions track this quote');
      }
    };
    socket.onerror=()=>{if(generation===quoteGeneration)setFeedState('RECONNECTING','Quote feed reconnecting…')};
    socket.onclose=()=>{if(generation===quoteGeneration){quoteSocket=null;setFeedState('RECONNECTING','Quote feed disconnected · retrying');quoteRetry=setTimeout(connectQuoteStream,4000)}};
  }catch{setFeedState('UNAVAILABLE','Could not open live quote stream')}
}
function loadTradingViewChart(){
  price=null;lastQuoteAt=0;syncTradeButton();
  const container=$('tv-chart-container');
  if(!container)return;
  const symbol=tvSymbols[marketSymbol]||'OANDA:EURUSD';
  const interval=tvIntervals[marketInterval]||'1';
  container.replaceChildren();
  const wrapper=document.createElement('div');
  wrapper.className='tradingview-widget-container';
  wrapper.style.cssText='display:block;width:100%;height:100%;min-height:320px;position:relative;';
  const widget=document.createElement('div');
  widget.className='tradingview-widget-container__widget';
  widget.style.cssText='display:block;width:100%;height:100%;min-height:320px;';
  wrapper.appendChild(widget);
  container.appendChild(wrapper);
  const script=document.createElement('script');
  script.type='text/javascript';
  script.src='https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.async=true;
  script.textContent=JSON.stringify({
    autosize:true,
    symbol,
    interval,
    timezone:'Africa/Nairobi',
    theme:'dark',
    style:'1',
    locale:'en',
    hide_side_toolbar:true,
    allow_symbol_change:false,
    withdateranges:true,
    save_image:false,
    calendar:false,
    support_host:'https://www.tradingview.com'
  });
  script.onerror=()=>{
    widget.innerHTML='<div class="tv-chart-loading">TradingView could not load. Check the connection and tap a market or timeframe to retry.</div>';
  };
  wrapper.appendChild(script);
  window.setTimeout(()=>{
    if(!wrapper.querySelector('iframe')&&!widget.querySelector('.tv-chart-loading')){
      widget.innerHTML='<div class="tv-chart-loading">Chart provider is taking too long to respond. Check your connection and retry.</div>';
    }
  },12000);
  $('market-symbol').textContent=marketSymbol;
  $('market-price').textContent='—';
  $('price-source').textContent='TradingView market chart · Quote feed is separate';
  $('updated').textContent='TradingView candles · Market-data availability and delays depend on the instrument';
  $('chart-disclaimer').textContent='TradingView market data · May be delayed; not connected to demo order execution.';
  setFeedState('CONNECTING','TradingView candles · Twelve Data powers demo entry and exit prices');connectQuoteStream();
}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;loadTradingViewChart()};
$('timeframe-select').onchange=()=>{marketInterval=$('timeframe-select').value;loadTradingViewChart()};
$('chart-fullscreen').onclick=async()=>{const el=$('tv-chart-container').parentElement;if(!document.fullscreenElement){await el.requestFullscreen?.()}else{await document.exitFullscreen?.()}};
async function api(path,options={}){if(!session)throw new Error('Please sign in first.');const r=await fetch(API_BASE+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token,...options.headers}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||'Trading service is unavailable.');return d}
async function refreshPositions(){
  const panel=$('positions-preview');
  if(!panel)return;
  if(!session){panel.innerHTML='';return}
  try{
    const d=await api('/api/trades');
    const open=(d.trades||[]).filter(t=>t.status==='open');
    if(!open.length){panel.innerHTML='<div class="positions-empty">No open demo positions.</div>';return}
    panel.innerHTML='<div class="positions-heading">OPEN POSITIONS <span>'+open.length+'</span></div>'+open.map(t=>{
      const pnl=Number(t.floating_pnl_usd||0);
      const sign=pnl>0?'+':'';
      return '<article class="position-card"><div class="position-top"><b>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+'</b><strong class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+sign+money(pnl)+'</strong></div><div class="position-meta"><span>Stake '+money(t.stake_usd)+'</span><span>Entry '+Number(t.entry_price).toFixed(5)+'</span><span>Now '+Number(t.current_price).toFixed(5)+'</span></div><button class="close-position" data-close-id="'+safe(t.id)+'" data-symbol="'+safe(t.symbol)+'">CLOSE POSITION</button></article>';
    }).join('');
  }catch(e){panel.innerHTML='<div class="positions-empty">'+safe(e.message)+'</div>'}
}
async function closePosition(id,symbol,button){
  if(button){button.disabled=true;button.textContent='CLOSING…'}
  try{
    const d=await api('/api/trades/'+encodeURIComponent(id)+'/close',{method:'POST',body:JSON.stringify({symbol})});
    const me=await api('/api/me');walletUsd=Number(me.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);
    const pnl=Number(d.trade.virtual_pnl_usd||0);
    $('trade-message').textContent='Position closed · '+(pnl>=0?'Virtual gain ':'Virtual loss ')+money(Math.abs(pnl));
    await refreshPositions();
    if($('history-list')) await refreshHistory();
  }catch(e){$('trade-message').textContent=e.message;if(button){button.disabled=false;button.textContent='CLOSE POSITION'}}
}
async function refreshHistory(){
  const target=$('history-list');
  if(!target||!session)return;
  const d=await api('/api/trades');
  target.innerHTML=(d.trades||[]).length?(d.trades||[]).map(t=>{
    const pnl=t.status==='open'?Number(t.floating_pnl_usd||0):Number(t.virtual_pnl_usd||0);
    return '<div class="history-row"><span>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+' · '+money(t.stake_usd)+'<small>'+safe(t.status.toUpperCase())+'</small></span><b class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+(pnl>0?'+':'')+money(pnl)+(t.status==='open'?'<button class="close-position" data-close-id="'+safe(t.id)+'" data-symbol="'+safe(t.symbol)+'">CLOSE</button>':'')+'</b></div>';
  }).join(''):'No demo positions yet.';
  target.querySelectorAll('[data-close-id]').forEach(button=>button.onclick=()=>closePosition(button.dataset.closeId,button.dataset.symbol,button));
}

function authOpen(mode='login'){$('auth').classList.remove('hidden');$('auth-title').textContent=mode==='register'?'Create your account':'Welcome back';$('display-name').classList.toggle('hidden',mode!=='register');$('signin').textContent=mode==='register'?'Sign in instead':'Sign in';$('email').focus()}
function authClose(){$('auth').classList.add('hidden')}
async function showSession(s){session=s;$('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout').classList.toggle('hidden',!s);if(s){$('drawer-name').textContent=s.user.user_metadata?.display_name||s.user.email.split('@')[0];$('drawer-email').textContent=s.user.email;try{const d=await api('/api/me');walletUsd=Number(d.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);await refreshPositions()}catch(e){$('trade-message').textContent=e.message}syncTradeButton();authClose()}else{$('drawer-name').textContent='Guest account';$('drawer-email').textContent='Sign in to access your account';walletUsd=1000;$('wallet').textContent=money(walletUsd);if($('positions-preview'))$('positions-preview').innerHTML='';syncTradeButton()}}
$('open-login').onclick=()=>authOpen('login');$('open-register').onclick=()=>authOpen('register');$('close-auth').onclick=authClose;$('auth').onclick=e=>{if(e.target===$('auth'))authClose()};
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-message').textContent='Signing in…';const{data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error){$('auth-message').textContent=error.message;return}await showSession(data.session)};
$('signup').onclick=async()=>{const email=$('email').value.trim(),password=$('password').value;if(!email||password.length<6){$('auth-message').textContent='Enter a valid email and password of at least 6 characters.';return}$('auth-message').textContent='Creating account…';const{data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:$('display-name').value.trim()}}});$('auth-message').textContent=error?error.message:data.session?'Account created. Welcome!':'Account created. Sign in to continue.';if(data.session)await showSession(data.session)};
$('toggle-password').onclick=()=>{const p=$('password'),show=p.type==='password';p.type=show?'text':'password';$('toggle-password').textContent=show?'Hide':'Show'};
function setAccountMode(mode){accountMode=mode;const live=mode==='live';$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE · UNAVAILABLE':'DEMO ACCOUNT';$('account-description').textContent=live?'Live trading is not connected yet. No real-money orders can be placed.':'Practice with a virtual balance.';$('market-status').innerHTML='<i></i> '+(live?'LIVE BROKER NOT CONNECTED':'DEMO ACCOUNT · VIRTUAL RESULTS');$('market-status').classList.toggle('live-unavailable',live);syncTradeButton();$('trade-message').textContent=live?'Live broker connection, real-time pricing and order execution are not enabled.':'';}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('direction').textContent=v.toUpperCase()}
$('buy').onclick=()=>setSide('buy');$('sell').onclick=()=>setSide('sell');
function amountUsdFromField(){return Number($('amount').value)||0}
function setAmountUsd(usd){usd=Math.max(1,Math.min(100000,Number(usd)||1));$('amount').value=String(Math.round(usd*100)/100);$('stake').textContent=money(usd)}
$('amount').oninput=()=>$('stake').textContent=money(amountUsdFromField());
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountUsd(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountUsd(amountUsdFromField()-100);
$('amount-plus').onclick=()=>setAmountUsd(amountUsdFromField()+100);
$('amount-min').onclick=()=>setAmountUsd(1);
$('amount-max').onclick=()=>setAmountUsd(100000);
$('trade-submit').onclick=async()=>{if(accountMode==='live'){$('trade-message').textContent='Live trading is not connected yet. Switch to Demo to continue.';return}if(!session){authOpen();return}const amount=amountUsdFromField();if(!Number.isFinite(amount)||amount<1||amount>100000){$('trade-message').textContent='Choose an amount from $1 to $100,000.';return}$('trade-submit').disabled=true;$('trade-submit').textContent='OPENING POSITION…';try{const d=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});$('trade-message').textContent='Demo position opened at '+Number(d.referencePrice).toFixed(5)+' · '+d.priceSource+' mid-price. It remains open until you close it.';const me=await api('/api/me');walletUsd=Number(me.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd);await refreshPositions()}catch(e){$('trade-message').textContent=e.message}finally{syncTradeButton()}};
function showDrawer(open){$('drawer').classList.toggle('open',open);$('drawer-backdrop').classList.toggle('hidden',!open)}$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);
const pages={
profile:['Profile','Your member account details.'],deposit:['Deposit','Deposit services are not connected yet.'],withdraw:['Withdraw','Withdrawals are not enabled. Demo funds cannot be withdrawn.'],history:['History','Your demo trading activity.'],referrals:['Referrals','Referral tracking and commissions are not active yet.'],support:['Support','Support ticket submission is not connected yet.'],bonus:['Bonus','No promotions or bonus credits are active yet.'],'how-to-trade':['How to trade','Learn the basics before placing a demo trade.']};
function pageContent(id){if(id==='profile')return session?'<div class="info-grid"><div class="info-card"><small>DISPLAY NAME</small><strong>'+safe(session.user.user_metadata?.display_name||'Member')+'</strong></div><div class="info-card"><small>EMAIL</small><strong>'+safe(session.user.email)+'</strong></div><div class="info-card"><small>ACCOUNT TYPE</small><strong>Demo member</strong></div><div class="info-card"><small>VIRTUAL BALANCE</small><strong>'+money(walletUsd)+'</strong></div></div>':'<div class="status-note">Sign in to view your profile details.</div>';
if(id==='deposit')return '<div class="status-note"><b>Deposits are not available yet.</b><br>Payment provider integration and verification are not connected. No payment will be requested or marked as received here. Planned minimum deposit: KES 300.</div>';
if(id==='withdraw')return '<div class="status-note"><b>Withdrawals are not available.</b><br>Your demo wallet is virtual and has no cash value. Real-money payout services have not been enabled.</div>';
if(id==='history')return '<div id="history-list" class="page-copy">Loading your demo trade history…</div>';
if(id==='referrals')return '<div class="status-note">Referral links, tracking and commission payments are not active. No referral earnings are being accrued.</div>';
if(id==='support')return '<div class="page-form"><label>Topic<select><option>Account access</option><option>Demo trading</option><option>Other</option></select></label><label>Message<textarea rows="4" placeholder="Describe your issue"></textarea></label><div class="status-note">Support ticket delivery is not connected yet. This form does not send a message.</div></div>';
if(id==='bonus')return '<div class="status-note">There are no active promo codes or bonus credits. Any future promotion will show its eligibility rules before activation.</div>';
return '<div class="page-copy"><h3>1. Choose your amount</h3><p>Set a demo stake between $1 and $100,000. Only virtual practice funds are used.</p><h3>2. Choose BUY or SELL</h3><p>BUY is a practice position based on an upward move. SELL is based on a downward move.</p><h3>3. Review the result</h3><p>Demo outcomes can be gains or losses. They are fictional and cannot be withdrawn.</p><h3>4. Protect your balance</h3><p>Never risk an amount you cannot afford to lose in real markets. This platform is for practice only and is not connected to a broker.</p></div>'}
function safe(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function openPage(id){showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');$('subpage-title').textContent=pages[id][0];$('subpage-description').textContent=pages[id][1];$('subpage-content').innerHTML=pageContent(id);document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.toggle('selected',b.dataset.page===id));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id));if(id==='history'){if(!session){$('history-list').textContent='Sign in to view your history.';return}try{await refreshHistory()}catch(e){$('history-list').textContent=e.message}}}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));$('back-home').onclick=()=>{$('subpage').classList.remove('active');$('home-page').classList.add('active');document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.remove('selected'));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.hasAttribute('data-home')))};document.querySelectorAll('[data-home]').forEach(b=>b.addEventListener('click',e=>{e.preventDefault();$('back-home').click()}));
$('theme-toggle').onclick=()=>{light=!light;document.body.classList.toggle('light',light);$('theme-toggle').classList.toggle('on',!light);$('theme-toggle').setAttribute('aria-pressed',String(!light))};
setAccountMode('demo');loadTradingViewChart();
$('positions-preview')?.addEventListener('click',e=>{const b=e.target.closest('[data-close-id]');if(b)closePosition(b.dataset.closeId,b.dataset.symbol,b)});
window.setInterval(()=>{syncTradeButton();if(session&&$('home-page').classList.contains('active'))refreshPositions()},5000);
await supabase.auth.getSession().then(({data})=>showSession(data.session));
supabase.auth.onAuthStateChange((_e,s)=>{if(s!==session)showSession(s)});
