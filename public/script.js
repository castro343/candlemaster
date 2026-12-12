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
function setFeedState(s,d){$('feed-state').textContent=s;$('chart-connection').textContent=d||s;$('market-status').textContent=s;const status=$('header-market-status');const label=s==='LIVE'?'LIVE':s==='DELAYED'?'DELAYED':s==='MARKET CLOSED'?'MARKET CLOSED':s==='UNAVAILABLE'?'UNAVAILABLE':'CONNECTING';status.className='market-indicator '+(s==='LIVE'?'status-live':s==='DELAYED'?'status-delayed':s==='MARKET CLOSED'?'status-closed':s==='UNAVAILABLE'?'status-unavailable':'status-connecting');status.innerHTML='<i></i><b>'+label+'</b>';syncTradeButton()}
async function loadCandles(){const r=await fetch(API_BASE+'/api/market/candles?symbol='+encodeURIComponent(marketSymbol)+'&interval='+encodeURIComponent(marketInterval)+'&limit=250',{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error||'Candle history unavailable.');return d.candles||[]}
let chartResizeObserver=null,chartLoadToken=0;
function drawCandlestickChart(){
 const canvas=$('market-canvas');if(!canvas)return;
 const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
 const dpr=Math.min(window.devicePixelRatio||1,2),pixelWidth=Math.floor(rect.width*dpr),pixelHeight=Math.floor(rect.height*dpr);
 if(canvas.width!==pixelWidth||canvas.height!==pixelHeight){canvas.width=pixelWidth;canvas.height=pixelHeight}
 const ctx=canvas.getContext('2d');if(!ctx)return;
 ctx.setTransform(dpr,0,0,dpr,0,0);
 const w=rect.width,h=rect.height,left=10,right=72,top=16,bottom=30;
 const plotW=Math.max(20,w-left-right),plotH=Math.max(20,h-top-bottom);
 const visible=chartData.slice(-64);if(!visible.length)return;
 const rawLow=Math.min(...visible.map(c=>c.low)),rawHigh=Math.max(...visible.map(c=>c.high));
 const precision=marketSymbol.includes('JPY')?3:5;
 const current=Number.isFinite(price)?price:visible[visible.length-1].close;
 const pad=Math.max((rawHigh-rawLow)*.12,current*.00012);
 const min=rawLow-pad,max=rawHigh+pad,range=max-min||1;
 const y=v=>top+(max-v)/range*plotH;
 ctx.clearRect(0,0,w,h);ctx.fillStyle='#0b1220';ctx.fillRect(0,0,w,h);
 ctx.font='10px system-ui,Arial,sans-serif';ctx.lineWidth=1;ctx.strokeStyle='#202c3c';ctx.fillStyle='#8291a5';
 for(let i=0;i<=4;i++){const yy=top+plotH*i/4;ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(left+plotW,yy);ctx.stroke();ctx.fillText((max-range*i/4).toFixed(precision),left+plotW+7,yy+3)}
 const slot=plotW/visible.length,bodyW=Math.max(2,Math.min(12,slot*.66));
 visible.forEach((c,i)=>{
  const x=left+i*slot+slot/2,up=c.close>=c.open,color=up?'#16c784':'#ea3943';
  ctx.strokeStyle=color;ctx.lineWidth=Math.max(1,Math.min(2,slot*.15));
  ctx.beginPath();ctx.moveTo(x,y(c.high));ctx.lineTo(x,y(c.low));ctx.stroke();
  const bodyTop=Math.min(y(c.open),y(c.close)),bodyHeight=Math.max(1.5,Math.abs(y(c.open)-y(c.close)));
  ctx.fillStyle=color;ctx.fillRect(x-bodyW/2,bodyTop,bodyW,bodyHeight);
 });
 const currentY=y(current);
 ctx.save();ctx.setLineDash([4,4]);ctx.strokeStyle='#93a4b8';ctx.beginPath();ctx.moveTo(left,currentY);ctx.lineTo(left+plotW,currentY);ctx.stroke();ctx.restore();
 ctx.fillStyle='#cbd5e1';const labelCount=Math.min(5,visible.length);
 for(let i=0;i<labelCount;i++){
  const index=Math.round(i*(visible.length-1)/Math.max(1,labelCount-1)),x=left+index*slot+slot/2;
  const date=new Date(visible[index].time*1000);
  const label=marketInterval==='1d'?date.toLocaleDateString('en-GB',{timeZone:'Africa/Nairobi',day:'2-digit',month:'short'}):date.toLocaleTimeString('en-GB',{timeZone:'Africa/Nairobi',hour:'2-digit',minute:'2-digit'});
  ctx.fillText(label,Math.max(left,Math.min(x-15,left+plotW-35)),h-9);
 }
}
async function loadCandlestickChart(){
 const mount=$('tv-chart-container');if(!mount)return;
 const token=++chartLoadToken;
 if(chartResizeObserver){chartResizeObserver.disconnect();chartResizeObserver=null}
 chartData=[];lastCandle=null;mount.innerHTML='<canvas id="market-canvas" role="img" aria-label="Forex candlestick chart"></canvas>';
 $('market-symbol').textContent=marketSymbol;$('order-asset').textContent=marketSymbol;$('order-price').textContent=price?price.toFixed(5):'—';
 $('chart-connection').textContent='Loading market candles…';$('chart-disclaimer').textContent='Historical OHLC and live market quotes from Twelve Data.';$('updated').textContent='Loading candle history…';
 try{
  const candles=await loadCandles();if(token!==chartLoadToken||!mount.isConnected)return;
  chartData=(Array.isArray(candles)?candles:[]).filter(c=>Number.isFinite(Number(c.time))&&[c.open,c.high,c.low,c.close].every(v=>Number.isFinite(Number(v)))).map(c=>({time:Number(c.time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)})).sort((a,b)=>a.time-b.time).slice(-500);
  lastCandle=chartData.length?{...chartData[chartData.length-1]}:null;
  drawCandlestickChart();
  if(typeof ResizeObserver!=='undefined'){
   chartResizeObserver=new ResizeObserver(()=>drawCandlestickChart());chartResizeObserver.observe(mount);
  }else window.addEventListener('resize',drawCandlestickChart);
  $('chart-connection').textContent=chartData.length?'MARKET CANDLES · '+marketSymbol+' · '+marketInterval:'No candle history available';
  $('updated').textContent=chartData.length?'Historical candles loaded · waiting for live market ticks':'No historical candles returned.';
  if(!chartData.length)$('chart-disclaimer').textContent='No historical candles are available yet. Check the market-data connection.';
 }catch(error){
  if(token!==chartLoadToken)return;
  $('chart-connection').textContent='Chart data unavailable';$('chart-disclaimer').textContent=error.message||'Could not load market candles.';$('updated').textContent='';
 }
}
function updateLiveCandle(quote){
 if(!Number.isFinite(Number(quote.price)))return;
 const seconds=({'1m':60,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400})[marketInterval]||60;
 const rawTimestamp=Number(quote.timestamp),timestamp=Number.isFinite(rawTimestamp)&&rawTimestamp>0?rawTimestamp:Math.floor(Date.now()/1000);
 const time=Math.floor(timestamp/seconds)*seconds,value=Number(quote.price);
 if(!Number.isFinite(value)||value<=0)return;
 if(!lastCandle){lastCandle={time,open:value,high:value,low:value,close:value};chartData.push(lastCandle)}
 else if(time<lastCandle.time)return;
 else if(time===lastCandle.time){lastCandle={...lastCandle,high:Math.max(lastCandle.high,value),low:Math.min(lastCandle.low,value),close:value};chartData[chartData.length-1]=lastCandle}
 else{lastCandle={time,open:lastCandle.close,high:Math.max(lastCandle.close,value),low:Math.min(lastCandle.close,value),close:value};chartData.push(lastCandle)}
 if(chartData.length>500)chartData=chartData.slice(-500);
 drawCandlestickChart();
 $('chart-connection').textContent='LIVE CANDLE · '+marketSymbol+' · '+marketInterval;
 $('updated').textContent='Live market tick · '+new Date(timestamp*1000).toLocaleTimeString('en-GB',{timeZone:'Africa/Nairobi'});
}
function connectQuoteStream(){if(quoteRetry)clearTimeout(quoteRetry);if(quoteSocket){const old=quoteSocket;quoteSocket=null;old.close()}const url=API_BASE.replace(/^http/,'ws')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);try{quoteSocket=new WebSocket(url);quoteSocket.onopen=()=>setFeedState('CONNECTING','Connected to live quote gateway…');quoteSocket.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.type==='status'){if(m.status==='MARKET CLOSED')setFeedState('MARKET CLOSED','Forex market closed · showing the latest available candles');else if(m.connected)setFeedState('CONNECTING','Connected to market feed · waiting for next tick');else setFeedState('UNAVAILABLE',m.lastError||'Waiting for a fresh provider quote')}if(m.type==='quote'&&m.quote?.symbol===marketSymbol){const q=m.quote;price=Number(q.price);lastQuoteAt=Date.now();$('market-price').textContent=price.toFixed(5);$('header-market-price').textContent=price.toFixed(5);$('header-market-symbol').textContent=marketSymbol;$('order-price').textContent=price.toFixed(5);$('price-source').textContent='Twelve Data live quote · mid-price';$('updated').textContent='Live quote · '+new Date(q.timestamp*1000).toLocaleTimeString();updateLiveCandle(q);const quoteTimestamp=Number(q.timestamp);const quoteAge=Number.isFinite(quoteTimestamp)?Date.now()-quoteTimestamp*1000:Infinity;setFeedState(quoteAge>30000?'DELAYED':'LIVE',quoteAge>30000?'Delayed market quote':'Live quotes · 5-second demo settlement')}};quoteSocket.onerror=()=>setFeedState('RECONNECTING','Quote feed reconnecting…');quoteSocket.onclose=()=>{quoteSocket=null;setFeedState('RECONNECTING','Quote feed disconnected · retrying');quoteRetry=setTimeout(connectQuoteStream,4000)}}catch{setFeedState('UNAVAILABLE','Could not open live quote stream')}}
window.setInterval(()=>{if(lastQuoteAt&&Date.now()-lastQuoteAt>30000)setFeedState('DELAYED','Last market quote is more than 30 seconds old')},5000);
function loadMarket(){price=null;lastQuoteAt=0;syncTradeButton();loadCandlestickChart();connectQuoteStream()}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;$('header-market-price').textContent='—';$('header-market-symbol').textContent=marketSymbol;loadMarket()};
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
$('currency-select').value=displayCurrency;refreshCurrencyLabels();
$('currency-select').onchange=()=>{const usd=amountUsdFromField(),next=$('currency-select').value;if(next==='KES'&&!kesPerUsd){$('currency-select').value='USD';$('trade-message').textContent='KES exchange rate is not loaded yet.';return}displayCurrency=next;localStorage.setItem('candlemaster_currency',next);setAmountUsd(usd);refreshCurrencyLabels();renderWallet();if(session)refreshPositions()};
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountUsd(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountUsd(amountUsdFromField()-(displayCurrency==='KES'?100/(kesPerUsd||1):100));$('amount-plus').onclick=()=>setAmountUsd(amountUsdFromField()+(displayCurrency==='KES'?100/(kesPerUsd||1):100));$('amount-min').onclick=()=>setAmountUsd(minStakeUsd());$('amount-max').onclick=()=>setAmountUsd(maxStakeUsd());
function ensureTradeModal(){let m=$('trade-result-modal');if(m)return m;m=document.createElement('div');m.id='trade-result-modal';m.className='trade-result-modal hidden';m.innerHTML='<div class="trade-result-card"><div class="trade-result-kicker">CANDLEMASTER.ORDERRESULT</div><h2 id="trade-result-title">ORDER ACCEPTED</h2><p id="trade-result-detail"></p><div class="trade-loading-track" aria-hidden="true"><i></i></div><div id="trade-result-outcome" class="trade-result-outcome"></div><button id="trade-result-close" class="submit-trade hidden">CONTINUE</button></div>';document.body.appendChild(m);$('trade-result-close').onclick=()=>m.classList.add('hidden');return m}
async function executeTrade(requestedSide=side){side=requestedSide;setSide(side);if(accountMode==='live'){ $('trade-message').textContent='Your live balance is '+money(0)+'. Deposit to proceed. Live order execution and deposits are not connected yet.';showLiveDepositModal('Your live balance is '+money(0)+'. Deposit to proceed.');return}if(!session){authOpen();return}if(!Number.isFinite(kesPerUsd)||kesPerUsd<=0){$('trade-message').textContent='Loading the USD/KES exchange rate. Please wait before placing a demo trade.';loadExchangeRate();return}const amount=amountUsdFromField();if(!Number.isFinite(amount)||amount<minStakeUsd()||amount>maxStakeUsd()){$('trade-message').textContent='Choose an amount between '+money(minStakeUsd())+' and '+money(maxStakeUsd())+' (KES equivalent).';return}try{const opened=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});try{await loadWallet()}catch{}const modal=ensureTradeModal();modal.classList.remove('hidden');$('trade-result-title').textContent='ORDER ACCEPTED';$('trade-result-detail').textContent=side.toUpperCase()+' · '+marketSymbol+' · Stake '+money(amount);$('trade-result-outcome').textContent='';$('trade-result-outcome').className='trade-result-outcome';$('trade-result-close').classList.add('hidden');const settlementPromise=api('/api/trades/'+encodeURIComponent(opened.trade.id)+'/settle',{method:'POST',body:JSON.stringify({})}).then(data=>({data})).catch(error=>({error}));await wait(5000);const settlement=await settlementPromise;if(settlement.error)throw settlement.error;const closed=settlement.data;const pnl=Number(closed.trade.virtual_pnl_usd||0);await loadWallet();await refreshPositions();if($('history-list'))await refreshHistory();$('trade-result-outcome').textContent='PROFIT +'+money(pnl)+' · '+Number(settlement.data.rewardRate||0).toFixed(2)+'% REWARD'+(settlement.data.bonusAwarded?' · BONUS REWARD!':'');$('trade-result-outcome').className='trade-result-outcome pnl-positive';$('trade-result-close').classList.remove('hidden');$('trade-message').textContent='Order result received.'}catch(e){$('trade-message').textContent=e.message;const m=$('trade-result-modal');if(m&&!m.classList.contains('hidden')){$('trade-result-title').textContent='TRADE NEEDS ATTENTION';$('trade-result-outcome').textContent=e.message;$('trade-result-close').classList.remove('hidden')}await refreshPositions()}finally{syncTradeButton()}}

