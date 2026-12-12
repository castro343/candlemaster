import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import {SUPABASE_URL,SUPABASE_KEY,API_BASE} from './config.js?v=auth-fix-20261211';
const supabase=createClient(SUPABASE_URL,SUPABASE_KEY),$=id=>document.getElementById(id);
let session=null,walletUsd=100000,side='buy',accountMode='demo',marketSymbol='EUR/USD',marketInterval='1m',price=null,lastQuoteAt=0,displayCurrency=localStorage.getItem('candlemaster_currency')==='KES'?'KES':'USD',kesPerUsd=null,quoteSocket=null,quoteRetry=null,chart=null,candleSeries=null,lastCandle=null,chartData=[];
const money=n=>{const v=Number(n||0)*(displayCurrency==='KES'?(kesPerUsd||1):1);return(displayCurrency==='KES'?'KSh ':'$')+v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})};
const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let refreshInFlight=null;
async function getValidSession(forceRefresh=false){
  const current=await supabase.auth.getSession();
  if(current.error) throw current.error;
  let active=current.data.session||session;
  if(!active) throw Error('Please sign in first.');
  const expiring=!active.expires_at||active.expires_at*1000<Date.now()+45000;
  if(forceRefresh||expiring){
    if(!refreshInFlight){
      refreshInFlight=supabase.auth.refreshSession({refresh_token:active.refresh_token})
        .then(({data,error})=>{if(error)throw error;if(!data.session)throw Error('No refreshed session was returned.');session=data.session;return session})
        .finally(()=>{refreshInFlight=null});
    }
    active=await refreshInFlight;
  }
  session=active;
  return active;
}
async function api(path,options={}){
  let active=await getValidSession();
  const send=token=>fetch(API_BASE+path,{...options,headers:{'Content-Type':'application/json',...(options.headers||{}),Authorization:'Bearer '+token}});
  let response=await send(active.access_token);
  if(response.status===401){
    active=await getValidSession(true);
    response=await send(active.access_token);
  }
  let data={};try{data=await response.json()}catch{}
  if(response.status===401)throw Error(data.error||'Your session is no longer valid. Please sign out and sign in again.');
  if(!response.ok)throw Error(data.error||'Trading service could not complete the request.');
  return data;
}
supabase.auth.onAuthStateChange((event,nextSession)=>{if(nextSession)session=nextSession;else if(event==='SIGNED_OUT')session=null});
function minStakeUsd(){return kesPerUsd?300/kesPerUsd:3}
function maxStakeUsd(){return kesPerUsd?100000/kesPerUsd:100000}
function amountUsdFromField(){const n=Number($('amount').value)||0;return displayCurrency==='KES'?(kesPerUsd?n/kesPerUsd:0):n}
function setAmountUsd(n){const min=minStakeUsd(),max=maxStakeUsd();n=Math.max(min,Math.min(max,Number(n)||min));const shown=displayCurrency==='KES'?n*(kesPerUsd||1):n;$('amount').value=String(Math.round(shown*100)/100);$('stake').textContent=money(n)}
function refreshCurrencyLabels(){
 const prefix=$('amount-prefix'),amount=$('amount'),note=$('currency-rate-note');
 if(prefix)prefix.textContent=displayCurrency==='KES'?'KSh':'$';
 if(amount){amount.min=String(displayCurrency==='KES'?300:minStakeUsd());amount.max=String(displayCurrency==='KES'?100000:maxStakeUsd());}
 if(note)note.textContent=kesPerUsd?'Indicative USD/KES rate: 1 USD = '+kesPerUsd.toFixed(2)+' KES.':'USD/KES rate unavailable; USD display remains available.';
 document.querySelectorAll('[data-amount]').forEach(b=>b.textContent=money(Number(b.dataset.amount)));
}
async function loadExchangeRate(){try{const r=await fetch('https://open.er-api.com/v6/latest/USD',{cache:'no-store'}),d=await r.json();if(d.result==='success'&&Number(d.rates?.KES)>0){const usd=amountUsdFromField();kesPerUsd=Number(d.rates.KES);refreshCurrencyLabels();setAmountUsd(usd);$('wallet').textContent=money(walletUsd);renderWallet();if(session)refreshPositions()}}catch{$('currency-rate-note').textContent='Exchange rate unavailable; USD display is still available.'}}
function syncTradeButton(){const b=$('trade-submit');if(!b)return;if(accountMode==='live'){b.disabled=false;b.textContent='DEPOSIT TO TRADE';return}if(!session){b.disabled=false;b.textContent='LOGIN TO TRADE';return}b.disabled=false;b.textContent='OPEN DEMO POSITION'}
function setFeedState(s,d){$('feed-state').textContent=s;$('chart-connection').textContent=d||s;$('market-status').innerHTML=accountMode==='live'?'<i></i> LIVE QUOTE · REFERENCE':'<i></i> MARKET FEED · REFERENCE';syncTradeButton()}
async function loadCandles(){const r=await fetch(API_BASE+'/api/market/candles?symbol='+encodeURIComponent(marketSymbol)+'&interval='+encodeURIComponent(marketInterval)+'&limit=250',{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error||'Candle history unavailable.');return d.candles||[]}
async function loadCandlestickChart(){
 const mount=$('tv-chart-container');if(!mount)return;
 if(mount._chartResizeObserver){mount._chartResizeObserver.disconnect();mount._chartResizeObserver=null;}
 if(chart){try{chart.remove()}catch{}}
 chart=null;candleSeries=null;lastCandle=null;chartData=[];
 mount.innerHTML='';
 $('market-symbol').textContent=marketSymbol;$('order-asset').textContent=marketSymbol;$('order-price').textContent='—';
 $('chart-connection').textContent='Loading live candlesticks…';
 $('chart-disclaimer').textContent='Live price feed · Twelve Data · Candlestick history';
 $('updated').textContent='Loading candle history…';
 if(!window.LightweightCharts?.createChart){
  $('chart-connection').textContent='Chart library unavailable';
  $('chart-disclaimer').textContent='The live chart could not load. Refresh the page to try again.';
  return;
 }
 try{
  const history=await loadCandles();
  const candles=(history||[]).map(c=>({time:Number(c.time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)}))
   .filter(c=>Number.isFinite(c.time)&&[c.open,c.high,c.low,c.close].every(Number.isFinite))
   .sort((a,b)=>a.time-b.time)
   .filter((c,i,a)=>i===0||c.time>a[i-1].time);
  const isMobile=window.matchMedia('(max-width: 650px)').matches;
  chart=LightweightCharts.createChart(mount,{
   width:mount.clientWidth||600,height:mount.clientHeight||360,
   layout:{background:{type:'solid',color:'#0B101B'},textColor:'#929BAA',fontFamily:'Inter, Arial, sans-serif',fontSize:isMobile?10:12},
   grid:{vertLines:{color:'rgba(120,135,155,0.10)'},horzLines:{color:'rgba(120,135,155,0.10)'}},
   rightPriceScale:{visible:true,borderColor:'#293344',scaleMargins:{top:0.08,bottom:0.08},minimumWidth:isMobile?66:78},
   timeScale:{visible:true,borderColor:'#293344',timeVisible:true,secondsVisible:false,rightOffset:3,barSpacing:isMobile?9:10,minBarSpacing:3},
   crosshair:{mode:LightweightCharts.CrosshairMode?.Normal??0,vertLine:{color:'#64748b',width:1,style:2,labelBackgroundColor:'#26364f'},horzLine:{color:'#64748b',width:1,style:2,labelBackgroundColor:'#26364f'}},
   handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},
   handleScale:{axisPressedMouseMove:true,mouseWheel:true,pinch:true}
  });
  candleSeries=chart.addCandlestickSeries({
   upColor:'#22C55E',downColor:'#EF4444',borderUpColor:'#22C55E',borderDownColor:'#EF4444',
   wickUpColor:'#22C55E',wickDownColor:'#EF4444',
   lastValueVisible:true,priceLineVisible:true,priceLineColor:'#EF5350',priceLineWidth:1,
   priceLineStyle:LightweightCharts.LineStyle?.Dashed??2
  });
  if(candles.length){chartData=candles;candleSeries.setData(candles);lastCandle={...candles[candles.length-1]};chart.timeScale().fitContent();}
  const resizeObserver=new ResizeObserver(entries=>{
   const box=entries[0]?.contentRect;if(box&&chart)chart.applyOptions({width:Math.floor(box.width),height:Math.floor(box.height)});
  });
  resizeObserver.observe(mount);
  mount._chartResizeObserver=resizeObserver;
  $('chart-connection').textContent='LIVE CANDLES · '+marketSymbol;
  $('updated').textContent='History updated · '+new Date(history.updatedAt||Date.now()).toLocaleTimeString();
  if(!candles.length)$('chart-connection').textContent='Waiting for first candle…';
 }catch(error){
  console.error('Candlestick chart:',error);
  $('chart-connection').textContent='Candle history unavailable';
  $('chart-disclaimer').textContent=error.message||'Market candle history is temporarily unavailable.';
 }
}
function updateLiveCandle(quote){
 if(!candleSeries||!chart||!quote)return;
 const seconds=({'1m':60,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400})[marketInterval]||60;
 const stamp=Number(quote.timestamp)||Math.floor(Date.now()/1000);
 const bucket=Math.floor(stamp/seconds)*seconds;
 const nextPrice=Number(quote.price);
 if(!Number.isFinite(nextPrice)||!Number.isFinite(bucket))return;
 try{
  if(!lastCandle){
   lastCandle={time:bucket,open:nextPrice,high:nextPrice,low:nextPrice,close:nextPrice};
  }else if(bucket<lastCandle.time){return;}
  else if(bucket===lastCandle.time){
   lastCandle={...lastCandle,high:Math.max(lastCandle.high,nextPrice),low:Math.min(lastCandle.low,nextPrice),close:nextPrice};
  }else{
   lastCandle={time:bucket,open:lastCandle.close,high:Math.max(lastCandle.close,nextPrice),low:Math.min(lastCandle.close,nextPrice),close:nextPrice};
  }
  candleSeries.update(lastCandle);
 }catch(error){console.warn('Live candle update skipped:',error)}
}
function connectQuoteStream(){if(quoteRetry)clearTimeout(quoteRetry);if(quoteSocket){const old=quoteSocket;quoteSocket=null;old.close()}const url=API_BASE.replace(/^http/,'ws')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);try{quoteSocket=new WebSocket(url);quoteSocket.onopen=()=>setFeedState('CONNECTING','Connected to live quote gateway…');quoteSocket.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.type==='status')setFeedState(m.connected?'LIVE':'WAITING',m.connected?'Live market quotes connected':'Waiting for fresh quote');if(m.type==='quote'&&m.quote?.symbol===marketSymbol){const q=m.quote;price=Number(q.price);lastQuoteAt=Date.now();$('market-price').textContent=price.toFixed(5);$('order-price').textContent=price.toFixed(5);$('price-source').textContent='Twelve Data live quote · mid-price';$('updated').textContent='Live quote · '+new Date(q.timestamp*1000).toLocaleTimeString();updateLiveCandle(q);setFeedState('LIVE','Live quotes · 5-second demo settlement')}};quoteSocket.onerror=()=>setFeedState('RECONNECTING','Quote feed reconnecting…');quoteSocket.onclose=()=>{quoteSocket=null;setFeedState('RECONNECTING','Quote feed disconnected · retrying');quoteRetry=setTimeout(connectQuoteStream,4000)}}catch{setFeedState('UNAVAILABLE','Could not open live quote stream')}}
function loadMarket(){price=null;lastQuoteAt=0;syncTradeButton();loadCandlestickChart();connectQuoteStream()}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;loadMarket()};
$('timeframe-select').onchange=()=>{marketInterval=$('timeframe-select').value;loadCandlestickChart()};
$('chart-fullscreen').onclick=async()=>{const el=$('tv-chart-container').parentElement;if(!document.fullscreenElement)await el.requestFullscreen?.();else await document.exitFullscreen?.()};
function renderWallet(){const live=accountMode==='live';$('wallet').textContent=money(live?0:walletUsd);const label=document.querySelector('.balance-card-head>small');if(label)label.textContent='ACCOUNT BALANCE';const sub=document.querySelector('.header-balance-note');if(sub)sub.textContent=live?'Live balance':'Available balance';const note=$('currency-rate-note');if(note)note.textContent=kesPerUsd?'Indicative USD/KES rate: 1 USD = '+kesPerUsd.toFixed(2)+' KES.':'USD/KES rate unavailable.'}
async function loadWallet(){const d=await api('/api/me');walletUsd=Number(d.virtualWallet.balance_usd);renderWallet()}
async function refreshPositions(){const p=$('positions-preview');if(!p||!session)return;try{const d=await api('/api/trades'),open=(d.trades||[]).filter(t=>t.status==='open');p.innerHTML=open.length?'<div class="positions-heading">OPEN POSITIONS <span>'+open.length+'</span></div>'+open.map(t=>'<article class="position-card"><div class="position-top"><b>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+'</b><strong class="'+(Number(t.floating_pnl_usd)>=0?'pnl-positive':'pnl-negative')+'">'+money(t.floating_pnl_usd)+'</strong></div><div class="position-meta"><span>Stake '+money(t.stake_usd)+'</span><span>Entry '+Number(t.entry_price).toFixed(5)+'</span><span>Now '+Number(t.current_price).toFixed(5)+'</span></div></article>').join(''):'<div class="positions-empty">No open demo positions.</div>'}catch(e){p.innerHTML='<div class="positions-empty">'+safe(e.message)+'</div>'}}
async function refreshHistory(){const el=$('history-list');if(!el||!session)return;const d=await api('/api/trades');el.innerHTML=(d.trades||[]).length?d.trades.map(t=>{const pnl=Number(t.virtual_pnl_usd||0);return '<div class="history-row"><span>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+' · '+money(t.stake_usd)+'<small>'+safe(t.status.toUpperCase())+' · '+new Date(t.created_at).toLocaleString()+'</small></span><b class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+(pnl>0?'+':'')+money(pnl)+'</b></div>'}).join(''):'No orders yet.'}
async function showSession(s){session=s;$('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout').classList.toggle('hidden',!s);if(s){$('drawer-name').textContent=s.user.user_metadata?.display_name||s.user.email.split('@')[0];$('drawer-email').textContent=s.user.email;try{await loadWallet();await refreshPositions()}catch(e){$('trade-message').textContent=e.message}$('auth').classList.add('hidden')}else{$('drawer-name').textContent='Guest account';$('drawer-email').textContent='Sign in to access your account';walletUsd=100000;renderWallet();if($('positions-preview'))$('positions-preview').innerHTML=''}syncTradeButton()}
function authOpen(){$('auth').classList.remove('hidden');$('auth-title').textContent='Welcome back';$('email').focus()}
$('open-login').onclick=authOpen;$('open-register').onclick=authOpen;$('close-auth').onclick=()=>$('auth').classList.add('hidden');$('auth').onclick=e=>{if(e.target===$('auth'))$('auth').classList.add('hidden')};
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-message').textContent='Signing in…';const {data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error){$('auth-message').textContent=error.message;return}await showSession(data.session)};
$('signup').onclick=async()=>{const email=$('email').value.trim(),password=$('password').value;if(!email||password.length<6){$('auth-message').textContent='Enter a valid email and password of at least 6 characters.';return}const {data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:$('display-name').value.trim()}}});$('auth-message').textContent=error?error.message:'Account created. Sign in to continue.';if(data.session)await showSession(data.session)};
$('logout').onclick=async()=>{await supabase.auth.signOut();session=null;await showSession(null)};
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('buy').setAttribute('aria-pressed',String(v==='buy'));$('sell').setAttribute('aria-pressed',String(v==='sell'));$('direction').textContent=v.toUpperCase();$('direction').classList.toggle('sell',v==='sell')}
$('buy').onclick=()=>{setSide('buy');executeTrade('buy')};$('sell').onclick=()=>{setSide('sell');executeTrade('sell')};
$('amount').oninput=()=>$('stake').textContent=money(amountUsdFromField());
$('currency-select').value=displayCurrency;
$('currency-select').onchange=()=>{const usd=amountUsdFromField(),next=$('currency-select').value;if(next==='KES'&&!kesPerUsd){$('currency-select').value='USD';$('trade-message').textContent='KES exchange rate is not loaded yet.';return}displayCurrency=next;localStorage.setItem('candlemaster_currency',next);setAmountUsd(usd);refreshCurrencyLabels();renderWallet();if(session)refreshPositions()};
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountUsd(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountUsd(amountUsdFromField()-(displayCurrency==='KES'?100/(kesPerUsd||1):100));$('amount-plus').onclick=()=>setAmountUsd(amountUsdFromField()+(displayCurrency==='KES'?100/(kesPerUsd||1):100));$('amount-min').onclick=()=>setAmountUsd(minStakeUsd());$('amount-max').onclick=()=>setAmountUsd(maxStakeUsd());
function ensureTradeModal(){let m=$('trade-result-modal');if(m)return m;m=document.createElement('div');m.id='trade-result-modal';m.className='trade-result-modal hidden';m.innerHTML='<div class="trade-result-card"><div class="trade-result-kicker">CANDLEMASTER · ORDER RESULT</div><h2 id="trade-result-title">MARKET TRADE EXECUTED</h2><p id="trade-result-detail"></p><div class="trade-countdown"><strong id="trade-countdown">5</strong><span>SECONDS REMAINING</span></div><div class="trade-progress"><i id="trade-progress-fill"></i></div><div id="trade-result-outcome" class="trade-result-outcome">Waiting for market result…</div><button id="trade-result-close" class="submit-trade hidden">CONTINUE</button></div>';document.body.appendChild(m);$('trade-result-close').onclick=()=>m.classList.add('hidden');return m}
async function countdown(){const start=Date.now();while(Date.now()-start<5000){const remain=5000-(Date.now()-start);$('trade-countdown').textContent=Math.ceil(remain/1000);$('trade-progress-fill').style.width=((5000-remain)/50)+'%';await wait(80)}$('trade-countdown').textContent='0';$('trade-progress-fill').style.width='100%'}
async function executeTrade(requestedSide=side){side=requestedSide;setSide(side);if(accountMode==='live'){ $('trade-message').textContent='Your live balance is '+money(0)+'. Deposit to proceed. Live order execution and deposits are not connected yet.';showLiveDepositModal('Your live balance is '+money(0)+'. Deposit to proceed.');return}if(!session){authOpen();return}const amount=amountUsdFromField();if(!Number.isFinite(amount)||amount<minStakeUsd()||amount>maxStakeUsd()){$('trade-message').textContent='Choose an amount between '+money(minStakeUsd())+' and '+money(maxStakeUsd())+' (KES equivalent).';return}try{const opened=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});try{await loadWallet()}catch{}const modal=ensureTradeModal();modal.classList.remove('hidden');$('trade-result-title').textContent='SIMULATED ORDER ACCEPTED';$('trade-result-detail').textContent=side.toUpperCase()+' · '+marketSymbol+' · Stake '+money(amount);$('trade-result-outcome').textContent='Smart Rewards calculating your simulated reward…';$('trade-result-close').classList.add('hidden');$('trade-progress-fill').style.width='0%';const settlementPromise=api('/api/trades/'+encodeURIComponent(opened.trade.id)+'/settle',{method:'POST',body:JSON.stringify({})}).then(data=>({data})).catch(error=>({error}));await countdown();const settlement=await settlementPromise;if(settlement.error)throw settlement.error;const closed=settlement.data;const pnl=Number(closed.trade.virtual_pnl_usd||0);await loadWallet();await refreshPositions();if($('history-list'))await refreshHistory();$('trade-result-title').textContent='SMART REWARD RESULT';$('trade-result-detail').textContent=side.toUpperCase()+' · '+marketSymbol+' · Simulated reward';$('trade-result-outcome').textContent='SIMULATED PROFIT +'+money(pnl)+' · '+Number(settlement.data.rewardRate||0).toFixed(2)+'% REWARD'+(settlement.data.bonusAwarded?' · BONUS REWARD!':'');$('trade-result-outcome').className='trade-result-outcome pnl-positive';$('trade-result-close').classList.remove('hidden');$('trade-message').textContent='Smart Rewards settled your demo trade after five seconds.'}catch(e){$('trade-message').textContent=e.message;const m=$('trade-result-modal');if(m&&!m.classList.contains('hidden')){$('trade-result-title').textContent='TRADE NEEDS ATTENTION';$('trade-result-outcome').textContent=e.message;$('trade-result-close').classList.remove('hidden')}await refreshPositions()}finally{syncTradeButton()}}

