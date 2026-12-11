import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { SUPABASE_URL, SUPABASE_KEY, API_BASE } from './config.js';
const supabase=createClient(SUPABASE_URL,SUPABASE_KEY),$=id=>document.getElementById(id);
let session=null,side='buy',candles=[],price=null,currency='KES',walletKes=1000,light=false,accountMode='demo';
let marketSymbol='EUR/USD',marketInterval='1m';
const rates={KES:1,USD:1/129,EUR:1/139},symbols={KES:'KES',USD:'$',EUR:'€'};
const money=n=>{const v=Number(n||0)*rates[currency];return currency==='KES'?'KES '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2}):symbols[currency]+v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})};
const tvSymbols={'EUR/USD':'OANDA:EURUSD','GBP/USD':'OANDA:GBPUSD','USD/JPY':'OANDA:USDJPY','AUD/USD':'OANDA:AUDUSD','USD/CHF':'OANDA:USDCHF','USD/CAD':'OANDA:USDCAD'};
const tvIntervals={'1m':'1','5m':'5','15m':'15','30m':'30','1h':'60','4h':'240','1d':'D'};
function setFeedState(status,detail=''){
  $('feed-state').textContent=status;
  $('chart-connection').textContent=detail||status;
  $('market-status').innerHTML='<i></i> TRADINGVIEW MARKET CHART';
  $('market-status').classList.remove('live-unavailable');
}
function loadTradingViewChart(){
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
  setFeedState('TRADINGVIEW','Live market candlesticks · External data · Demo trades remain simulated');
}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;loadTradingViewChart()};
$('timeframe-select').onchange=()=>{marketInterval=$('timeframe-select').value;loadTradingViewChart()};
$('chart-fullscreen').onclick=async()=>{const el=$('tv-chart-container').parentElement;if(!document.fullscreenElement){await el.requestFullscreen?.()}else{await document.exitFullscreen?.()}};
async function api(path,options={}){if(!session)throw new Error('Please sign in first.');const r=await fetch(API_BASE+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token,...options.headers}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||'Trading service is unavailable.');return d}
function authOpen(mode='login'){$('auth').classList.remove('hidden');$('auth-title').textContent=mode==='register'?'Create your account':'Welcome back';$('display-name').classList.toggle('hidden',mode!=='register');$('signin').textContent=mode==='register'?'Sign in instead':'Sign in';$('email').focus()}
function authClose(){$('auth').classList.add('hidden')}
async function showSession(s){session=s;$('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout').classList.toggle('hidden',!s);if(s){$('drawer-name').textContent=s.user.user_metadata?.display_name||s.user.email.split('@')[0];$('drawer-email').textContent=s.user.email;try{const d=await api('/api/me');walletKes=Number(d.virtualWallet.balance_kes);$('wallet').textContent=money(walletKes)}catch(e){$('trade-message').textContent=e.message}$('trade-submit').textContent=accountMode==='live'?'LIVE TRADING UNAVAILABLE':'PLACE DEMO TRADE';authClose()}else{$('drawer-name').textContent='Guest account';$('drawer-email').textContent='Sign in to access your account';walletKes=1000;$('wallet').textContent=money(walletKes);$('trade-submit').textContent=accountMode==='live'?'LIVE TRADING UNAVAILABLE':'LOGIN TO TRADE'}}
$('open-login').onclick=()=>authOpen('login');$('open-register').onclick=()=>authOpen('register');$('close-auth').onclick=authClose;$('auth').onclick=e=>{if(e.target===$('auth'))authClose()};
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-message').textContent='Signing in…';const{data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error){$('auth-message').textContent=error.message;return}await showSession(data.session)};
$('signup').onclick=async()=>{const email=$('email').value.trim(),password=$('password').value;if(!email||password.length<6){$('auth-message').textContent='Enter a valid email and password of at least 6 characters.';return}$('auth-message').textContent='Creating account…';const{data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:$('display-name').value.trim()}}});$('auth-message').textContent=error?error.message:data.session?'Account created. Welcome!':'Account created. Sign in to continue.';if(data.session)await showSession(data.session)};
$('toggle-password').onclick=()=>{const p=$('password'),show=p.type==='password';p.type=show?'text':'password';$('toggle-password').textContent=show?'Hide':'Show'};
function setAccountMode(mode){accountMode=mode;const live=mode==='live';$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE · UNAVAILABLE':'DEMO ACCOUNT';$('account-description').textContent=live?'Live trading is not connected yet. No real-money orders can be placed.':'Practice with a virtual balance.';$('market-status').innerHTML='<i></i> '+(live?'LIVE BROKER NOT CONNECTED':'DEMO ACCOUNT · VIRTUAL RESULTS');$('market-status').classList.toggle('live-unavailable',live);$('trade-submit').disabled=live;$('trade-submit').textContent=live?'LIVE TRADING UNAVAILABLE':session?'PLACE DEMO TRADE':'LOGIN TO TRADE';$('trade-message').textContent=live?'Live broker connection, real-time pricing and order execution are not enabled.':'';}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('direction').textContent=v.toUpperCase()}
$('buy').onclick=()=>setSide('buy');$('sell').onclick=()=>setSide('sell');
function amountKesFromField(){return (Number($('amount').value)||0)/rates[currency]}
function setAmountKes(kes){kes=Math.max(300,Math.min(100000,Number(kes)||300));$('amount').value=currency==='KES'?String(Math.round(kes)):(kes*rates[currency]).toFixed(2);$('stake').textContent=money(kes)}
$('amount').oninput=()=>$('stake').textContent=money(amountKesFromField());
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountKes(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountKes(amountKesFromField()-100);
$('amount-plus').onclick=()=>setAmountKes(amountKesFromField()+100);
$('amount-min').onclick=()=>setAmountKes(300);
$('amount-max').onclick=()=>setAmountKes(100000);
$('trade-submit').onclick=async()=>{if(accountMode==='live'){$('trade-message').textContent='Live trading is not connected yet. Switch to Demo to continue.';return}if(!session){authOpen();return}const amount=amountKesFromField();if(!Number.isFinite(amount)||amount<300||amount>100000){$('trade-message').textContent='Choose an amount from KES 300 to KES 100,000.';return}$('trade-submit').disabled=true;$('trade-submit').textContent='PROCESSING…';try{const d=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});$('trade-message').textContent='Demo trade complete · '+(d.virtualResult==='profit'?'Virtual gain ':'Virtual loss ')+money(d.trade.virtual_pnl_kes);const me=await api('/api/me');walletKes=Number(me.virtualWallet.balance_kes);$('wallet').textContent=money(walletKes)}catch(e){$('trade-message').textContent=e.message}finally{$('trade-submit').disabled=false;$('trade-submit').textContent='PLACE DEMO TRADE'}};
function showDrawer(open){$('drawer').classList.toggle('open',open);$('drawer-backdrop').classList.toggle('hidden',!open)}$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);
const pages={
profile:['Profile','Your member account details.'],deposit:['Deposit','Deposit services are not connected yet.'],withdraw:['Withdraw','Withdrawals are not enabled. Demo funds cannot be withdrawn.'],history:['History','Your demo trading activity.'],referrals:['Referrals','Referral tracking and commissions are not active yet.'],support:['Support','Support ticket submission is not connected yet.'],bonus:['Bonus','No promotions or bonus credits are active yet.'],'how-to-trade':['How to trade','Learn the basics before placing a demo trade.']};
function pageContent(id){if(id==='profile')return session?'<div class="info-grid"><div class="info-card"><small>DISPLAY NAME</small><strong>'+safe(session.user.user_metadata?.display_name||'Member')+'</strong></div><div class="info-card"><small>EMAIL</small><strong>'+safe(session.user.email)+'</strong></div><div class="info-card"><small>ACCOUNT TYPE</small><strong>Demo member</strong></div><div class="info-card"><small>VIRTUAL BALANCE</small><strong>'+money(walletKes)+'</strong></div></div>':'<div class="status-note">Sign in to view your profile details.</div>';
if(id==='deposit')return '<div class="status-note"><b>Deposits are not available yet.</b><br>Payment provider integration and verification are not connected. No payment will be requested or marked as received here. Planned minimum deposit: KES 300.</div>';
if(id==='withdraw')return '<div class="status-note"><b>Withdrawals are not available.</b><br>Your demo wallet is virtual and has no cash value. Real-money payout services have not been enabled.</div>';
if(id==='history')return '<div id="history-list" class="page-copy">Loading your demo trade history…</div>';
if(id==='referrals')return '<div class="status-note">Referral links, tracking and commission payments are not active. No referral earnings are being accrued.</div>';
if(id==='support')return '<div class="page-form"><label>Topic<select><option>Account access</option><option>Demo trading</option><option>Other</option></select></label><label>Message<textarea rows="4" placeholder="Describe your issue"></textarea></label><div class="status-note">Support ticket delivery is not connected yet. This form does not send a message.</div></div>';
if(id==='bonus')return '<div class="status-note">There are no active promo codes or bonus credits. Any future promotion will show its eligibility rules before activation.</div>';
return '<div class="page-copy"><h3>1. Choose your amount</h3><p>Set a demo stake between KES 300 and KES 100,000. Only virtual practice funds are used.</p><h3>2. Choose BUY or SELL</h3><p>BUY is a practice position based on an upward move. SELL is based on a downward move.</p><h3>3. Review the result</h3><p>Demo outcomes can be gains or losses. They are fictional and cannot be withdrawn.</p><h3>4. Protect your balance</h3><p>Never risk an amount you cannot afford to lose in real markets. This platform is for practice only and is not connected to a broker.</p></div>'}
function safe(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function openPage(id){showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');$('subpage-title').textContent=pages[id][0];$('subpage-description').textContent=pages[id][1];$('subpage-content').innerHTML=pageContent(id);document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.toggle('selected',b.dataset.page===id));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id));if(id==='history'){if(!session){$('history-list').textContent='Sign in to view your history.';return}try{const d=await api('/api/trades');$('history-list').innerHTML=d.trades.length?d.trades.map(t=>'<div class="history-row"><span>'+safe(t.side.toUpperCase())+' · '+money(t.stake_kes)+'</span><b>'+money(t.virtual_pnl_kes)+'</b></div>').join(''):'No demo trades yet.'}catch(e){$('history-list').textContent=e.message}}}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));$('back-home').onclick=()=>{$('subpage').classList.remove('active');$('home-page').classList.add('active');document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.remove('selected'));document.querySelectorAll('.mobile-bottom-nav button,.primary-nav button').forEach(b=>b.classList.toggle('active',b.hasAttribute('data-home')))};document.querySelectorAll('[data-home]').forEach(b=>b.addEventListener('click',e=>{e.preventDefault();$('back-home').click()}));
$('currency').onchange=()=>{const oldKes=amountKesFromField();currency=$('currency').value;$('wallet').textContent=money(walletKes);$('amount-prefix').textContent=symbols[currency];$('amount').min=(300*rates[currency]).toFixed(2);$('amount').max=(100000*rates[currency]).toFixed(2);$('amount').step=currency==='KES'?'100':'0.01';$('min-label').textContent=money(300);$('max-label').textContent=money(100000);setAmountKes(oldKes)};
$('theme-toggle').onclick=()=>{light=!light;document.body.classList.toggle('light',light);$('theme-toggle').classList.toggle('on',!light);$('theme-toggle').setAttribute('aria-pressed',String(!light))};
setAccountMode('demo');loadTradingViewChart();
await supabase.auth.getSession().then(({data})=>showSession(data.session));
supabase.auth.onAuthStateChange((_e,s)=>{if(s!==session)showSession(s)});
