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
  $('amount-prefix').textContent=displayCurrency==='KES'?'KSh':'$';
  $('min-label').textContent=money(minStakeUsd());
  $('max-label').textContent=money(maxStakeUsd());
  $('amount').min=String(displayCurrency==='KES'?300:minStakeUsd());
  $('amount').max=String(displayCurrency==='KES'?100000:maxStakeUsd());
  $('stake-range-label').textContent='MIN '+money(minStakeUsd())+' · MAX '+money(maxStakeUsd())+' (KES equivalent)';
  $('currency-rate-note').textContent=kesPerUsd?'Indicative rate: 1 USD = '+kesPerUsd.toFixed(2)+' KES. Demo funds remain stored in USD.':'Loading USD/KES rate; demo funds remain stored in USD.';
  document.querySelectorAll('[data-amount]').forEach(b=>b.textContent=money(Number(b.dataset.amount)));
}
async function loadExchangeRate(){try{const r=await fetch('https://open.er-api.com/v6/latest/USD',{cache:'no-store'}),d=await r.json();if(d.result==='success'&&Number(d.rates?.KES)>0){const usd=amountUsdFromField();kesPerUsd=Number(d.rates.KES);refreshCurrencyLabels();setAmountUsd(usd);$('wallet').textContent=money(walletUsd);if(session)refreshPositions()}}catch{$('currency-rate-note').textContent='Exchange rate unavailable; USD display is still available.'}}
function syncTradeButton(){const b=$('trade-submit');if(!b)return;if(accountMode==='live'){b.disabled=true;b.textContent='LIVE TRADING UNAVAILABLE';return}if(!session){b.disabled=false;b.textContent='LOGIN TO TRADE';return}const fresh=Number.isFinite(price)&&price>0&&Date.now()-lastQuoteAt<120000;b.disabled=!fresh;b.textContent=fresh?'OPEN DEMO POSITION':'WAITING FOR LIVE PRICE'}
function setFeedState(s,d){$('feed-state').textContent=s;$('chart-connection').textContent=d||s;$('market-status').innerHTML='<i></i> TWELVE DATA EXECUTION FEED';syncTradeButton()}
async function loadCandles(){const r=await fetch(API_BASE+'/api/market/candles?symbol='+encodeURIComponent(marketSymbol)+'&interval='+encodeURIComponent(marketInterval)+'&limit=250',{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error||'Candle history unavailable.');return d.candles||[]}
function renderCandles(){
 const el=$('tv-chart-container');if(!el)return;
 let canvas=el.querySelector('canvas');if(!canvas){el.innerHTML='';canvas=document.createElement('canvas');canvas.style.cssText='display:block;width:100%;height:100%';el.appendChild(canvas)}
 const rect=el.getBoundingClientRect(),dpr=Math.max(1,window.devicePixelRatio||1),w=Math.max(280,rect.width),h=Math.max(280,rect.height);
 canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
 const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#0B101B';ctx.fillRect(0,0,w,h);
 const left=10,right=62,top=16,bottom=24,pw=w-left-right,ph=h-top-bottom;
 ctx.font='10px Arial';ctx.strokeStyle='#1C2735';ctx.lineWidth=1;
 for(let i=0;i<=5;i++){const y=top+ph*i/5;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(w-right,y);ctx.stroke()}
 if(!chartData.length){ctx.fillStyle='#AAB6C4';ctx.textAlign='center';ctx.fillText('Waiting for live market candles…',w/2,h/2);return}
 const visible=chartData.slice(-Math.max(30,Math.floor(pw/7))),lo=Math.min(...visible.map(x=>x.low)),hi=Math.max(...visible.map(x=>x.high)),range=(hi-lo)||Math.max(Math.abs(hi)*0.0002,0.0001),min=lo-range*.08,max=hi+range*.08;
 const y=v=>top+(max-v)/(max-min)*ph,step=pw/visible.length,bw=Math.max(2,Math.min(9,step*.62));
 visible.forEach((c,i)=>{const x=left+i*step+step/2,up=c.close>=c.open;ctx.strokeStyle=up?'#20C878':'#F05252';ctx.fillStyle=ctx.strokeStyle;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x,y(c.high));ctx.lineTo(x,y(c.low));ctx.stroke();const yo=y(Math.max(c.open,c.close)),bh=Math.max(1,Math.abs(y(c.open)-y(c.close)));ctx.fillRect(x-bw/2,yo,bw,bh)});
 ctx.fillStyle='#AAB6C4';ctx.textAlign='left';for(let i=0;i<=5;i++){const val=max-range*.16+(range*1.16)*(1-i/5);ctx.fillText(val.toFixed(5),w-right+5,top+ph*i/5+3)}
 const last=visible[visible.length-1];ctx.fillStyle='#2563eb';ctx.fillRect(w-right,Math.max(top,Math.min(top+ph-17,y(last.close)-8)),right,17);ctx.fillStyle='#fff';ctx.fillText(last.close.toFixed(5),w-right+4,Math.max(top+11,Math.min(top+ph-5,y(last.close)+3)));
}
async function loadCandlestickChart(){
 const el=$('tv-chart-container');if(!el)return;
 $('market-symbol').textContent=marketSymbol;$('chart-connection').textContent='Loading market candles…';
 $('chart-disclaimer').textContent='Live candles and demo execution quotes are supplied by the market data feed.';
 $('updated').textContent='Loading market data…';chartData=[];lastCandle=null;chart=true;
 candleSeries={setData(data){chartData=Array.isArray(data)?data.slice():[];renderCandles()},update(c){if(!c)return;const last=chartData[chartData.length-1];if(last&&last.time===c.time)chartData[chartData.length-1]=c;else chartData.push(c);renderCandles()}};
 renderCandles();
 try{
  const result=await loadCandles();if(result.length)candleSeries.setData(result);lastCandle=chartData[chartData.length-1]||null;
  $('chart-connection').textContent=result.length?'LIVE CANDLE CHART · '+marketInterval:'Chart ready · waiting for live quote';
  $('updated').textContent=result.length?'Historical candles loaded · waiting for live quote':'Waiting for first live quote';
 }catch(error){
  $('chart-connection').textContent='Waiting for live quote feed';
  $('chart-disclaimer').textContent='Historical candles unavailable: '+safe(error.message)+'. The chart will draw as soon as live quotes arrive.';
  renderCandles();
 }
 if(!window.cmChartResize){window.cmChartResize=new ResizeObserver(()=>renderCandles());window.cmChartResize.observe(el)}
}
function connectQuoteStream(){if(quoteRetry)clearTimeout(quoteRetry);if(quoteSocket){const old=quoteSocket;quoteSocket=null;old.close()}const url=API_BASE.replace(/^http/,'ws')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);try{quoteSocket=new WebSocket(url);quoteSocket.onopen=()=>setFeedState('CONNECTING','Connected to live quote gateway…');quoteSocket.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.type==='status')setFeedState(m.connected?'LIVE':'WAITING',m.connected?'Live market quotes connected':'Waiting for fresh quote');if(m.type==='quote'&&m.quote?.symbol===marketSymbol){const q=m.quote;price=Number(q.price);lastQuoteAt=Date.now();$('market-price').textContent=price.toFixed(5);$('price-source').textContent='Twelve Data live quote · mid-price';$('updated').textContent='Live quote · '+new Date(q.timestamp*1000).toLocaleTimeString();if(candleSeries&&chart){const sec=({'1m':60,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400})[marketInterval]||60,t=Math.floor(q.timestamp/sec)*sec;try{const prev=lastCandle;if(prev&&prev.time===t)lastCandle={...prev,high:Math.max(prev.high,price),low:Math.min(prev.low,price),close:price};else lastCandle={time:t,open:prev?.close||price,high:price,low:price,close:price};candleSeries.update(lastCandle)}catch{}}setFeedState('LIVE','Live quotes · 5-second demo settlement')}};quoteSocket.onerror=()=>setFeedState('RECONNECTING','Quote feed reconnecting…');quoteSocket.onclose=()=>{quoteSocket=null;setFeedState('RECONNECTING','Quote feed disconnected · retrying');quoteRetry=setTimeout(connectQuoteStream,4000)}}catch{setFeedState('UNAVAILABLE','Could not open live quote stream')}}
function loadMarket(){price=null;lastQuoteAt=0;syncTradeButton();loadCandlestickChart();connectQuoteStream()}
$('symbol-select').onchange=()=>{marketSymbol=$('symbol-select').value;loadMarket()};
$('timeframe-select').onchange=()=>{marketInterval=$('timeframe-select').value;loadCandlestickChart()};
$('chart-fullscreen').onclick=async()=>{const el=$('tv-chart-container').parentElement;if(!document.fullscreenElement)await el.requestFullscreen?.();else await document.exitFullscreen?.()};
async function loadWallet(){const d=await api('/api/me');walletUsd=Number(d.virtualWallet.balance_usd);$('wallet').textContent=money(walletUsd)}
async function refreshPositions(){const p=$('positions-preview');if(!p||!session)return;try{const d=await api('/api/trades'),open=(d.trades||[]).filter(t=>t.status==='open');p.innerHTML=open.length?'<div class="positions-heading">OPEN POSITIONS <span>'+open.length+'</span></div>'+open.map(t=>'<article class="position-card"><div class="position-top"><b>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+'</b><strong class="'+(Number(t.floating_pnl_usd)>=0?'pnl-positive':'pnl-negative')+'">'+money(t.floating_pnl_usd)+'</strong></div><div class="position-meta"><span>Stake '+money(t.stake_usd)+'</span><span>Entry '+Number(t.entry_price).toFixed(5)+'</span><span>Now '+Number(t.current_price).toFixed(5)+'</span></div></article>').join(''):'<div class="positions-empty">No open demo positions.</div>'}catch(e){p.innerHTML='<div class="positions-empty">'+safe(e.message)+'</div>'}}
async function refreshHistory(){const el=$('history-list');if(!el||!session)return;const d=await api('/api/trades');el.innerHTML=(d.trades||[]).length?d.trades.map(t=>{const pnl=Number(t.virtual_pnl_usd||0);return '<div class="history-row"><span>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+' · '+money(t.stake_usd)+'<small>'+safe(t.status.toUpperCase())+' · '+new Date(t.created_at).toLocaleString()+'</small></span><b class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+(pnl>0?'+':'')+money(pnl)+'</b></div>'}).join(''):'No demo trades yet.'}
async function showSession(s){session=s;$('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout').classList.toggle('hidden',!s);if(s){$('drawer-name').textContent=s.user.user_metadata?.display_name||s.user.email.split('@')[0];$('drawer-email').textContent=s.user.email;try{await loadWallet();await refreshPositions()}catch(e){$('trade-message').textContent=e.message}$('auth').classList.add('hidden')}else{$('drawer-name').textContent='Guest account';$('drawer-email').textContent='Sign in to access your account';walletUsd=100000;$('wallet').textContent=money(walletUsd);$('positions-preview').innerHTML=''}syncTradeButton()}
function authOpen(){$('auth').classList.remove('hidden');$('auth-title').textContent='Welcome back';$('email').focus()}
$('open-login').onclick=authOpen;$('open-register').onclick=authOpen;$('close-auth').onclick=()=>$('auth').classList.add('hidden');$('auth').onclick=e=>{if(e.target===$('auth'))$('auth').classList.add('hidden')};
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-message').textContent='Signing in…';const {data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error){$('auth-message').textContent=error.message;return}await showSession(data.session)};
$('signup').onclick=async()=>{const email=$('email').value.trim(),password=$('password').value;if(!email||password.length<6){$('auth-message').textContent='Enter a valid email and password of at least 6 characters.';return}const {data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:$('display-name').value.trim()}}});$('auth-message').textContent=error?error.message:'Account created. Sign in to continue.';if(data.session)await showSession(data.session)};
$('logout').onclick=async()=>{await supabase.auth.signOut();session=null;await showSession(null)};
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('direction').textContent=v.toUpperCase()}
$('buy').onclick=()=>{setSide('buy');executeTrade('buy')};$('sell').onclick=()=>{setSide('sell');executeTrade('sell')};
$('amount').oninput=()=>$('stake').textContent=money(amountUsdFromField());
$('currency-select').value=displayCurrency;
$('currency-select').onchange=()=>{const usd=amountUsdFromField(),next=$('currency-select').value;if(next==='KES'&&!kesPerUsd){$('currency-select').value='USD';$('trade-message').textContent='KES exchange rate is not loaded yet.';return}displayCurrency=next;localStorage.setItem('candlemaster_currency',next);setAmountUsd(usd);refreshCurrencyLabels();$('wallet').textContent=money(walletUsd);if(session)refreshPositions()};
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountUsd(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountUsd(amountUsdFromField()-(displayCurrency==='KES'?100/(kesPerUsd||1):100));$('amount-plus').onclick=()=>setAmountUsd(amountUsdFromField()+(displayCurrency==='KES'?100/(kesPerUsd||1):100));$('amount-min').onclick=()=>setAmountUsd(minStakeUsd());$('amount-max').onclick=()=>setAmountUsd(maxStakeUsd());
function ensureTradeModal(){let m=$('trade-result-modal');if(m)return m;m=document.createElement('div');m.id='trade-result-modal';m.className='trade-result-modal hidden';m.innerHTML='<div class="trade-result-card"><div class="trade-result-kicker">CANDLEMASTER · DEMO</div><h2 id="trade-result-title">MARKET TRADE EXECUTED</h2><p id="trade-result-detail"></p><div class="trade-countdown"><strong id="trade-countdown">5</strong><span>SECONDS REMAINING</span></div><div class="trade-progress"><i id="trade-progress-fill"></i></div><div id="trade-result-outcome" class="trade-result-outcome">Waiting for market result…</div><button id="trade-result-close" class="submit-trade hidden">CONTINUE</button></div>';document.body.appendChild(m);$('trade-result-close').onclick=()=>m.classList.add('hidden');return m}
async function countdown(){const start=Date.now();while(Date.now()-start<5000){const remain=5000-(Date.now()-start);$('trade-countdown').textContent=Math.ceil(remain/1000);$('trade-progress-fill').style.width=((5000-remain)/50)+'%';await wait(80)}$('trade-countdown').textContent='0';$('trade-progress-fill').style.width='100%'}
async function executeTrade(requestedSide=side){side=requestedSide;setSide(side);if(accountMode==='live'){ $('trade-message').textContent='Live broker execution is not enabled.';return}if(!session){authOpen();return}const amount=amountUsdFromField();if(!Number.isFinite(amount)||amount<minStakeUsd()||amount>maxStakeUsd()){$('trade-message').textContent='Choose an amount between '+money(minStakeUsd())+' and '+money(maxStakeUsd())+' (KES equivalent).';return}if(!price||Date.now()-lastQuoteAt>120000){$('trade-message').textContent='Waiting for a fresh live quote. No trade was placed.';return}const btn=$('trade-submit');btn.disabled=true;btn.textContent='EXECUTING…';try{const opened=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});try{await loadWallet()}catch{}const modal=ensureTradeModal();modal.classList.remove('hidden');$('trade-result-title').textContent='MARKET TRADE EXECUTED';$('trade-result-detail').textContent=side.toUpperCase()+' · '+marketSymbol+' · Stake '+money(amount);$('trade-result-outcome').textContent='Entry '+Number(opened.referencePrice).toFixed(5)+' · Waiting for result…';$('trade-result-close').classList.add('hidden');$('trade-progress-fill').style.width='0%';const settlementPromise=api('/api/trades/'+encodeURIComponent(opened.trade.id)+'/settle',{method:'POST',body:JSON.stringify({})}).then(data=>({data})).catch(error=>({error}));await countdown();const settlement=await settlementPromise;if(settlement.error)throw settlement.error;const closed=settlement.data;const pnl=Number(closed.trade.virtual_pnl_usd||0);await loadWallet();await refreshPositions();if($('history-list'))await refreshHistory();$('trade-result-title').textContent='MARKET TRADE RESULT';$('trade-result-detail').textContent=side.toUpperCase()+' · '+marketSymbol+' · Entry '+Number(opened.referencePrice).toFixed(5)+' · Exit '+Number(closed.trade.exit_price||0).toFixed(5);$('trade-result-outcome').textContent=pnl>0?'PROFIT +'+money(pnl):pnl<0?'LOSS '+money(Math.abs(pnl)):'NO PRICE MOVEMENT · '+money(0);$('trade-result-outcome').className='trade-result-outcome '+(pnl>0?'pnl-positive':pnl<0?'pnl-negative':'');$('trade-result-close').classList.remove('hidden');$('trade-message').textContent='Demo trade settled after five seconds.'}catch(e){$('trade-message').textContent=e.message;const m=$('trade-result-modal');if(m&&!m.classList.contains('hidden')){$('trade-result-title').textContent='TRADE NEEDS ATTENTION';$('trade-result-outcome').textContent=e.message;$('trade-result-close').classList.remove('hidden')}await refreshPositions()}finally{syncTradeButton()}}
$('trade-submit').onclick=()=>executeTrade();
function showDrawer(open){$('drawer').classList.toggle('open',open);$('drawer-backdrop').classList.toggle('hidden',!open)}
$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);
function setAccountMode(m){accountMode=m;const live=m==='live';$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE · UNAVAILABLE':'DEMO ACCOUNT';$('account-description').textContent=live?'Live trading is not connected.':'Practice with a virtual balance.';syncTradeButton()}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');
const pages={profile:['Profile','Your member account details.'],deposit:['Deposit','Real-money deposits are not connected.'],withdraw:['Withdraw','Demo funds cannot be withdrawn.'],history:['History','Your demo trading activity.'],referrals:['Referrals','Referral tracking is not active.'],support:['Support','Support information.'],bonus:['Bonus','No promotions are active.'],'how-to-trade':['How to trade','Learn demo trading.']};
function pageContent(id){if(id==='profile')return session?'<div class="info-grid"><div class="info-card"><small>DISPLAY NAME</small><strong>'+safe(session.user.user_metadata?.display_name||'Member')+'</strong></div><div class="info-card"><small>EMAIL</small><strong>'+safe(session.user.email)+'</strong></div><div class="info-card"><small>VIRTUAL BALANCE</small><strong>'+money(walletUsd)+'</strong></div></div>':'Sign in to view your profile.';if(id==='history')return '<div id="history-list" class="page-copy">Loading…</div>';if(id==='how-to-trade')return '<div class="page-copy"><h3>Five-second demo trades</h3><p>Choose BUY or SELL, select a stake, and the demo position settles using the market quote after five seconds. Results are fictional and have no cash value.</p></div>';return '<div class="status-note">This section is not connected yet. Demo funds cannot be withdrawn.</div>'}
async function openPage(id){showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');$('subpage-title').textContent=pages[id][0];$('subpage-description').textContent=pages[id][1];$('subpage-content').innerHTML=pageContent(id);if(id==='history'){if(!session)$('history-list').textContent='Sign in to view history.';else try{await refreshHistory()}catch(e){$('history-list').textContent=e.message}}}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
$('back-home').onclick=()=>{$('subpage').classList.remove('active');$('home-page').classList.add('active')};document.querySelectorAll('[data-home]').forEach(b=>b.addEventListener('click',e=>{e.preventDefault();$('back-home').click()}));
$('theme-toggle').onclick=()=>{document.body.classList.toggle('light');$('theme-toggle').classList.toggle('on')};
setAccountMode('demo');setSide('buy');refreshCurrencyLabels();loadExchangeRate();loadMarket();supabase.auth.getSession().then(({data})=>showSession(data.session)).catch(()=>showSession(null));supabase.auth.onAuthStateChange((_e,s)=>{session=s;queueMicrotask(()=>showSession(s))});window.setInterval(()=>{syncTradeButton();if(session&&$('home-page').classList.contains('active'))refreshPositions()},5000);