function showDrawer(open){$('drawer').classList.toggle('open',open);$('drawer-backdrop').classList.toggle('hidden',!open)}
$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);
function showLiveDepositModal(message='Your live account balance is '+money(0)+'. Deposit to proceed.'){
 let modal=$('live-deposit-modal');
 if(!modal){modal=document.createElement('div');modal.id='live-deposit-modal';modal.className='live-deposit-modal';modal.innerHTML='<section class="live-deposit-card" role="dialog" aria-modal="true" aria-labelledby="live-deposit-title"><div class="live-deposit-kicker">CANDLEMASTER · LIVE ACCOUNT</div><h2 id="live-deposit-title">Your live account is not funded</h2><p id="live-deposit-message"></p><div class="live-zero-balance"><small>AVAILABLE LIVE BALANCE</small><strong id="live-zero-value">$0.00</strong></div><p class="live-deposit-note">Deposits and real-money order execution are not connected yet. No payment will be collected here.</p><div class="live-deposit-actions"><button type="button" id="live-deposit-cancel">CANCEL</button><button type="button" id="live-deposit-continue">DEPOSIT</button></div></section>';document.body.appendChild(modal);$('live-deposit-cancel').onclick=()=>modal.classList.add('hidden');$('live-deposit-continue').onclick=()=>{modal.classList.add('hidden');openPage('deposit')};modal.addEventListener('click',e=>{if(e.target===modal)modal.classList.add('hidden')})}
 $('live-deposit-message').textContent=message;$('live-zero-value').textContent=money(0);modal.classList.remove('hidden');
}
function setAccountMode(m){const previous=accountMode;accountMode=m;const live=m==='live';$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE':'DEMO';$('account-description').textContent='Market access and account activity.';$('market-status').classList.toggle('live-unavailable',live);$('market-status').textContent=live?'Live account':'Demo account';renderWallet();syncTradeButton();if(live&&previous!=='live')showLiveDepositModal('Your live account balance is '+money(0)+'. Make a deposit to proceed.');}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');
const pages={profile:['Profile','Account details and preferences.'],deposit:['Deposit','Funding options and account availability.'],withdraw:['Withdrawals','Withdrawal availability.'],history:['Trade history','Review your previous orders and results.'],referrals:['Referrals','Referral programme information.'],support:['Support','Help and account assistance.'],bonus:['Promotions','Available offers and programme status.'],'how-to-trade':['Trading guide','Order types, position sizing and platform basics.']};
function pageContent(id){
 if(id==='profile')return session?'<div class="info-grid"><article class="info-card"><small>DISPLAY NAME</small><strong>'+safe(session.user.user_metadata?.display_name||'Member')+'</strong></article><article class="info-card"><small>EMAIL ADDRESS</small><strong>'+safe(session.user.email)+'</strong></article><article class="info-card"><small>ACCOUNT BALANCE</small><strong>'+money(accountMode==='live'?0:walletUsd)+'</strong></article></div>':'<div class="status-note">Sign in to view your account details.</div>';
 if(id==='history')return '<div id="history-list" class="page-copy">Loading trade history…</div>';
 if(id==='deposit')return '<div class="page-copy"><h3>Live account funding</h3><p>Available live balance: <strong>'+money(0)+'</strong>.</p><p>Deposit processing is not currently available. No payment details are collected on this page.</p></div>';
 if(id==='withdraw')return '<div class="page-copy"><h3>Withdrawals unavailable</h3><p>Withdrawals are not enabled. Simulated practice balances have no cash value and cannot be withdrawn.</p></div>';
 if(id==='referrals')return '<div class="page-copy"><h3>Referral programme</h3><p>Referral tracking is not currently available.</p></div>';
 if(id==='support')return '<div class="page-copy"><h3>Account support</h3><p>Support messaging is not connected in this release.</p></div>';
 if(id==='bonus')return '<div class="page-copy"><h3>Promotions</h3><p>There are no active promotions on this account.</p></div>';
 if(id==='how-to-trade')return '<div class="page-copy"><h3>Order workflow</h3><p>Select an instrument and timeframe, choose BUY or SELL, then enter a stake within the displayed limits. Demo orders settle after five seconds using the existing simulated reward engine.</p><p>Market prices are reference data. Live-money order execution is not enabled.</p></div>';
 return '<div class="status-note">This section is not available.</div>';
}
async function openPage(id){
 if(!pages[id])return;
 showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');
 $('subpage-title').textContent=pages[id][0];$('subpage-description').textContent=pages[id][1];$('subpage-content').innerHTML=pageContent(id);
 document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===id));
 document.querySelectorAll('[data-home]').forEach(b=>b.classList.remove('active'));
 if(id==='history'){if(!session)$('history-list').textContent='Sign in to view trade history.';else try{await refreshHistory()}catch(e){$('history-list').textContent=e.message}}
}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
$('back-home').onclick=()=>{$('subpage').classList.remove('active');$('home-page').classList.add('active');document.querySelectorAll('[data-page]').forEach(b=>b.classList.remove('active'));document.querySelectorAll('[data-home]').forEach(b=>b.classList.add('active'));};document.querySelectorAll('[data-home]').forEach(b=>b.addEventListener('click',e=>{e.preventDefault();$('back-home').click()}));
$('theme-toggle').onclick=()=>{document.body.classList.toggle('light');$('theme-toggle').classList.toggle('on')};
setAccountMode('demo');setSide('buy');refreshCurrencyLabels();renderWallet();loadExchangeRate();loadMarket();supabase.auth.getSession().then(({data})=>showSession(data.session)).catch(()=>showSession(null));supabase.auth.onAuthStateChange((_e,s)=>{session=s;queueMicrotask(()=>showSession(s))});window.setInterval(()=>{syncTradeButton();if(session&&$('home-page').classList.contains('active'))refreshPositions()},5000);
