import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { createChart, CandlestickSeries, LineSeries } from 'https://esm.sh/lightweight-charts@5.0.8';
import { SUPABASE_URL, SUPABASE_KEY, API_BASE } from './config.js';
const supabase=createClient(SUPABASE_URL,SUPABASE_KEY),$=id=>document.getElementById(id);
let session=null,side='buy',candles=[],price=null,currency='KES',walletKes=1000,light=false,accountMode='demo';
let tvChart=null,candleSeries=null,priceLine=null,marketSocket=null,marketSymbol='EUR/USD',marketInterval='1m';
const rates={KES:1,USD:1/129,EUR:1/139},symbols={KES:'KES',USD:'$',EUR:'€'};
const money=n=>{const v=Number(n||0)*rates[currency];return currency==='KES'?'KES '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2}):symbols[currency]+v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})};
const intervalSeconds={'1m':60,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400};
function drawChart(){if(tvChart)tvChart.timeScale().fitContent()}
function setFeedState(status,detail=''){
  const label=$('feed-state'),chartLabel=$('chart-connection'),statusEl=$('market-status');
  if(label)label.textContent=status;
  if(chartLabel)chartLabel.textContent=detail||status;
  if(statusEl){statusEl.innerHTML='<i></i> '+(status==='CONNECTED'?'REAL MARKET FEED CONNECTED':status);statusEl.classList.toggle('live-unavailable',status!=='CONNECTED')}
}
async function loadMarketStatus(){
  try{
    const r=await fetch(API_BASE+'/api/market/status',{cache:'no-store'}),d=await r.json();
    setFeedState(d.status||'DISCONNECTED',d.status==='CONNECTED'?'Twelve Data · mid-price':(d.lastError||'Waiting for provider setup'));
    $('price-source').textContent=d.connected?'Twelve Data · Mid-price · '+(d.lastUpdate?new Date(d.lastUpdate).toLocaleTimeString():''):'No verified quote available · Mid-price';
    $('updated').textContent=d.lastUpdate?'Last provider update '+new Date(d.lastUpdate).toLocaleTimeString():'No provider update received';
    if(!d.configured)$('chart-empty').innerHTML='Market data is not configured yet.<br><small>The API key is intentionally not required for this setup step.</small>';
    else if(!d.publicDisplayApproved)$('chart-empty').innerHTML='Market feed approval flag is off.<br><small>Public display remains safely disabled.</small>';
  }catch(e){setFeedState('DISCONNECTED','API service unavailable');$('updated').textContent='Market API is unreachable'}
}
function initChart(){
  const container=$('tv-chart-container');if(!container||tvChart)return;
  tvChart=createChart(container,{autoSize:true,layout:{background:{type:'solid',color:'#0B101B'},textColor:'#949AA5'},grid:{vertLines:{color:'#1B2636'},horzLines:{color:'#1B2636'}},rightPriceScale:{borderColor:'#343D4D'},timeScale:{borderColor:'#343D4D',timeVisible:true,secondsVisible:false},crosshair:{mode:0}});
  candleSeries=tvChart.addSeries(CandlestickSeries,{upColor:'#25C55E',downColor:'#E84647',borderUpColor:'#25C55E',borderDownColor:'#E84647',wickUpColor:'#25C55E',wickDownColor:'#E84647'});
}
async function loadCandles(){
  $('chart-empty').classList.remove('hidden');
  candles=[];price=null;candleSeries.setData([]);if(priceLine){candleSeries.removePriceLine(priceLine);priceLine=null;}$('market-price').textContent='—';
  try{
    const url=API_BASE+'/api/market/candles?symbol='+encodeURIComponent(marketSymbol)+'&interval='+encodeURIComponent(marketInterval)+'&limit=300';
    const r=await fetch(url,{cache:'no-store'}),d=await r.json();
    if(!r.ok)throw new Error(d.error||'Market history unavailable');
    candles=d.candles||[];
    candleSeries.setData(candles);
    if(candles.length){price=candles[candles.length-1].close;$('market-price').textContent=price.toFixed(5);$('chart-empty').classList.add('hidden');if(priceLine)candleSeries.removePriceLine(priceLine);priceLine=candleSeries.createPriceLine({price,color:'#2560E0',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:'MID'});tvChart.timeScale().fitContent()}
    $('market-symbol').textContent=marketSymbol;
    $('updated').textContent='Historical candles · '+new Date(d.updatedAt).toLocaleTimeString();
    $('price-source').textContent='Twelve Data · Historical mid-price';
  }catch(e){candles=[];$('market-price').textContent='—';$('chart-empty').classList.remove('hidden');$('updated').textContent=e.message}
}
function connectMarketSocket(){
  if(marketSocket)marketSocket.close();
  try{
    const wsUrl=API_BASE.replace(/^https:/,'wss:').replace(/^http:/,'ws:')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);
    marketSocket=new WebSocket(wsUrl);
    marketSocket.onopen=()=>setFeedState('CONNECTING','WebSocket connected · waiting for quote');
    marketSocket.onmessage=event=>{
      let msg;try{msg=JSON.parse(event.data)}catch{return}
      if(msg.type==='status'){setFeedState(msg.status||'DISCONNECTED');return}
      if(msg.type==='quote'&&msg.quote?.symbol===marketSymbol){
        const q=msg.quote,step=intervalSeconds[marketInterval]||60,t=Math.floor(q.timestamp/step)*step;
        price=Number(q.price);$('market-price').textContent=price.toFixed(5);$('market-symbol').textContent=marketSymbol;
        $('price-source').textContent='Twelve Data · Mid-price · '+new Date(q.timestamp*1000).toLocaleTimeString();
        $('updated').textContent='Last quote '+new Date(q.timestamp*1000).toLocaleTimeString();
        if(candles.length){
          const last=candles[candles.length-1];
          if(t===last.time){const next={...last,high:Math.max(last.high,price),low:Math.min(last.low,price),close:price};candles[candles.length-1]=next;candleSeries.update(next)}
          else if(t>last.time){const next={time:t,open:last.close,high:Math.max(last.close,price),low:Math.min(last.close,price),close:price};candles.push(next);candleSeries.update(next)}
        }
        setFeedState('CONNECTED','Twelve Data · Mid-price');
      }
    };
    marketSocket.onerror=()=>setFeedState('DISCONNECTED','WebSocket connection failed');
    marketSocket.onclose=()=>setFeedState('DISCONNECTED','Feed disconnected · reconnecting');
  }catch(e){setFeedState('DISCONNECTED','WebSocket unavailable')}
}
async function refreshMarket(){await loadMarketStatus();await loadCandles();connectMarketSocket()}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;refreshMarket()};
$('timeframe-select').onchange=()=>{marketInterval=$('timeframe-select').value;loadCandles()};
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
$('theme-toggle').onclick=()=>{light=!light;document.body.classList.toggle('light',light);$('theme-toggle').classList.toggle('on',!light);$('theme-toggle').setAttribute('aria-pressed',String(!light));drawChart()};
window.addEventListener('resize',()=>tvChart?.applyOptions({}));
initChart();setAccountMode('demo');refreshMarket();setInterval(loadMarketStatus,15000);
await supabase.auth.getSession().then(({data})=>showSession(data.session));
supabase.auth.onAuthStateChange((_e,s)=>{if(s!==session)showSession(s)});