function showDrawer(open){$('drawer').classList.toggle('open',open);$('drawer-backdrop').classList.toggle('hidden',!open)}
$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);
function showLiveDepositModal(message='Deposits are not available yet.') {
 let modal=$('live-deposit-modal');
 if(!modal){
  modal=document.createElement('div');
  modal.id='live-deposit-modal';
  modal.className='live-deposit-modal hidden';
  modal.innerHTML='<section class="live-deposit-card" role="dialog" aria-modal="true" aria-labelledby="live-deposit-title" aria-describedby="live-deposit-subtitle"><button type="button" class="live-deposit-close" id="live-deposit-close" aria-label="Close deposit popup">×</button><header class="live-deposit-header"><h2 id="live-deposit-title">Fund your account</h2><p id="live-deposit-subtitle">Make your first deposit and get up to 200% bonus!</p></header><section class="live-deposit-banner"><h3>🎁 Get up to 200% bonus on your first deposit</h3><p>The bigger your first deposit, the bigger your bonus.</p><div class="live-banner-facts live-bonus-tiers"><div><strong>50%</strong><small>KSh 500+</small></div><div><strong>100%</strong><small>KSh 1,000+</small></div><div><strong>200%</strong><small>KSh 5,000+</small></div></div><div class="live-banner-note">No bonus below KSh 500. Deposit KSh 500 or more to get a 50% bonus. <span>Promotion preview — bonus eligibility and fulfilment will be enabled with funding integration.</span></div></section><section class="live-deposit-amount-section"><label class="live-section-label" for="live-deposit-amount">AMOUNT (KES)</label><div class="live-deposit-amount-wrap"><span>KSh</span><input id="live-deposit-amount" type="number" inputmode="numeric" min="300" max="100000" step="1" value="300" aria-describedby="live-deposit-limits live-deposit-validation"></div><div class="live-deposit-quick" aria-label="Quick amount selection"><button type="button" data-live-amount="300" class="selected">300</button><button type="button" data-live-amount="500">500</button><button type="button" data-live-amount="1000">1,000</button><button type="button" data-live-amount="2000">2,000</button></div><div class="live-deposit-limits" id="live-deposit-limits">Minimum KSh 300 <span>·</span> Maximum KSh 100,000</div><p id="live-deposit-validation" class="live-deposit-validation" aria-live="polite"></p></section><section class="live-deposit-payment-section"><div class="live-section-label">PAY WITH</div><div class="live-payment-options"><button type="button" class="live-payment-option selected" data-live-method="M-Pesa" aria-pressed="true">M-Pesa</button><button type="button" class="live-payment-option" data-live-method="Crypto" aria-pressed="false">Crypto</button><button type="button" class="live-payment-option" data-live-method="Tigo Pesa" aria-pressed="false">Tigo Pesa</button><button type="button" class="live-payment-option" data-live-method="Airtel" aria-pressed="false">Airtel</button></div></section><div class="live-deposit-actions"><button type="button" id="live-deposit-continue" disabled aria-disabled="true">Add KES 300</button><button type="button" id="live-deposit-cancel">Maybe later</button></div></section><button type="button" class="live-deposit-support" id="live-deposit-support" aria-label="Open customer support" title="Customer support"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.4 8.4 0 0 1-4-.99L3 21l1.99-5.5A8.4 8.4 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3h.5a8.5 8.5 0 0 1 8 8v.5Z"/></svg></button>';
  document.body.appendChild(modal);
  const close=()=>{modal.classList.remove('is-visible');modal.classList.add('is-closing');const finish=()=>{modal.classList.add('hidden');modal.classList.remove('is-closing');document.body.style.overflow=modal.dataset.previousOverflow||'';if(modal.__returnFocus?.focus)modal.__returnFocus.focus()};modal.addEventListener('transitionend',function done(e){if(e.target===modal){modal.removeEventListener('transitionend',done);finish()}},{once:true});setTimeout(()=>{if(!modal.classList.contains('hidden'))finish()},260)};
  modal.__close=close;
  $('live-deposit-cancel').onclick=close;
  $('live-deposit-close').onclick=close;
  $('live-deposit-support').onclick=()=>{close();openPage('support')};
  modal.addEventListener('click',e=>{if(e.target===modal)close()});
  modal.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();return}if(e.key==='Tab'){const items=[...modal.querySelectorAll('button:not(:disabled),input:not(:disabled)')];if(!items.length)return;const first=items[0],last=items[items.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}});
  const amount=$('live-deposit-amount');
  let selectedFundingMethod='M-Pesa';const updateAmount=()=>{const value=Number(amount.value);const valid=Number.isFinite(value)&&value>=300&&value<=100000;$('live-deposit-validation').textContent=amount.value&&!valid?'Enter an amount between KSh 300 and KSh 100,000.':'';$('live-deposit-continue').textContent='Deposit KSh '+(valid?value.toLocaleString('en-KE',{maximumFractionDigits:2}):'—')+' via '+selectedFundingMethod;amount.setAttribute('aria-invalid',String(!!amount.value&&!valid))};modal.querySelectorAll('[data-live-method]').forEach(button=>button.addEventListener('click',()=>{selectedFundingMethod=button.dataset.liveMethod;modal.querySelectorAll('[data-live-method]').forEach(item=>{const selected=item===button;item.classList.toggle('selected',selected);item.setAttribute('aria-pressed',String(selected))});updateAmount()}));
  amount.addEventListener('input',()=>{modal.querySelectorAll('[data-live-amount]').forEach(item=>item.classList.toggle('selected',Number(item.dataset.liveAmount)===Number(amount.value)));updateAmount()});
  modal.querySelectorAll('[data-live-amount]').forEach(button=>button.addEventListener('click',()=>{amount.value=button.dataset.liveAmount;modal.querySelectorAll('[data-live-amount]').forEach(item=>item.classList.toggle('selected',item===button));updateAmount()}));
  updateAmount();
 }
 modal.__returnFocus=document.activeElement;
 modal.dataset.previousOverflow=document.body.style.overflow;
 document.body.style.overflow='hidden';
 modal.classList.remove('hidden','is-closing');
 requestAnimationFrame(()=>requestAnimationFrame(()=>modal.classList.add('is-visible')));
 $('live-deposit-close').focus();
}
function setAccountMode(m){const previous=accountMode;accountMode=m;const live=m==='live';$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE':'DEMO';$('account-description').textContent='Market access and account activity.';$('market-status').classList.toggle('live-unavailable',live);$('market-status').textContent=live?'Live account':'Demo account';renderWallet();syncTradeButton();if(live&&previous!=='live')showLiveDepositModal('Your live account balance is '+money(0)+'. Make a deposit to proceed.');}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');$('header-deposit').onclick=()=>showLiveDepositModal('Choose your funding amount and preferred payment method.');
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
