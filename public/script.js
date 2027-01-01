import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import {SUPABASE_URL,SUPABASE_KEY,API_BASE} from './config.js?v=auth-fix-20261211';
const initialAuthQuery=new URLSearchParams(window.location.search);
const initialAuthHash=new URLSearchParams(window.location.hash.replace(/^#/,'').replace(/^\//,''));
const invitationTokenHash=initialAuthQuery.get('token_hash')||initialAuthHash.get('token_hash');
const invitationTokenType=initialAuthQuery.get('type')||initialAuthHash.get('type');
let inviteFlow=initialAuthQuery.get('auth')==='invite'||invitationTokenType==='invite';
const supabase=createClient(SUPABASE_URL,SUPABASE_KEY),$=id=>document.getElementById(id);
let tradeInProgress=false,session=null,accountProfile=null,realKesBalance=null,liveTestBalance=null,realWalletUpdatedAt=null,pendingDepositPrefill=null,liveZeroPromptShownForSwitch=false,currentPageId='home',accountSettingsExpanded=false,walletUsd=1000,side='buy',accountMode='demo',marketSymbol='EUR/USD',marketInterval='1m',chartSymbol='EUR/USD',price=null,lastQuoteAt=0,displayCurrency='KES',headerCurrency='KES',kesPerUsd=null,exchangeRates={USD:1},quoteSocket=null,quoteRetry=null,chart=null,candleSeries=null,lastCandle=null,chartData=[];
const money=n=>{if(!Number.isFinite(kesPerUsd)||kesPerUsd<=0)return'KSh —';const v=Number(n||0)*kesPerUsd;return'KSh '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})};
const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let pendingReferralCode='';
try{
 const queryReferral=String(new URLSearchParams(window.location.search).get('ref')||'').trim().toUpperCase();
 pendingReferralCode=queryReferral||String(sessionStorage.getItem('cm_referral_code')||'').trim().toUpperCase();
 if(queryReferral)sessionStorage.setItem('cm_referral_code',queryReferral);
 if(queryReferral)history.replaceState(null,'',window.location.pathname+window.location.hash);
}catch(e){}

let refreshInFlight=null;
async function getValidSession(forceRefresh=false){
  // Prefer the session supplied by onAuthStateChange. Calling getSession()
  // from work triggered by an auth event can contend with Supabase's auth lock.
  let active=session;
  if(!active){
    const current=await supabase.auth.getSession();
    if(current.error)throw current.error;
    active=current.data.session;
  }
  if(!active)throw Error('Please sign in first.');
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

function minStakeUsd(){return kesPerUsd?(accountMode==='live'?5:100)/kesPerUsd:1}
function maxStakeUsd(){return kesPerUsd?100000/kesPerUsd:100000}
function amountUsdFromField(){const n=Number($('amount').value)||0;return displayCurrency==='KES'?(kesPerUsd?n/kesPerUsd:0):n}
function setAmountUsd(n){const min=minStakeUsd(),max=maxStakeUsd();n=Math.max(min,Math.min(max,Number(n)||min));const shown=n*(kesPerUsd||1);$('amount').value=String(Math.round(shown*100)/100)}
function setAmountKes(n){if(!kesPerUsd)return;setAmountUsd(Number(n)/kesPerUsd)}
function refreshCurrencyLabels(){
 const prefix=$('amount-prefix'),amount=$('amount'),note=$('currency-rate-note');
 if(prefix)prefix.textContent='KSh';
 if(amount){amount.min=accountMode==='live'?'5':'100';amount.max='100000';}
 if(note)note.textContent='All account amounts are displayed in Kenyan Shillings (KSh).';
 document.querySelectorAll('[data-amount]').forEach(b=>b.textContent='KSh '+Number(b.dataset.amount).toLocaleString('en-KE'));
}
async function loadExchangeRate(){
 try{
  const r=await fetch('https://open.er-api.com/v6/latest/USD',{cache:'no-store'}),d=await r.json();
  if(d.result==='success'&&Number(d.rates?.KES)>0){
   const usd=amountUsdFromField();exchangeRates={USD:1,...d.rates};kesPerUsd=Number(d.rates.KES);
   refreshCurrencyLabels();setAmountUsd(usd);renderWallet();if(session)refreshPositions();
  }
 }catch{
  const note=$('currency-rate-note');if(note)note.textContent='Currency conversion is temporarily unavailable.';
 }
}
function syncTradeButton(){const b=$('trade-submit');if(b){if(!session){b.disabled=false;b.textContent='SIGN IN TO TRADE'}else if(accountMode==='live'){b.disabled=false;b.textContent=liveTestBalance===null?'LOADING LIVE TEST…':liveTestBalance<=0?'DEPOSIT TO ADD TEST CREDITS':'OPEN LIVE TEST TRADE'}else{b.disabled=false;b.textContent='OPEN DEMO POSITION'}}const buy=$('buy'),sell=$('sell');if(buy)buy.disabled=tradeInProgress;if(sell)sell.disabled=tradeInProgress}
function setFeedState(s,d){
 $('feed-state').textContent=s;$('market-status').textContent=s;
 const status=$('header-market-status');
 const disconnected=['DELAYED','MARKET CLOSED','UNAVAILABLE','DISCONNECTED'].includes(s);
 const connecting=['CONNECTING','RECONNECTING','WAITING FOR QUOTE'].includes(s);
 const label=s==='LIVE'?'LIVE':disconnected?'DISCONNECTED':'CONNECTING';
 status.className='market-indicator '+(s==='LIVE'?'status-live':disconnected?'status-disconnected':'status-connecting');
 status.innerHTML='<i></i><b>'+label+'</b>';syncTradeButton();
}
async function loadCandles(){const r=await fetch(API_BASE+'/api/market/candles?symbol='+encodeURIComponent(marketSymbol)+'&interval='+encodeURIComponent(marketInterval)+'&limit=250',{cache:'no-store'}),d=await r.json();if(!r.ok)throw Error(d.error||'Candle history unavailable.');return d.candles||[]}

let sentimentRefreshTimer=null,sentimentRequestInFlight=false;
async function refreshMarketSentiment(){
 if(sentimentRequestInFlight)return;
 const status=$('sentiment-data-source');
 if(!status)return;
 sentimentRequestInFlight=true;
 try{
  const url=API_BASE+'/api/market/candles?symbol='+encodeURIComponent(marketSymbol)+'&interval='+encodeURIComponent(marketInterval)+'&limit=30';
  const response=await fetch(url,{cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Forex candle data is unavailable.');
  const candles=Array.isArray(data.candles)?data.candles:[];
  if(!candles.length)throw Error('No forex candle data available.');
  let bullishPressure=0,bearishPressure=0;
  candles.forEach((candle,index)=>{
   const open=Number(candle.open),close=Number(candle.close);
   if(!Number.isFinite(open)||open<=0||!Number.isFinite(close))return;
   const recency=0.65+0.7*((index+1)/candles.length);
   const bodyMove=(close-open)/open;
   const candleWeight=Math.max(1,Math.abs(bodyMove)*100000);
   const directionWeight=candleWeight*recency;
   if(bodyMove>0)bullishPressure+=directionWeight;
   else if(bodyMove<0)bearishPressure+=directionWeight;
  });
  const priceTotal=bullishPressure+bearishPressure;
  if(priceTotal>0){
   bullishPressure=bullishPressure/priceTotal;
   bearishPressure=1-bullishPressure;
  }else{
   bullishPressure=0.5;bearishPressure=0.5;
  }
  const bullish=Math.max(0,Math.min(100,Math.round(bullishPressure*100)));
  const bearish=100-bullish;
  const bullishPercent=$('sentiment-bullish-percent'),bearishPercent=$('sentiment-bearish-percent');
  if(bullishPercent)bullishPercent.textContent=bullish+'%';
  if(bearishPercent)bearishPercent.textContent=bearish+'%';
  const green=$('sentiment-bullish-fill'),red=$('sentiment-bearish-fill');
  if(green)green.style.height=bullish+'%';
  if(red)red.style.height=bearish+'%';
  const latest=candles[candles.length-1],latestOpen=Number(latest.open),latestClose=Number(latest.close);
  const latestDirection=latestClose>latestOpen?'BULLISH':latestClose<latestOpen?'BEARISH':'NEUTRAL';
  status.textContent='TWELVE DATA FOREX CANDLES';
  const widget=$('market-sentiment');
  if(widget){
   widget.setAttribute('aria-label','Live candle-aligned market sentiment for '+chartSymbol+' '+marketInterval+': bullish '+bullish+' percent, bearish '+bearish+' percent. Latest candle '+latestDirection+'. Twelve Data forex candle data.');
   widget.dataset.updatedAt=data.updatedAt||new Date().toISOString();
   widget.dataset.latestCandleDirection=latestDirection;
  }
 }catch(error){
  status.textContent='DATA UNAVAILABLE';
  const widget=$('market-sentiment');
  if(widget)widget.setAttribute('aria-label','Market sentiment is temporarily unavailable.');
 }finally{sentimentRequestInFlight=false}
}
function startMarketSentiment(){
 if(sentimentRefreshTimer)clearInterval(sentimentRefreshTimer);
 refreshMarketSentiment();
 sentimentRefreshTimer=setInterval(refreshMarketSentiment,8000);
}

let chartLoadToken=0;
const tvIntervals={'1m':'1','5m':'5','15m':'15','30m':'30','1h':'60','4h':'240','1d':'1D'};
const tvSymbols={'EUR/USD':'FX:EURUSD','GBP/USD':'FX:GBPUSD','USD/JPY':'FX:USDJPY','AUD/USD':'FX:AUDUSD','USD/CHF':'FX:USDCHF','USD/CAD':'FX:USDCAD','BTC/USDT':'BINANCE:BTCUSDT','ETH/USDT':'BINANCE:ETHUSDT','SOL/USDT':'BINANCE:SOLUSDT','BNB/USDT':'BINANCE:BNBUSDT','XRP/USDT':'BINANCE:XRPUSDT'};
function loadCandlestickChart(){
 const mount=$('tv-chart-container');if(!mount)return;
 const token=++chartLoadToken;
 const symbol=tvSymbols[chartSymbol]||'FX:EURUSD';
 const interval=tvIntervals[marketInterval]||'1';
 const lightTheme=document.body.classList.contains('light');const chartBackground=lightTheme?'#f1f3f5':'#0b0e11';const params=new URLSearchParams({symbol,interval,theme:lightTheme?'light':'dark',style:'1',timezone:'Africa/Nairobi',locale:'en',withdateranges:'0',hide_top_toolbar:'1',hide_side_toolbar:'1',hide_bottom_toolbar:'1',hide_legend:'1',allow_symbol_change:'0',save_image:'0',calendar:'0',hideideas:'1',details:'0',hotlist:'0',news:'0',hide_volume:'1',studies:JSON.stringify([]),toolbarbg:lightTheme?'f1f3f5':'0b0e11',backgroundColor:chartBackground,overrides:JSON.stringify({"mainSeriesProperties.candleStyle.upColor":"#26A65B","mainSeriesProperties.candleStyle.downColor":"#E53935","mainSeriesProperties.candleStyle.borderUpColor":"#26A65B","mainSeriesProperties.candleStyle.borderDownColor":"#E53935","mainSeriesProperties.candleStyle.wickUpColor":"#26A65B","mainSeriesProperties.candleStyle.wickDownColor":"#E53935"}),enable_publishing:'0'});
 const frame=document.createElement('iframe');
 frame.title='TradingView '+chartSymbol+' forex candlestick chart';
 frame.loading='eager';
 frame.referrerPolicy='origin';
 frame.allowFullscreen=true;
 frame.src='https://s.tradingview.com/widgetembed/?'+params.toString();
 frame.style.cssText='display:block;width:100%;height:100%;min-height:280px;border:0;background:'+chartBackground;
 mount.replaceChildren(frame);
 $('market-symbol').textContent=marketSymbol;
 $('updated').textContent='TradingView streams market data independently.';
}
function updateLiveCandle(){/* TradingView supplies and updates its own live candles. */}
function connectQuoteStream(){if(quoteRetry)clearTimeout(quoteRetry);if(quoteSocket){const old=quoteSocket;quoteSocket=null;old.close()}const url=API_BASE.replace(/^http/,'ws')+'/ws/market?symbol='+encodeURIComponent(marketSymbol);try{quoteSocket=new WebSocket(url);quoteSocket.onopen=()=>setFeedState('CONNECTING','Connected to live quote gateway…');quoteSocket.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.type==='status'){if(m.status==='MARKET CLOSED')setFeedState('MARKET CLOSED','Forex market closed · showing the latest available candles');else if(m.connected)setFeedState('CONNECTING','Connected to market feed · waiting for next tick');else setFeedState('UNAVAILABLE',m.lastError||'Waiting for a fresh provider quote')}if(m.type==='quote'&&m.quote?.symbol===marketSymbol){const q=m.quote;price=Number(q.price);lastQuoteAt=Date.now();$('market-price').textContent=price.toFixed(5);$('header-market-price').textContent=price.toFixed(5);$('header-market-symbol').textContent=marketSymbol;$('price-source').textContent='Twelve Data live quote · mid-price';$('updated').textContent='Live quote · '+new Date(q.timestamp*1000).toLocaleTimeString();updateLiveCandle(q);const quoteTimestamp=Number(q.timestamp);const quoteAge=Number.isFinite(quoteTimestamp)?Date.now()-quoteTimestamp*1000:Infinity;setFeedState(quoteAge>30000?'DELAYED':'LIVE',quoteAge>30000?'Delayed market quote':'Live quotes · 5-second demo settlement')}};quoteSocket.onerror=()=>setFeedState('RECONNECTING','Quote feed reconnecting…');quoteSocket.onclose=()=>{quoteSocket=null;setFeedState('RECONNECTING','Quote feed disconnected · retrying');quoteRetry=setTimeout(connectQuoteStream,4000)}}catch{setFeedState('UNAVAILABLE','Could not open live quote stream')}}
window.setInterval(()=>{if(lastQuoteAt&&Date.now()-lastQuoteAt>30000)setFeedState('DELAYED','Last market quote is more than 30 seconds old')},5000);
function loadMarket(){price=null;lastQuoteAt=0;syncTradeButton();loadCandlestickChart();connectQuoteStream();startMarketSentiment()}
$('header-currency-select')?.addEventListener('change',e=>{
 const next=String(e.target.value||'KES').toUpperCase();
 if(!['KES','USD','EUR','GBP'].includes(next)){e.target.value=headerCurrency;return}
 if(!Number.isFinite(Number(exchangeRates[next]))||Number(exchangeRates[next])<=0){e.target.value=headerCurrency;return}
 headerCurrency=next;renderWallet();
});
function formatHeaderBalance(usd){
 const code=headerCurrency||'KES',rate=Number(exchangeRates[code]);
 if(!Number.isFinite(rate)||rate<=0)return code+' —';
 const amount=Number(usd||0)*rate;
 try{return new Intl.NumberFormat(code==='KES'?'en-KE':'en-US',{style:'currency',currency:code,minimumFractionDigits:2,maximumFractionDigits:2}).format(amount)}catch{return code+' '+amount.toFixed(2)}
}
function formatKesBalance(kes){return'KSh '+Number(kes||0).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})}
function formatHeaderKesBalance(kes){
 const code=headerCurrency||'KES';
 if(code==='KES')return formatKesBalance(kes);
 const rate=Number(exchangeRates[code]);
 if(!Number.isFinite(rate)||rate<=0||!Number.isFinite(kesPerUsd)||kesPerUsd<=0)return code+' —';
 const amount=(Number(kes||0)/kesPerUsd)*rate;
 try{return new Intl.NumberFormat(code==='KES'?'en-KE':'en-US',{style:'currency',currency:code,minimumFractionDigits:2,maximumFractionDigits:2}).format(amount)}catch{return code+' '+amount.toFixed(2)}
}
function renderInsufficientBalanceNotice(){
 const notice=$('live-insufficient-balance');
 if(!notice)return;
 const visible=!!session&&accountMode==='live'&&liveTestBalance!==null&&liveTestBalance<=0;
 notice.classList.toggle('hidden',!visible);
 notice.setAttribute('aria-hidden',String(!visible));
 if(visible&&!notice.dataset.lettersBuilt){
  notice.replaceChildren(...Array.from('Insufficient balance', (character,index)=>{
   const letter=document.createElement('span');
   letter.className='insufficient-balance-letter';
   letter.textContent=character===' '?'\u00a0':character;
   letter.style.setProperty('--letter-delay',(index*0.075)+'s');
   return letter;
  }));
  notice.dataset.lettersBuilt='true';
 }
}
function renderWallet(){
 const live=accountMode==='live';
 $('wallet').textContent=!session?'KSh —':live?(liveTestBalance===null?'KSh —':formatHeaderKesBalance(liveTestBalance)):formatHeaderBalance(walletUsd);
 if($('drawer-balance'))$('drawer-balance').textContent=live?(liveTestBalance===null?'KSh —':formatKesBalance(liveTestBalance)):money(walletUsd);
 renderInsufficientBalanceNotice();
 syncTradeButton();
}
async function loadLiveTestWallet(){
 const d=await api('/api/wallet/live-test-kes');
 liveTestBalance=Number(d.balanceKes||0);
 const description=$('account-description');
 if(description&&accountMode==='live')description.textContent=d.simulationDisclosure||'LIVE S.M mode is a virtual simulation, not real forex execution or cash-value profit.';
 const specialLabel=$('special-simulation-label');
 const specialHeader=document.querySelector('.trading-terminal-header');
 const labelText=accountMode==='live'?(d.simulationLabel||d.specialSimulationDisclosure||'LIVE · S.M mode'):'';
 if(specialLabel){specialLabel.textContent=labelText;specialLabel.hidden=!labelText;}
 if(specialHeader)specialHeader.classList.toggle('special-simulation-active',!!labelText);
 renderWallet();
 return liveTestBalance;
}
async function loadRealWallet(){
 const d=await api('/api/wallet/real-kes');
 realKesBalance=Number(d.balanceKes||0);realWalletUpdatedAt=d.updatedAt||null;renderWallet();
 return realKesBalance;
}
async function loadWallet(){
 const d=await api('/api/me');accountProfile=d.profile||null;walletUsd=Number(d.virtualWallet.balance_usd);
 try{await loadRealWallet()}catch(error){realKesBalance=null;realWalletUpdatedAt=null;console.warn('[real wallet] Could not load balance:',error.message)}
 try{await loadLiveTestWallet()}catch(error){liveTestBalance=null;console.warn('[LIVE test wallet] Could not load balance:',error.message)}
 renderWallet();
}
async function refreshPositions(){const p=$('positions-preview');if(!p||!session)return;try{if(accountMode==='live'){const d=await api('/api/live-test/trades'),open=(d.trades||[]).filter(t=>t.status==='open');p.innerHTML=open.length?'<div class="positions-heading">OPEN LIVE TEST TRADES <span>'+open.length+'</span></div>'+open.map(t=>'<article class="position-card"><div class="position-top"><b>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+'</b><strong>S.M · 6S</strong></div><div class="position-meta"><span>Virtual stake '+formatKesBalance(t.stake_kes)+'</span><span>Entry '+Number(t.entry_price).toFixed(5)+'</span></div></article>').join(''):'<div class="positions-empty">No open LIVE test trades.</div>';return;}const d=await api('/api/trades'),open=(d.trades||[]).filter(t=>t.status==='open');p.innerHTML=open.length?'<div class="positions-heading">OPEN DEMO POSITIONS <span>'+open.length+'</span></div>'+open.map(t=>'<article class="position-card"><div class="position-top"><b>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+'</b><strong class="'+(Number(t.floating_pnl_usd)>=0?'pnl-positive':'pnl-negative')+'">'+money(t.floating_pnl_usd)+'</strong></div><div class="position-meta"><span>Stake '+money(t.stake_usd)+'</span><span>Entry '+Number(t.entry_price).toFixed(5)+'</span><span>Now '+Number(t.current_price).toFixed(5)+'</span></div></article>').join(''):'<div class="positions-empty">No open demo positions.</div>'}catch(e){p.innerHTML='<div class="positions-empty">'+safe(e.message)+'</div>'}}
async function refreshHistory(){const el=$('history-list');if(!el||!session)return;if(accountMode==='live'){const d=await api('/api/live-test/trades');el.innerHTML=(d.trades||[]).length?d.trades.map(t=>{const pnl=Number(t.pnl_kes||0);return '<div class="history-row"><span>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+' · '+formatKesBalance(t.stake_kes)+'<small>LIVE TEST '+safe(t.status.toUpperCase())+' · '+new Date(t.opened_at).toLocaleString()+'</small></span><b class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+(pnl>0?'+':'')+formatKesBalance(pnl)+'</b></div>'}).join(''):'No LIVE test trades yet.';return;}const d=await api('/api/trades');el.innerHTML=(d.trades||[]).length?d.trades.map(t=>{const pnl=Number(t.virtual_pnl_usd||0);return '<div class="history-row"><span>'+safe(t.symbol)+' · '+safe(t.side.toUpperCase())+' · '+money(t.stake_usd)+'<small>'+safe(t.status.toUpperCase())+' · '+new Date(t.created_at).toLocaleString()+'</small></span><b class="'+(pnl>=0?'pnl-positive':'pnl-negative')+'">'+(pnl>0?'+':'')+money(pnl)+'</b></div>'}).join(''):'No orders yet.'}
async function showSession(s){
 const nextHistoryUserId=s?.user?.id||null;
 if(nextHistoryUserId!==historyUserId){
  accountProfile=null;
  historyUserId=nextHistoryUserId;
  historyData.trades=null;historyData.deposits=null;historyData.withdrawals=null;
  historyErrors.trades='';historyErrors.deposits='';historyErrors.withdrawals='';
  historyLoading.trades=false;historyLoading.deposits=false;historyLoading.withdrawals=false;
 }
 session=s;
 // Invitation links create the Auth user before the recipient chooses a password.
 // Keep the verified invitation session on this form until a password is set.
 if(inviteFlow&&s){
  $('auth').classList.remove('hidden');
  if(authMode!=='invite')setAuthMode('invite');
  $('email').value=String(s.user?.email||'');
  $('auth-message').textContent='Your administrator invitation is verified. Choose a password to activate your account.';
  return;
 }
 // A recovery link creates a valid session, but must keep the password form
 // visible instead of letting the normal sign-in handler open the dashboard.
 if(recoveryFlow&&s){
  $('auth').classList.remove('hidden');
  if(authMode!=='recovery')setAuthMode('recovery');
  $('auth-message').textContent='Choose a new password for your account.';
  return;
 }
 const email=String(s?.user?.email||'').trim().toLowerCase();
 const isDesignatedAdmin=email==='candlemaster.admin@gmail.com';
 const isPotentialAdmin=isDesignatedAdmin||String(s?.user?.app_metadata?.role||'').trim().toLowerCase()==='admin';
 document.body.classList.remove('auth-required');
 document.body.classList.toggle('visitor-view',!s);
 $('header-auth-actions')?.classList.toggle('hidden',!!s);
 $('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout')?.classList.toggle('hidden',!s);$('drawer-logout')?.classList.toggle('hidden',!s);
 if(!s){
  accountProfile=null;realKesBalance=null;liveTestBalance=null;realWalletUpdatedAt=null;currentPageId='home';
  document.body.classList.remove('admin-mode');$('admin-nav')?.classList.add('hidden');
  $('drawer-name').textContent='WORLD FOREX 254';$('drawer-email').textContent='Sign in to access your account';updateDrawerAccount();
  walletUsd=0;renderWallet();if($('positions-preview'))$('positions-preview').innerHTML='';
  $('subpage').classList.remove('active');$('home-page').classList.add('active');
  $('auth').classList.add('hidden');syncTradeButton();return;
 }
 $('auth').classList.add('hidden');
 updateDrawerAccount();
 if(isPotentialAdmin){
  document.body.classList.add('admin-mode');
  $('home-page').classList.remove('active');$('subpage').classList.add('active');
  $('back-home').classList.add('hidden');
  $('subpage-title').textContent='Administration';
  $('subpage-description').textContent='Merchant payments, customer deposits and account security.';
  $('subpage-content').innerHTML='<div class="status-note">Verifying administrator access…</div>';
  try{
   const authorized=await checkAdminAccess();
   if(!authorized)throw Error('The server did not authorize this administrator account.');
   await openPage('admin');
  }catch(error){
   $('admin-nav')?.classList.add('hidden');
   $('subpage-content').innerHTML='<section class="admin-section"><h2>Administrator access could not be verified</h2><p>'+safe(error.message)+'</p><p>Your account has been kept out of the customer trading interface. Retry verification or check the administrator service configuration.</p><button id="admin-retry" type="button">Retry verification</button></section>';
   $('admin-retry')?.addEventListener('click',()=>showSession(session));
  }
 }else{
  document.body.classList.remove('admin-mode');
  $('subpage').classList.remove('active');$('home-page').classList.add('active');
  $('admin-nav')?.classList.add('hidden');
  // Complete the visible sign-in transition immediately. Wallet/history data
  // can load in the background without holding the authentication UI hostage.
  syncTradeButton();
  Promise.resolve().then(async()=>{
   try{await loadWallet();await refreshPositions()}
   catch(e){if(session?.user?.id===s?.user?.id)$('trade-message').textContent=e.message}
  });
 }
 syncTradeButton();
}
let authMode='register',recoveryFlow=false;
function setAuthBusy(busy,label='Please wait…'){const button=$('auth-submit');if(!button)return;button.disabled=busy;button.innerHTML=busy?'<span class="auth-button-spinner" aria-hidden="true"></span><span>'+safe(label)+'</span>':(authMode==='register'?'Create Account':authMode==='recovery'?'Reset Password':authMode==='invite'?'Set Password & Activate':'Sign in');}
function updatePasswordStrength(){
 const value=$('password')?.value||'',label=$('password-strength-label'),fill=$('password-strength-fill');
 if(!label||!fill)return;
 let score=0;
 if(value.length>=8)score++;
 if(/[a-z]/.test(value)&&/[A-Z]/.test(value))score++;
 if(/\d/.test(value))score++;
 if(/[^A-Za-z0-9]/.test(value))score++;
 const levels=['Too short','Weak','Fair','Good','Strong'];
 const widths=['0%','25%','50%','75%','100%'];
 label.textContent=value.length<8?'Use 8 or more characters':levels[score];
 fill.style.width=value.length<8?'8%':widths[score];
 fill.dataset.strength=value.length<8?'short':levels[score].toLowerCase();
}
$('password').addEventListener('input',updatePasswordStrength);
function setAuthMode(mode){
 authMode=['login','recovery','invite'].includes(mode)?mode:'register';
 const registering=authMode==='register',recovering=authMode==='recovery',inviting=authMode==='invite';
 $('auth').classList.toggle('auth-recovery',recovering);
 $('auth').classList.toggle('auth-special',recovering||inviting);
 $('email-field').classList.toggle('hidden',recovering);$('email').required=!recovering;$('email').readOnly=inviting;
 $('auth-title').textContent=registering?'Create your account':recovering?'Choose a new password':inviting?'Accept your administrator invitation':'Welcome back';
 $('auth-description').textContent=registering?'Access your trading workspace with a secure WORLD FOREX 254 account.':recovering?'Create a new password to secure your account.':inviting?'Set a password to activate your administrator account.':'Sign in to your trading account.';
 $('auth-login-options').classList.toggle('hidden',authMode!=='login');
 $('password-hint').classList.toggle('hidden',!registering);
 $('password-strength')?.classList.toggle('hidden',!registering);
 $('referral-source')?.closest('.auth-field')?.classList.toggle('hidden',!registering);
 $('password').minLength=registering||recovering||inviting?8:0;
 $('confirm-password').minLength=registering||recovering||inviting?8:0;
 $('auth-submit').textContent=registering?'Create Account':recovering?'Reset Password':inviting?'Set Password & Activate':'Sign in';
 $('register-fields').classList.toggle('hidden',!registering);
 $('confirm-password-field').classList.toggle('hidden',!registering&&!recovering&&!inviting);
 $('terms-row').classList.toggle('hidden',!registering);
 $('display-name').required=registering;$('phone-number').required=registering;
 $('confirm-password').required=registering||recovering||inviting;$('terms-accepted').required=registering;
 $('auth-mode-register').classList.toggle('active',registering);
 $('auth-mode-login').classList.toggle('active',!registering&&!recovering);
 $('auth-mode-register').setAttribute('aria-pressed',String(registering));
 $('auth-mode-login').setAttribute('aria-pressed',String(!registering&&!recovering));
 $('auth-mode-register').classList.toggle('hidden',recovering||inviting);
 $('auth-mode-login').classList.toggle('hidden',recovering||inviting);
 $('forgot-password').classList.toggle('hidden',authMode!=='login');
 $('auth-switch-prompt').textContent=registering?'Already have an account?':recovering?'Already reset it?':inviting?'':'Don\'t have an account?';
 $('auth-switch-action').textContent=registering?'Log in':recovering?'Back to Log in':inviting?'':'Sign up';
 $('auth-switch-copy')?.classList.toggle('hidden',inviting);
 $('password').autocomplete=registering||recovering||inviting?'new-password':'current-password';
 $('password').placeholder=recovering?'Enter your new password':inviting?'Create a password for your admin account':registering?'At least 8 characters':'Enter your password';
 $('password').required=true;
 $('confirm-password').placeholder=recovering?'Confirm your new password':'Re-enter your password';
 $('password-hint').textContent='Use at least 8 characters. Add uppercase letters, numbers and symbols for a stronger password.';
 updatePasswordStrength();
 $('auth-message').textContent='';
}
function authOpen(mode='login'){if($('drawer').classList.contains('open'))showDrawer(false);$('auth').classList.remove('hidden');setAuthMode(mode);$(mode==='recovery'?'password':'email').focus()}
$('open-login').onclick=()=>authOpen('login');$('open-register').onclick=()=>authOpen('register');
$('auth-mode-register').onclick=()=>setAuthMode('register');$('auth-mode-login').onclick=()=>setAuthMode('login');
$('auth-switch-action').onclick=()=>setAuthMode(authMode==='register'?'login':authMode==='recovery'?'login':'register');
$('forgot-password').onclick=async()=>{
 const email=$('email').value.trim();
 if(!email){$('auth-message').textContent='Enter your account email address first.';$('email').focus();return}
 const button=$('forgot-password');button.disabled=true;$('auth-message').textContent='Sending password reset email…';
 try{
  const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:'https://candlemaster-home-test.onrender.com/'});
  if(error)throw error;
  $('auth-message').textContent='If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.';
 }catch(error){$('auth-message').textContent=error.message||'Could not send the reset email. Please try again.'}
 finally{button.disabled=false}
};
$('close-auth')?.addEventListener('click',()=>{if(session)$('auth').classList.add('hidden')});
$('auth').onclick=e=>{if(e.target===$('auth')&&session)$('auth').classList.add('hidden')};
function wirePasswordToggle(inputId,buttonId){
 const input=$(inputId),button=$(buttonId);
 const icon=visible=>visible
  ?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 9 4.8 10 7-.4.9-1.3 2.1-2.7 3.2M6.2 6.2C3.9 7.7 2.4 10 2 12c1 2.2 4.8 7 10 7 1.1 0 2.1-.2 3-.6"/></svg>'
  :'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
 button.innerHTML=icon(false);button.setAttribute('aria-label','Show password');button.setAttribute('aria-pressed','false');
 button.onclick=()=>{const show=input.type==='password';input.type=show?'text':'password';button.innerHTML=icon(show);button.setAttribute('aria-label',show?'Hide password':'Show password');button.setAttribute('aria-pressed',String(show));};
}
wirePasswordToggle('password','toggle-password');wirePasswordToggle('confirm-password','toggle-confirm-password');

function clearAuthFieldErrors(){
 document.querySelectorAll('#auth-form .auth-field-error').forEach(node=>node.remove());
 document.querySelectorAll('#auth-form [aria-invalid="true"]').forEach(node=>node.removeAttribute('aria-invalid'));
 $('terms-row')?.classList.remove('auth-field-invalid');
}
function showAuthFieldError(id,text){
 const field=$(id);if(!field)return;
 const wrap=field.closest('.auth-field')||field.parentElement;
 field.setAttribute('aria-invalid','true');
 let note=wrap.querySelector('.auth-field-error');
 if(!note){note=document.createElement('small');note.className='auth-field-error';note.setAttribute('role','alert');wrap.appendChild(note)}
 note.textContent=text;
 field.focus?.();
}
function friendlyAuthError(error,mode=authMode){
 const raw=String(error?.message||'').toLowerCase();
 const code=String(error?.code||'').toLowerCase();
 if(raw.includes('already registered')||raw.includes('already been registered')||code==='user_already_exists')return 'An account with this email already exists. Sign in instead or reset your password.';
 if(raw.includes('invalid login')||raw.includes('invalid credentials')||code==='invalid_credentials')return 'The email or password is incorrect. Check both and try again.';
 if(raw.includes('email not confirmed')||code==='email_not_confirmed')return 'Your email address has not been confirmed yet. Check your inbox for the confirmation link.';
 if(raw.includes('password should')||raw.includes('password is too')||raw.includes('weak password')||raw.includes('at least 6')||code.includes('password'))return 'Choose a stronger password with at least 8 characters.';
 if(raw.includes('invalid email')||raw.includes('email address')&&raw.includes('invalid'))return 'Enter a valid email address, for example name@example.com.';
 if(raw.includes('rate limit')||raw.includes('too many requests')||raw.includes('over_email_send_rate_limit'))return 'Too many attempts in a short time. Please wait a few minutes before trying again.';
 if(raw.includes('network')||raw.includes('fetch')||raw.includes('failed to fetch'))return 'We could not reach the server. Check your internet connection and try again.';
 if(raw.includes('user not found'))return 'We could not find an account with that email. Check the address or create an account.';
 if(raw.includes('signup is disabled')||raw.includes('signups not allowed'))return 'New registrations are temporarily unavailable. Please try again later or contact support.';
 if(raw.includes('database error saving new user')||raw.includes('internal server error')||raw.includes('500'))return 'Your details look okay, but account creation is temporarily unavailable. Please try again shortly. If it keeps happening, contact support.';
 if(mode==='recovery')return 'We could not send the password reset. Check the email address and try again in a moment.';
 if(mode==='login')return 'We could not sign you in. Check your email and password, then try again.';
 return 'We could not complete registration just now. Please try again in a moment. If the problem continues, contact support.';
}
function validateRegistrationFields(){
 clearAuthFieldErrors();
 const name=$('display-name').value.trim();
 const email=$('email').value.trim(),password=$('password').value,confirm=$('confirm-password').value;
 if(!name){showAuthFieldError('display-name','Enter your full name.');return false}
 try{normalizeKenyanPhone($('phone-number').value)}catch(error){showAuthFieldError('phone-number','Enter a valid Kenyan mobile number, such as 0712 345 678 or 0112 345 678.');return false}
 if(!email||!/^\S+@\S+\.\S+$/.test(email)){showAuthFieldError('email','Enter a valid email address, for example name@example.com.');return false}
 if(password.length<8){showAuthFieldError('password','Use at least 8 characters for your password.');return false}
 if(password!==confirm){showAuthFieldError('confirm-password','These passwords do not match. Check and try again.');return false}
 if(!$('terms-accepted').checked){$('terms-row').classList.add('auth-field-invalid');let note=$('terms-row').querySelector('.auth-field-error');if(!note){note=document.createElement('small');note.className='auth-field-error';note.setAttribute('role','alert');$('terms-row').appendChild(note)}note.textContent='Please accept the Terms and Privacy Notice to create your account.';$('terms-row').scrollIntoView({block:'center',behavior:'smooth'});return false}
 return true;
}
function validateAuthFields(){
 if(authMode==='register')return validateRegistrationFields();
 clearAuthFieldErrors();
 if(authMode!=='recovery'){
  const email=$('email').value.trim();
  if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){showAuthFieldError('email','Enter a valid email address, for example name@example.com.');return false}
 }
 const password=$('password').value;
 if(!password){showAuthFieldError('password','Enter your password.');return false}
 if((authMode==='recovery'||authMode==='invite')&&password.length<8){showAuthFieldError('password','Use at least 8 characters for your new password.');return false}
 if(authMode==='recovery'||authMode==='invite'){
  if(password!==$('confirm-password').value){showAuthFieldError('confirm-password','These passwords do not match. Check and try again.');return false}
 }
 return true;
}
['display-name','phone-number','email','password','confirm-password'].forEach(id=>$(id)?.addEventListener('input',()=>{
 const field=$(id);field?.removeAttribute('aria-invalid');
 const note=field?.closest('.auth-field')?.querySelector('.auth-field-error');note?.remove();
}));
$('terms-accepted')?.addEventListener('change',()=>{$('terms-row')?.classList.remove('auth-field-invalid')});

$('auth-form').onsubmit=async e=>{
 e.preventDefault();
 if(!validateAuthFields()){return}
 clearAuthFieldErrors();
 const button=$('auth-submit');setAuthBusy(true,authMode==='register'?'Creating account…':authMode==='recovery'?'Updating password…':authMode==='invite'?'Activating administrator account…':'Signing in…');
 $('auth-message').textContent='';
 try{
  const email=$('email').value.trim(),password=$('password').value;
  if(authMode==='invite'){
   if(!inviteFlow||!session?.user)throw Error('This invitation link is no longer active. Ask your administrator to send a fresh invitation.');
   if(password.length<8)throw Error('Your password must contain at least 8 characters.');
   if(password!==$('confirm-password').value)throw Error('Your passwords do not match.');
   const {data,error}=await supabase.auth.updateUser({password});if(error)throw error;
   if(data?.user&&session)session={...session,user:data.user};
   inviteFlow=false;history.replaceState(null,'',window.location.pathname);
   $('password').value='';$('confirm-password').value='';$('auth').classList.add('hidden');
   $('auth-message').textContent='Your administrator account is active. Welcome to WORLD FOREX 254.';
   await showSession(session);
  }else if(authMode==='recovery'){
   if(!recoveryFlow)throw Error('This password reset link is not active. Please request a fresh reset email.');
   if(password.length<8)throw Error('Your new password must contain at least 8 characters.');
   if(password!==$('confirm-password').value)throw Error('Your new passwords do not match.');
   const {error}=await supabase.auth.updateUser({password});
   if(error)throw error;
   recoveryFlow=false;
   $('password').value='';$('confirm-password').value='';setAuthMode('login');
   $('auth-message').textContent='Your password has been reset successfully. You can now use your new password to log in.';
  }else if(authMode==='register'){
   const fullName=$('display-name').value.trim();
   let phoneE164;
   if(!fullName)throw Error('Enter your full name.');
   try{phoneE164=normalizeKenyanPhone($('phone-number').value)}catch(error){throw Error('Enter a valid Kenyan mobile number, such as 0712 345 678 or 0112 345 678.')}
   if(password.length<8)throw Error('Password must contain at least 8 characters.');
   if(password!==$('confirm-password').value)throw Error('Your passwords do not match.');
   if(!$('terms-accepted').checked)throw Error('Please agree to the Terms & Community Rules.');
   const {data,error}=await supabase.auth.signUp({email,password,options:{data:{
    display_name:fullName,phone_e164:phoneE164,referral_source:$('referral-source').value||null,referral_code:pendingReferralCode||null
   }}});
   if(error)throw error;
   pendingReferralCode='';try{sessionStorage.removeItem('cm_referral_code')}catch(e){}
   if(data.session){$('auth-message').textContent='';}
   else{$('auth-message').textContent='Account created. Please check your email to confirm your account, then log in.';setAuthMode('login')}
  }else{
   const {error}=await supabase.auth.signInWithPassword({email,password});
   if(error)throw error;
   $('auth-message').textContent='';
  }
 }catch(error){
  if(authMode==='register'){
   const raw=String(error?.message||'').toLowerCase();
   const reasonCode=raw.includes('already registered')||raw.includes('already been registered')?'duplicate_email':raw.includes('invalid email')?'invalid_email':raw.includes('password')?'weak_password':raw.includes('rate limit')||raw.includes('too many')?'rate_limited':raw.includes('network')||raw.includes('fetch')?'network_error':raw.includes('signup')&&raw.includes('disabled')?'signup_disabled':raw.includes('500')||raw.includes('database')?'server_error':'other';
   fetch(API_BASE+'/api/registration-attempts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:$('email')?.value||'',display_name:$('display-name')?.value||'',phone_e164:($('phone-country-code')?.value||'+254')+($('phone-number')?.value||'').replace(/\D/g,''),referral_source:$('referral-source')?.value||'',reason_code:reasonCode,reason_message:friendlyAuthError(error,'register')})}).catch(()=>{});
  }
  const message=$('auth-message');
  if(authMode==='register'&&/already registered|already been registered/i.test(String(error?.message||''))){
   message.innerHTML='An account with this email already exists. <button type="button" class="auth-inline-action" id="auth-login-instead">Log in instead</button>.';
   $('auth-login-instead')?.addEventListener('click',()=>{setAuthMode('login');$('email').focus()});
  }else {
   const friendly=friendlyAuthError(error,authMode);
   const raw=String(error?.message||'').toLowerCase();
   if(authMode==='register'&&(raw.includes('invalid email')||raw.includes('email address')&&raw.includes('invalid')))showAuthFieldError('email','Enter a valid email address.');
   else if(authMode==='register'&&(raw.includes('password should')||raw.includes('weak password')))showAuthFieldError('password','Choose a stronger password with at least 8 characters.');
   else if(authMode==='login'&&(raw.includes('invalid login')||raw.includes('invalid credentials')))showAuthFieldError('password','The email or password is incorrect. Check both and try again.');
   message.textContent=friendly;
  }
 }
 finally{setAuthBusy(false)}
};
async function performLogout(){if(!session)return;const ok=window.confirm('Are you sure you want to log out of WORLDFOREX254?');if(!ok)return;const button=$('drawer-logout');if(button){button.disabled=true}try{const {error}=await supabase.auth.signOut();if(error)throw error;showDrawer(false)}catch(error){window.alert(error.message||'Could not sign out. Please try again.')}finally{if(button)button.disabled=false}}
$('drawer-logout').onclick=performLogout;
$('logout')?.addEventListener('click',performLogout);
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('buy').setAttribute('aria-pressed',String(v==='buy'));$('sell').setAttribute('aria-pressed',String(v==='sell'));}
$('buy').onclick=()=>{setSide('buy');executeTrade('buy')};$('sell').onclick=()=>{setSide('sell');executeTrade('sell')};
$('amount').oninput=()=>{};
refreshCurrencyLabels();
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountKes(Number(b.dataset.amount)));
$('amount-minus').onclick=()=>setAmountUsd(amountUsdFromField()-(displayCurrency==='KES'?100/(kesPerUsd||1):100));$('amount-plus').onclick=()=>setAmountUsd(amountUsdFromField()+(displayCurrency==='KES'?100/(kesPerUsd||1):100));$('amount-min').onclick=()=>setAmountUsd(minStakeUsd());$('amount-max').onclick=()=>setAmountUsd(maxStakeUsd());

// AI Scanner: six-indicator analysis from the active instrument's real Twelve Data OHLC candles.
(function initCandleMasterAIScanner(){
 const launcher=$('ai-scanner-float');
 if(!launcher)return;
 let scanToken=0,modal=null,resultRefreshTimer=null,lastDirection='BUY',lastResultAt=0,lastAnalysis=null,confirming=false;
 const intervalMs={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'4h':14400000,'1d':86400000};
 const fmtPrice=value=>{
  const n=Number(value);
  if(!Number.isFinite(n))return'—';
  return n.toLocaleString('en-US',{minimumFractionDigits:n<1?5:n<100?4:2,maximumFractionDigits:n<1?5:n<100?4:2});
 };
 const title=()=> 'AI SCANNER · '+marketSymbol;
 function makeModal(){
  if(modal)return modal;
  modal=document.createElement('div');modal.id='ai-scanner-overlay';modal.className='ai-scanner-overlay';
  modal.innerHTML='<section class="ai-scanner-modal ai-scanner-modal-results" role="dialog" aria-modal="true" aria-labelledby="ai-scanner-title" tabindex="-1">'+
   '<header class="ai-scanner-header"><div><p class="ai-scanner-eyebrow">WORLDFOREX254 · MARKET INTELLIGENCE</p><h2 id="ai-scanner-title">'+safe(title())+'</h2></div><button type="button" class="ai-scanner-close" aria-label="Close AI Scanner">×</button></header>'+
   '<div class="ai-scanner-select-view"><p class="ai-scanner-question">Which market do you want to scan?</p>'+
   '<button type="button" class="ai-scan-choice ai-scan-buy" data-scan-direction="BUY"><span class="ai-scan-arrow">↗</span><span>Scan BUY Market</span></button>'+
   '<button type="button" class="ai-scan-choice ai-scan-sell" data-scan-direction="SELL"><span class="ai-scan-arrow">↘</span><span>Scan SELL Market</span></button>'+
   '<p class="ai-scanner-market-meta"><span class="ai-scanner-live-dot"></span><span class="ai-scanner-market-name">'+safe(marketSymbol)+'</span><span>·</span><span class="ai-scanner-timeframe">'+safe(marketInterval)+'</span></p></div>'+
   '<div class="ai-scanner-progress-view" hidden><div class="ai-scanner-radar"><i></i><b></b></div><h3 class="ai-scanner-progress-title">Scanning BUY Market</h3><p>Analysing candles, trend &amp; momentum...</p><div class="ai-scanner-progress-track"><i></i></div></div>'+
   '<div class="ai-scanner-result-view" hidden></div></section>';
  document.body.appendChild(modal);
  modal.addEventListener('click',async event=>{
   if(event.target===modal||event.target.closest('.ai-scanner-close')){close();return;}
   const choice=event.target.closest('[data-scan-direction]');
   if(choice){runScan(choice.dataset.scanDirection);return;}
   if(event.target.closest('[data-scan-back]')){scanToken++;confirming=false;clearInterval(resultRefreshTimer);showSelection();return;}
   if(event.target.closest('[data-scan-refresh]')){runScan(lastDirection);return;}
   if(event.target.closest('[data-scan-execute]')){showConfirmation();return;}
   if(event.target.closest('[data-scan-cancel-confirm]')){confirming=false;renderResult(lastAnalysis);return;}
   if(event.target.closest('[data-scan-confirm]')){await confirmTrade();}
  });
  modal.addEventListener('input',event=>{
   if(event.target.matches('[data-scan-amount]')){
    const value=Number(event.target.value);
    const main=$('amount');
    if(Number.isFinite(value)&&value>0&&main){
     setAmountKes(value);
     event.target.value=main.value;
     updateAmountRangeNote();
    }
   }
  });
  return modal;
 }
 function close(){
  scanToken++;clearInterval(resultRefreshTimer);confirming=false;
  if(!modal)return;
  modal.classList.remove('is-open');document.body.classList.remove('ai-scanner-open');
  ['.main-shell','.topbar','.primary-nav','.mobile-bottom-nav','#withdraw-support-float','#ai-scanner-float'].forEach(selector=>{const el=document.querySelector(selector);if(el)el.inert=false;});
  launcher.focus({preventScroll:true});
 }
 function open(){
  const view=makeModal();
  view.querySelector('#ai-scanner-title').textContent=title();
  view.querySelector('.ai-scanner-market-name').textContent=marketSymbol;
  view.querySelector('.ai-scanner-timeframe').textContent=marketInterval;
  clearInterval(resultRefreshTimer);confirming=false;showSelection();
  view.classList.add('is-open');document.body.classList.add('ai-scanner-open');
  ['.main-shell','.topbar','.primary-nav','.mobile-bottom-nav','#withdraw-support-float','#ai-scanner-float'].forEach(selector=>{const el=document.querySelector(selector);if(el)el.inert=true;});
  view.querySelector('.ai-scanner-modal').focus({preventScroll:true});
 }
 function showSelection(){if(!modal)return;modal.querySelector('.ai-scanner-select-view').hidden=false;modal.querySelector('.ai-scanner-progress-view').hidden=true;modal.querySelector('.ai-scanner-result-view').hidden=true;}
 function showProgress(direction){
  modal.querySelector('.ai-scanner-select-view').hidden=true;
  const progress=modal.querySelector('.ai-scanner-progress-view');progress.hidden=false;
  progress.querySelector('.ai-scanner-progress-title').textContent='Scanning '+direction+' Market';
  progress.querySelector('.ai-scanner-progress-title').className='ai-scanner-progress-title '+direction.toLowerCase();
  modal.querySelector('.ai-scanner-result-view').hidden=true;
 }
 const mean=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
 function ema(values,period){
  if(values.length<period)return [];
  const k=2/(period+1),out=[];
  let current=mean(values.slice(0,period));out[period-1]=current;
  for(let i=period;i<values.length;i++){current=values[i]*k+current*(1-k);out[i]=current;}
  return out;
 }
 function rsi(values,period=14){
  if(values.length<=period)return null;
  let gain=0,loss=0;
  for(let i=values.length-period;i<values.length;i++){const d=values[i]-values[i-1];if(d>0)gain+=d;else loss-=d;}
  if(loss===0)return gain===0?50:100;
  const rs=(gain/period)/(loss/period);return 100-100/(1+rs);
 }
 function marketStructure(candles){
  const highs=[],lows=[];
  for(let i=1;i<candles.length-1;i++){
   if(candles[i].high>candles[i-1].high&&candles[i].high>=candles[i+1].high)highs.push(candles[i].high);
   if(candles[i].low<candles[i-1].low&&candles[i].low<=candles[i+1].low)lows.push(candles[i].low);
  }
  if(highs.length<2||lows.length<2)return{bias:'neutral',text:'Not enough confirmed swing points'};
  const hh=highs.at(-1)>highs.at(-2),lh=highs.at(-1)<highs.at(-2),hl=lows.at(-1)>lows.at(-2),ll=lows.at(-1)<lows.at(-2);
  if(hh&&hl)return{bias:'bullish',text:'Higher highs and higher lows'};
  if(lh&&ll)return{bias:'bearish',text:'Lower highs and lower lows'};
  return{bias:'neutral',text:'Mixed swing structure'};
 }
 function analyze(rawCandles,direction,source){
  const valid=rawCandles.filter(c=>[c.open,c.high,c.low,c.close].every(v=>Number.isFinite(Number(v)))&&Number(c.time)>0)
   .map(c=>({time:Number(c.time),open:Number(c.open),high:Number(c.high),low:Number(c.low),close:Number(c.close)}))
   .sort((a,b)=>a.time-b.time);
  if(valid.length<35)throw Error('At least 35 valid candles are required for EMA, MACD and structure analysis.');
  const duration=intervalMs[marketInterval]||60000,now=Date.now();
  const closed=valid.filter(c=>c.time*1000+duration<=now);
  const forming=valid.filter(c=>c.time*1000+duration>now);
  if(closed.length<35)throw Error('Waiting for enough fully closed candles. Please try again shortly.');
  const candles=closed.slice(-120),closes=candles.map(c=>c.close),last=candles.at(-1),prev=candles.at(-2);
  const e9=ema(closes,9),e21=ema(closes,21),ema9=e9.at(-1),ema21=e21.at(-1);
  const trendBias=ema9>ema21?'bullish':ema9<ema21?'bearish':'neutral';
  const trend={bias:trendBias,value:'EMA 9 '+fmtPrice(ema9)+' · EMA 21 '+fmtPrice(ema21),explain:trendBias==='bullish'?'EMA 9 is above EMA 21.':trendBias==='bearish'?'EMA 9 is below EMA 21.':'The short and medium EMAs are level.'};
  const momentumPct=(last.close/candles.at(-6).close-1)*100;
  const priorMomentumPct=(candles.at(-6).close/candles.at(-11).close-1)*100;
  const momentumAcceleration=momentumPct-priorMomentumPct;
  const momentumBias=momentumPct>0.015&&momentumAcceleration>0?'bullish':momentumPct< -0.015&&momentumAcceleration<0?'bearish':'neutral';
  const momentum={bias:momentumBias,value:(momentumPct>=0?'+':'')+momentumPct.toFixed(3)+'% · acceleration '+(momentumAcceleration>=0?'+':'')+momentumAcceleration.toFixed(3)+'%',explain:momentumBias==='bullish'?'Upward price momentum is positive and accelerating.':momentumBias==='bearish'?'Downward price momentum is negative and accelerating.':'Momentum is flat or losing directional acceleration.'};
  const rsiValue=rsi(closes),rsiBias=rsiValue>55&&rsiValue<70?'bullish':rsiValue<45&&rsiValue>30?'bearish':'neutral';
  const rsiItem={bias:rsiBias,value:'RSI '+rsiValue.toFixed(1),explain:rsiValue>=70?'RSI is overbought; fresh upside confirmation is limited.':rsiValue<=30?'RSI is oversold; fresh downside confirmation is limited.':rsiBias==='bullish'?'RSI is above its neutral zone.':rsiBias==='bearish'?'RSI is below its neutral zone.':'RSI is near its neutral zone.'};
  const macdLine=ema(closes,12),ema26=ema(closes,26);
  const macdValues=closes.map((_,i)=>macdLine[i]!==undefined&&ema26[i]!==undefined?macdLine[i]-ema26[i]:null);
  const macdSeries=macdValues.filter(v=>v!==null),signalSeries=ema(macdSeries,9);
  const macd=macdSeries.at(-1),signal=signalSeries.at(-1),hist=macd-signal,prevHist=macdSeries.length>1?macdSeries.at(-2)-signalSeries.at(-2):hist;
  const macdBias=hist>0&&hist>=prevHist?'bullish':hist<0&&hist<=prevHist?'bearish':'neutral';
  const macdItem={bias:macdBias,value:'MACD '+macd.toFixed(6)+' · Signal '+signal.toFixed(6)+' · Histogram '+hist.toFixed(6),explain:macdBias==='bullish'?'MACD histogram is positive and expanding.':macdBias==='bearish'?'MACD histogram is negative and expanding downward.':'MACD histogram is mixed or weakening.'};
  const structure=marketStructure(candles.slice(-30));
  const structureItem={...structure,name:'Market Structure',value:structure.text,explain:structure.text+'.'};
  const range=Math.max(0,last.high-last.low),body=Math.abs(last.close-last.open),bodyRatio=range?body/range:0;
  const candleBias=bodyRatio<0.15?'neutral':last.close>last.open?'bullish':last.close<last.open?'bearish':'neutral';
  const candleItem={bias:candleBias,value:(last.close>last.open?'Bullish':last.close<last.open?'Bearish':'Doji')+' · '+Math.round(bodyRatio*100)+'% body',explain:candleBias==='bullish'?'The last closed candle has a meaningful green body.':candleBias==='bearish'?'The last closed candle has a meaningful red body.':'The last candle body is small relative to its range.'};
  const items=[
   {name:'Trend (EMA 9/21)',...trend},
   {name:'Momentum',...momentum},
   {name:'RSI (14)',...rsiItem},
   {name:'MACD',...macdItem},
   {name:'Market Structure',...structureItem},
   {name:'Candle Body',...candleItem}
  ];
  const wanted=direction.toLowerCase(),matched=items.filter(item=>item.bias===wanted).length,score=Math.round(matched/6*100);
  const strength=score>=75?'STRONG':score>=50?'MODERATE':'WEAK';
  const matches=items.filter(item=>item.bias===wanted).map(item=>item.name);
  const disagrees=items.filter(item=>item.bias!==wanted).map(item=>item.name);
  const candleDirection=candleBias==='bullish'?'green/bullish':candleBias==='bearish'?'red/bearish':'neutral';
  const explanation='Last confirmed candle is '+candleDirection+'. '+matched+'/6 indicators align with '+direction+'. '+(disagrees.length?'Caution: '+disagrees.join(', ')+' do not confirm this direction.':'All six indicators currently align; this is still not a guarantee.');
  return {direction,score,strength,items,explanation,price:last.close,candleTime:last.time,closedCount:closed.length,source:source||'Twelve Data',formingCandle:forming.length>0,formingTime:forming.length?forming.at(-1).time:null,marketSymbol,marketInterval,analysisTime:Date.now()};
 }
 function renderResult(result){
  if(!result||!modal)return;
  lastAnalysis=result;lastResultAt=Date.now();confirming=false;
  const rows=result.items.map(item=>{
   const bias=item.bias==='bullish'?'bullish':item.bias==='bearish'?'bearish':'neutral';
   return '<div class="ai-result-indicator '+bias+'"><span class="ai-result-dot '+bias+'"></span><strong>'+safe(item.name)+'</strong><span class="ai-result-indicator-copy">'+safe(item.explain)+'</span></div>';
  }).join('');
  const amount=Number($('amount')?.value||100),min=100,max=100000;
  const view=modal.querySelector('.ai-scanner-result-view');
  view.innerHTML=
   '<div class="ai-result-signal '+result.direction.toLowerCase()+'">'+
    '<div class="ai-result-direction-icon">'+(result.direction==='BUY'?'↗':'↘')+'</div>'+
    '<div class="ai-result-signal-copy"><h3>'+result.direction+'</h3><strong>'+result.strength+' · '+result.score+'%</strong></div>'+
   '</div>'+
   '<div class="ai-result-alignment-track"><i style="width:'+result.score+'%"></i></div>'+
   '<p class="ai-result-explanation">'+safe(result.explanation)+'</p>'+
   '<section class="ai-result-indicators">'+rows+'</section>'+
   '<p class="ai-result-risk">Technical analysis estimate, not financial advice. Markets can move against any signal.</p>'+
   '<div class="ai-result-divider"></div>'+
   '<div class="ai-result-alignment"><span>SIGNAL ALIGNMENT</span><strong>'+result.score+'%</strong></div>'+
   '<section class="ai-result-stake"><label for="ai-scan-amount">TRADE AMOUNT</label><div class="ai-result-stake-field"><span>KSh</span><input id="ai-scan-amount" data-scan-amount type="number" inputmode="numeric" min="'+min+'" max="'+max+'" step="1" value="'+safe(String(amount))+'"></div><small>100 – 100,000 KSh · Amount stays synced with the main trade selector.</small></section>'+
   '<button type="button" class="ai-result-execute '+result.direction.toLowerCase()+'" data-scan-execute>Execute Trade →</button>'+
   '<button type="button" class="ai-result-refresh" data-scan-refresh>Refresh analysis</button>'+
   '<div class="ai-result-refresh-status" data-scan-stale hidden></div><div class="ai-result-confirm" hidden></div>';
  view.hidden=false;modal.querySelector('.ai-scanner-progress-view').hidden=true;modal.querySelector('.ai-scanner-select-view').hidden=true;
 }
 function showConfirmation(){
  if(!lastAnalysis)return;
  const amount=Number($('amount')?.value||0),usd=amountUsdFromField(),min=minStakeUsd(),max=maxStakeUsd();
  if(!Number.isFinite(amount)||amount<100||amount>100000||usd<min||usd>max){window.alert('Choose a trade amount between KSh 100 and KSh 100,000.');return;}
  if(accountMode==='live'){window.alert('Live order execution is not connected. Switch to DEMO to place a practice trade.');return;}
  const panel=modal.querySelector('.ai-result-confirm');
  panel.innerHTML='<div><strong>Confirm '+lastAnalysis.direction+' demo trade?</strong><p>Instrument: '+safe(marketSymbol)+' · Amount: KSh '+amount.toLocaleString('en-KE')+'. This will use your existing demo trading engine.</p></div><div class="ai-result-confirm-actions"><button type="button" data-scan-cancel-confirm>Cancel</button><button type="button" data-scan-confirm>Confirm trade</button></div>';
  panel.hidden=false;confirming=true;
  modal.querySelector('[data-scan-execute]').disabled=true;
  panel.scrollIntoView({behavior:'smooth',block:'nearest'});
 }
 async function confirmTrade(){
  if(!lastAnalysis||!confirming)return;
  if(Date.now()-lastResultAt>20000){
   confirming=false;runScan(lastDirection);
   window.alert('The analysis is older than 20 seconds. A fresh scan is required before confirming.');
   return;
  }
  const button=modal.querySelector('[data-scan-confirm]');
  const panel=modal.querySelector('.ai-result-confirm');
  panel?.querySelector('.ai-result-confirm-error')?.remove();
  if(button){button.disabled=true;button.textContent='Executing…';}
  const showExecutionError=message=>{
   if(button){button.disabled=false;button.textContent='Try again';}
   if(!panel)return;
   let errorNode=panel.querySelector('.ai-result-confirm-error');
   if(!errorNode){errorNode=document.createElement('p');errorNode.className='ai-result-confirm-error';panel.appendChild(errorNode);}
   errorNode.textContent=String(message||'The demo trade could not be completed. Please try again.');
  };
  try{
   const success=await executeTrade(lastAnalysis.direction.toLowerCase());
   if(success){close();}
   else{
    const reason=String($('trade-message')?.textContent||'').trim();
    showExecutionError(reason||'The demo trade could not be completed. Please try again.');
   }
  }catch(error){
   showExecutionError(error.message||'The demo trade could not be completed. Please try again.');
  }
 }
 async function runScan(direction,silent=false){
  lastDirection=direction;const token=++scanToken;if(!silent){confirming=false;clearInterval(resultRefreshTimer);showProgress(direction);}
  try{
   const symbol=marketSymbol,interval=marketInterval;
   const response=await fetch(API_BASE+'/api/market/candles?symbol='+encodeURIComponent(symbol)+'&interval='+encodeURIComponent(interval)+'&limit=250',{cache:'no-store'});
   let data={};try{data=await response.json()}catch{}
   if(!response.ok)throw Error(data.error||'Live market candles are currently unavailable.');
   const result=analyze(Array.isArray(data.candles)?data.candles:[],direction,data.source);
   if(token!==scanToken||!modal?.classList.contains('is-open'))return;
   renderResult(result);
   resultRefreshTimer=setInterval(()=>{
    if(modal?.classList.contains('is-open')&&!confirming&&modal.querySelector('.ai-scanner-result-view')&&!modal.querySelector('.ai-scanner-result-view').hidden)runScan(lastDirection,true);
   },16000);
  }catch(error){
   if(token!==scanToken||!modal?.classList.contains('is-open'))return;
   if(silent){
    const stale=modal.querySelector('[data-scan-stale]');if(stale){stale.hidden=false;stale.textContent='Market refresh failed. This analysis may be stale — refresh before trading.';}
    const execute=modal.querySelector('[data-scan-execute]');if(execute)execute.disabled=true;
    return;
   }
   const progress=modal.querySelector('.ai-scanner-progress-view');
   progress.innerHTML='<div class="ai-scanner-error-mark">!</div><h3>Scan could not be completed</h3><p>'+safe(error.message||'Market analysis is temporarily unavailable.')+'</p><button type="button" class="ai-scanner-back" data-scan-back>← Back to scan choices</button>';
  }
 }
 launcher.addEventListener('click',open);
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&modal?.classList.contains('is-open'))close();});
})();
function ensureTradeToast(){
 let toast=$('trade-toast');if(toast)return toast;
 toast=document.createElement('aside');toast.id='trade-toast';toast.className='trade-toast hidden';toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');
 toast.innerHTML='<span class="trade-toast-icon" aria-hidden="true">✓</span><div class="trade-toast-copy"><strong id="trade-toast-title"></strong><span id="trade-toast-asset"></span><b id="trade-toast-detail"></b></div>';
 document.body.appendChild(toast);return toast;
}
let tradeToastTimer=null;
function showTradeToast(title,asset,detail,kind='success',smallSuffix='',smallTitleSuffix=''){
 const toast=ensureTradeToast();if(tradeToastTimer)clearTimeout(tradeToastTimer);
 toast.className='trade-toast '+(kind==='error'?'trade-toast-error':'trade-toast-success');
 const titleElement=$('trade-toast-title');titleElement.replaceChildren(document.createTextNode(title));
 if(smallTitleSuffix){const titleSuffix=document.createElement('span');titleSuffix.className='trade-toast-detail-note';titleSuffix.textContent=smallTitleSuffix;titleElement.append(document.createTextNode(' '),titleSuffix);}
 $('trade-toast-asset').textContent=asset;
 const detailElement=$('trade-toast-detail');detailElement.replaceChildren(document.createTextNode(detail));
 if(smallSuffix){const suffix=document.createElement('span');suffix.className='trade-toast-detail-note';suffix.textContent=smallSuffix;detailElement.append(document.createTextNode(' '),suffix);}
 toast.classList.remove('hidden');
 tradeToastTimer=setTimeout(()=>toast.classList.add('hidden'),3000);
}
function showDepositNotification(title,detail,kind='success'){
 showTradeToast(title,'M-PESA DEPOSIT',detail,kind);
 const toast=$('trade-toast');if(toast)toast.style.zIndex='1501';
 if(tradeToastTimer)clearTimeout(tradeToastTimer);
 tradeToastTimer=setTimeout(()=>{if(toast){toast.classList.add('hidden');toast.style.zIndex=''}},6000);
}
function updateCurrentTradeCard({side,asset,stakeUsd,entryPrice,progress,profitUsd,remaining}){
 const card=$('current-trade-card');if(!card)return;
 card.classList.remove('hidden');
 $('current-trade-direction').textContent=side.toUpperCase()+' '+asset;
 $('current-trade-entry').textContent=Number(entryPrice).toFixed(5);
 $('current-trade-invested').textContent=money(stakeUsd);
 $('current-trade-duration').textContent='6s';
 $('current-trade-pnl').textContent='+'+money(profitUsd);
 $('current-trade-return').textContent=money(stakeUsd+profitUsd);
 $('current-trade-countdown').textContent=remaining+'s';
 $('current-trade-progress').style.width=(progress*100).toFixed(1)+'%';
 $('current-trade-state').textContent='PROCESSING TRADE (6S)';
}
async function executeTrade(requestedSide=side){
 if(tradeInProgress)return false;
 side=requestedSide;setSide(side);
 if(!session){showAccountRequired();return false}
 if(accountMode==='live'&&(!Number.isFinite(liveTestBalance)||liveTestBalance<=0)){
  $('trade-message').textContent='Your virtual LIVE test balance is KSh 0.00. Make a verified deposit to receive test credits.';
  showLiveDepositModal();return false;
 }
 if(!Number.isFinite(kesPerUsd)||kesPerUsd<=0){$('trade-message').textContent='Preparing KSh conversion. Please wait before placing a trade.';loadExchangeRate();return false}
 const amount=amountUsdFromField();
 if(!Number.isFinite(amount)||amount<minStakeUsd()||amount>maxStakeUsd()){$('trade-message').textContent='Choose an amount between '+money(minStakeUsd())+' and '+money(maxStakeUsd())+' (KES equivalent).';return false}
 const live=accountMode==='live',stakeKes=Math.round(amount*kesPerUsd*100)/100;
 if(live&&stakeKes>liveTestBalance){$('trade-message').textContent='Your LIVE test balance is '+formatKesBalance(liveTestBalance)+'. Reduce the trade amount or deposit to add more virtual credits.';return false}
 tradeInProgress=true;syncTradeButton();$('trade-message').textContent='';
 let progressTimer=null,tradeCompleted=false;
 try{
  const opened=await api(live?'/api/live-test/trades':'/api/trades',{method:'POST',body:JSON.stringify({side,amount,symbol:marketSymbol})});
  if(live){liveTestBalance=Number(opened.balanceKes??liveTestBalance);renderWallet()}else{try{await loadWallet()}catch{}}
  const entryPrice=Number(opened.referencePrice??opened.trade?.entry_price??100),asset=marketSymbol;
  if(live)showTradeToast('LIVE',asset,side.toUpperCase()+' '+formatKesBalance(stakeKes)+' ·','success','s.m','t');
  else showTradeToast('Demo trade opened',asset,side.toUpperCase()+' '+money(amount)+' · SIMULATED');
  const card=$('current-trade-card');if(card)card.classList.remove('hidden');
  const durationMs=6000,startedAt=Date.now();
  const projectedProfit=live?0:Number(opened.rewardUsd??opened.trade?.simulation_metadata?.rewardUsd);
  if(!live&&(!Number.isFinite(projectedProfit)||projectedProfit<0))throw Error('The server did not return the saved demo reward. Please try again.');
  const renderProgress=()=>{
   const elapsed=Math.min(durationMs,Date.now()-startedAt),progress=elapsed/durationMs;
   const remaining=Math.ceil(Math.max(0,durationMs-elapsed)/1000);
   updateCurrentTradeCard({side,asset,stakeUsd:amount,entryPrice,progress,profitUsd:projectedProfit*progress,remaining});
   if(live)$('current-trade-state').textContent='S.M Live T · '+remaining+'S';
  };
  renderProgress();progressTimer=setInterval(renderProgress,100);
  const settlePath=live?'/api/live-test/trades/'+encodeURIComponent(opened.trade.id)+'/settle':'/api/trades/'+encodeURIComponent(opened.trade.id)+'/settle';
  const settlementPromise=api(settlePath,{method:'POST',body:JSON.stringify({})});
  const [closed]=await Promise.all([settlementPromise,wait(durationMs)]);
  if(progressTimer){clearInterval(progressTimer);progressTimer=null}
  let pnl,profitDisplay;
  if(live){pnl=Number(closed.trade.pnl_kes||0);profitDisplay=pnl/(kesPerUsd||1);liveTestBalance=Number(closed.balanceKes??liveTestBalance);renderWallet()}
  else{pnl=Number(closed.trade.virtual_pnl_usd||0);profitDisplay=pnl}
  updateCurrentTradeCard({side,asset,stakeUsd:amount,entryPrice,progress:1,profitUsd:profitDisplay,remaining:0});
  $('current-trade-pnl').textContent=(profitDisplay>0?'+':'')+(live?formatKesBalance(pnl):money(pnl));
  $('current-trade-return').textContent=live?formatKesBalance(Math.max(0,stakeKes+pnl)):money(amount+pnl);
  await (live?loadLiveTestWallet():loadWallet());await refreshPositions();if($('history-list'))await refreshHistory();
  $('current-trade-card').classList.add('hidden');
  if(live){
   const won=pnl>0;
   showTradeToast(won?'LIVE t.win':'LIVE t.loss',asset,(pnl>0?'+':'')+formatKesBalance(pnl)+' ·',won?'success':'error','v.r only');
   $('trade-message').textContent=won?'Simulated LIVE test win. No real market order was placed.':'Simulated LIVE test loss. Only virtual test credits were affected.';
  }else{
   showTradeToast('Demo trade closed',asset,(pnl>0?'+':'')+money(pnl));
   $('trade-message').textContent='Demo trade closed successfully.';
  }
  tradeCompleted=true;
  return true;
 }catch(e){
  if(progressTimer)clearInterval(progressTimer);
  const card=$('current-trade-card');if(card)card.classList.add('hidden');
  showTradeToast('Trade needs attention',live?'WORLDFOREX254 LIVE test':'WORLDFOREX254 demo order',e.message||'The order could not be completed.','error');
  $('trade-message').textContent=e.message;await refreshPositions();
  return false;
 }finally{tradeInProgress=false;syncTradeButton();if(tradeCompleted)window.dispatchEvent(new Event('wf-trade-finished'));}
}

function showAccountRequired(){
 if($('drawer').classList.contains('open'))showDrawer(false);
 let modal=$('account-required-dialog');
 if(!modal){
  modal=document.createElement('div');modal.id='account-required-dialog';modal.className='visitor-dialog-backdrop';
  modal.innerHTML='<section class="visitor-dialog" role="dialog" aria-modal="true" aria-labelledby="visitor-dialog-title"><button type="button" class="visitor-close" aria-label="Close">×</button><div class="visitor-lock" aria-hidden="true"><img src="/branding/logo/logo.jpg" alt=""></div><h2 id="visitor-dialog-title">Account required</h2><p>Sign in or create an account to access this feature.</p><button type="button" class="visitor-create">Create account</button><button type="button" class="visitor-signin">Sign in</button><button type="button" class="visitor-dismiss">Continue exploring</button></section>';
  document.body.appendChild(modal);
  const close=()=>{modal.remove();document.removeEventListener('keydown',escape);};
  const escape=e=>{if(e.key==='Escape')close();};
  document.addEventListener('keydown',escape);
  modal.addEventListener('click',e=>{if(e.target===modal||e.target.closest('.visitor-close,.visitor-dismiss'))close();else if(e.target.closest('.visitor-create,.visitor-signin')){const mode=e.target.closest('.visitor-create')?'register':'login';close();authOpen(mode);}});
 }
 modal.querySelector('.visitor-create').focus();
}
$('header-sign-in').onclick=()=>authOpen('login');
$('header-sign-up').onclick=()=>authOpen('register');
const authClose=document.createElement('button');
authClose.type='button';authClose.className='visitor-auth-close';authClose.setAttribute('aria-label','Back to dashboard');authClose.textContent='×';
$('auth').querySelector('.auth-card-wide').prepend(authClose);
authClose.onclick=()=>{if(inviteFlow||recoveryFlow)return;$('auth').classList.add('hidden');$('auth-message').textContent='';};
function showDrawer(open){
 const drawer=$('drawer'),backdrop=$('drawer-backdrop');
 drawer.classList.toggle('open',open);backdrop.classList.toggle('hidden',!open);
 drawer.setAttribute('aria-hidden',String(!open));backdrop.setAttribute('aria-hidden',String(!open));
 document.body.classList.toggle('drawer-open',open);
 if(open){$('menu-close').focus()}else{$('menu-open')?.focus()}
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('drawer').classList.contains('open'))showDrawer(false)});
$('drawer').addEventListener('click',e=>{const b=e.target.closest('button[data-page]');if(b&&b.dataset.page)showDrawer(false)});
 $('account-settings-toggle')?.addEventListener('click',()=>{accountSettingsExpanded=!accountSettingsExpanded;const button=$('account-settings-toggle'),submenu=$('account-settings-submenu');button.setAttribute('aria-expanded',String(accountSettingsExpanded));button.classList.toggle('expanded',accountSettingsExpanded);submenu.classList.toggle('expanded',accountSettingsExpanded);submenu.setAttribute('aria-hidden',String(!accountSettingsExpanded));submenu.inert=!accountSettingsExpanded;});

$('menu-open').onclick=()=>showDrawer(true);$('menu-close').onclick=()=>showDrawer(false);$('drawer-backdrop').onclick=()=>showDrawer(false);$('mobile-more')?.addEventListener('click',()=>showDrawer(true));
$('withdraw-support-float')?.addEventListener('click',()=>openPage('support'));
function maskDepositPhone(value){
 const raw=String(value||'').trim();if(!raw)return 'No saved phone number';
 const digits=raw.replace(/\D/g,'');if(digits.length<7)return '••••••••';
 return digits.slice(0,4)+'***'+digits.slice(-3);
}
function closeLiveDepositModal(){
 const modal=$('live-deposit-redesign');if(modal)modal.remove();
}
function showLiveDepositModal(){
 if($('live-deposit-redesign'))return;
 const savedPhone=String(accountProfile?.phone_e164||session?.user?.user_metadata?.phone_e164||session?.user?.user_metadata?.phone||'').trim();
 const masked=maskDepositPhone(savedPhone);
 const modal=document.createElement('div');modal.id='live-deposit-redesign';modal.className='wf-deposit-overlay';modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-labelledby','wf-deposit-title');
 modal.innerHTML='<section class="wf-deposit-modal"><button type="button" class="wf-deposit-close" aria-label="Close deposit popup">×</button><header class="wf-deposit-header"><h2 id="wf-deposit-title">Fund your account</h2><p>Make your first deposit and get up to 200% bonus!</p></header><section class="wf-deposit-promo"><h3>🎁 Get up to 200% bonus on your first deposit</h3><p>The bigger your first deposit, the bigger your bonus.</p><div class="wf-deposit-tiers"><div><b>50%</b><small>KSh 500+</small></div><div><b>100%</b><small>KSh 1,000+</small></div><div><b>200%</b><small>KSh 5,000+</small></div></div><div class="wf-deposit-bonus-note">No bonus below KSh 500. Deposit KSh 500 or more to get a 50% bonus.</div></section><section class="wf-deposit-amount"><label for="wf-deposit-amount">AMOUNT (KES)</label><div class="wf-deposit-input"><span>KSh</span><input id="wf-deposit-amount" type="number" inputmode="numeric" min="300" max="100000" step="1" value="300"></div><div class="wf-deposit-quick"><button type="button" data-wf-amount="300" class="selected">300</button><button type="button" data-wf-amount="500">500</button><button type="button" data-wf-amount="1000">1,000</button><button type="button" data-wf-amount="2000">2,000</button></div><small class="wf-deposit-limits">Min KSh 300 · Max KSh 100,000</small></section><section class="wf-deposit-method"><label>PAY WITH</label><div class="wf-deposit-methods"><button type="button" data-wf-method="mpesa" class="selected"><b>M</b><span>M-Pesa</span></button><button type="button" data-wf-method="crypto"><b>₿</b><span>Crypto</span></button><button type="button" data-wf-method="tigo"><b>T</b><span>Tigo Pesa</span></button><button type="button" data-wf-method="airtel"><b>A</b><span>Airtel</span></button></div><p class="wf-deposit-phone-note" id="wf-deposit-phone-note">The M-Pesa prompt goes to '+safe(masked)+'.</p></section><button type="button" class="wf-deposit-primary" id="wf-deposit-continue">Deposit KSh 300 via M-Pesa</button><button type="button" class="wf-deposit-later">Maybe later</button></section>';
 document.body.appendChild(modal);
 const amount=modal.querySelector('#wf-deposit-amount'),continueButton=modal.querySelector('#wf-deposit-continue'),phoneNote=modal.querySelector('#wf-deposit-phone-note');let method='mpesa';
 const methodNames={mpesa:'M-Pesa',crypto:'Crypto',tigo:'Tigo Pesa',airtel:'Airtel'};
 const refresh=()=>{const n=Number(amount.value),valid=Number.isInteger(n)&&n>=300&&n<=100000;continueButton.textContent='Deposit '+(valid?'KSh '+n.toLocaleString('en-KE'):'KSh —')+' via '+methodNames[method];continueButton.disabled=!valid;phoneNote.textContent=method==='mpesa'?'The M-Pesa prompt goes to '+masked+'.':methodNames[method]+' deposits are not available yet. You can continue to the deposit page to view available options.';modal.querySelectorAll('[data-wf-amount]').forEach(b=>b.classList.toggle('selected',Number(b.dataset.wfAmount)===n));};
 modal.querySelectorAll('[data-wf-amount]').forEach(b=>b.addEventListener('click',()=>{amount.value=b.dataset.wfAmount;refresh()}));
 modal.querySelectorAll('[data-wf-method]').forEach(b=>b.addEventListener('click',()=>{method=b.dataset.wfMethod;modal.querySelectorAll('[data-wf-method]').forEach(x=>x.classList.toggle('selected',x===b));refresh()}));
 amount.addEventListener('input',refresh);
 modal.querySelector('.wf-deposit-close').onclick=closeLiveDepositModal;modal.querySelector('.wf-deposit-later').onclick=closeLiveDepositModal;
 modal.addEventListener('click',e=>{if(e.target===modal)closeLiveDepositModal()});
 continueButton.onclick=()=>{const n=Number(amount.value);if(!Number.isInteger(n)||n<300||n>100000)return;pendingDepositPrefill={amount:n,method,phone:savedPhone};closeLiveDepositModal();openPage('deposit');};
 const esc=e=>{if(e.key==='Escape'){closeLiveDepositModal();document.removeEventListener('keydown',esc)}};document.addEventListener('keydown',esc);
 refresh();continueButton.focus();
}
function setAccountMode(m){accountMode=m;const live=m==='live';liveZeroPromptShownForSwitch=false;closeLiveDepositModal();$('demo-mode').classList.toggle('active',!live);$('live-mode').classList.toggle('active',live);$('demo-mode').setAttribute('aria-pressed',String(!live));$('live-mode').setAttribute('aria-pressed',String(live));$('account-mode-label').textContent=live?'LIVE TEST':'DEMO';$('account-description').textContent=live?'Six-second virtual trading · no broker connection or cash-value trading.':'Practice trading with separate demo credits.';$('market-status').classList.toggle('live-unavailable',false);$('market-status').textContent=live?'LIVE TEST · SIMULATED':'Demo account';refreshCurrencyLabels();renderWallet();syncTradeButton();historyData.trades=null;if(live&&session){loadLiveTestWallet().then(balance=>{if(accountMode==='live'&&balance<=0&&!liveZeroPromptShownForSwitch){liveZeroPromptShownForSwitch=true;showLiveDepositModal()}}).catch(error=>{liveTestBalance=null;renderWallet();console.warn('[LIVE test wallet] Could not refresh balance:',error.message)});refreshPositions()}if(currentPageId==='history')loadHistoryTab('trades',true);}
$('demo-mode').onclick=()=>setAccountMode('demo');$('live-mode').onclick=()=>setAccountMode('live');$('header-deposit').onclick=()=>openPage('deposit');
const pages={'admin-access':['Administrator access','Manage administrator accounts and secure deposit sharing.'],'admin-live-credit':['Credit LIVE balance','Issue and review virtual LIVE trading balance credits.'],'admin-analyst':['AI Analyst','Private WORLD FOREX 254 business intelligence and reports.'],profile:['Profile','Account details and preferences.'],'change-name':['Change Name','Update your display name.'],'change-password':['Change Password','Update your account password.'],'change-phone':['Change Phone Number','Update the M-Pesa phone number linked to your account.'],deposit:['Deposit','Funding options and account availability.'],withdraw:['Withdraw Funds','Withdraw to M-Pesa or your linked bank account.'],admin:['WORLDFOREX254 ADMIN','Merchant payments, customer deposits and administration.'],'admin-users':['User Management','Registered customers and incomplete registration attempts.'],history:['History','Review your previous trades and results.'],referrals:['Referrals','Referral programme information.'],support:['Support','Help and account assistance.'],bonus:['Bonus Center','Redeem promo codes and claim your bonuses.'],'how-to-trade':['How to trade','Order types, position sizing and platform basics.']};
function renderDepositPage(){
 return '<div class="deposit-page-shell">'+
 '<section class="deposit-balance-card"><span>LIVE TEST Wallet Balance</span><strong id="live-test-wallet-balance">KSh —</strong><small>Virtual test credits · no cash value</small></section>'+
 '<section class="deposit-bonus-card"><h3>🎁 Get up to 200% bonus on your first deposit</h3><p>The bigger your first deposit, the bigger your bonus.</p><div class="deposit-bonus-tiers"><div><b>50%</b><small>KSh 500+</small></div><div><b>100%</b><small>KSh 1,000+</small></div><div><b>200%</b><small>KSh 5,000+</small></div></div><div class="deposit-bonus-note">No bonus below KSh 500. Deposit KSh 500 or more to get a <b>50% bonus.</b><small>Promotion preview — bonus eligibility and fulfilment are not yet enabled.</small></div></section>'+
 '<section id="deposit-flow-card" class="deposit-flow-card"><div class="deposit-form-view"><label for="deposit-page-amount">AMOUNT (KES)</label><div class="deposit-input-wrap"><span>KSh</span><input id="deposit-page-amount" type="number" inputmode="numeric" min="300" max="100000" step="1" value="300"></div><div class="deposit-quick-amounts"><button type="button" data-deposit-amount="300">300</button><button type="button" data-deposit-amount="500">500</button><button type="button" data-deposit-amount="1000">1,000</button><button type="button" data-deposit-amount="2000">2,000</button></div><div id="deposit-phone-fields"><label for="deposit-page-phone">M-PESA PHONE NUMBER</label><div class="deposit-input-wrap"><input id="deposit-page-phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="07XXXXXXXX or 2547XXXXXXXX"></div><p class="deposit-form-help">Enter the number that should receive the STK Push.</p></div><div class="deposit-method-label">PAY WITH</div><div class="deposit-method-options" role="group" aria-label="Choose payment method"><button type="button" class="deposit-method-option active" data-payment-method="mpesa"><span class="method-symbol">M</span><span>M-Pesa</span><small>Available</small></button><button type="button" class="deposit-method-option" data-payment-method="crypto"><span class="method-symbol">₿</span><span>Crypto</span><small>Coming soon</small></button><button type="button" class="deposit-method-option" data-payment-method="tigo"><span class="method-symbol">T</span><span>Tigo Pesa</span><small>Coming soon</small></button><button type="button" class="deposit-method-option" data-payment-method="airtel"><span class="method-symbol">A</span><span>Airtel Money</span><small>Coming soon</small></button></div><div id="deposit-method-notice" class="deposit-method-notice" aria-live="polite"></div><p id="deposit-page-error" class="deposit-form-error" aria-live="polite"></p><button id="deposit-page-submit" class="deposit-primary-btn" type="button">Deposit KSh 5 via M-Pesa</button><small class="deposit-limits">Minimum KSh 300 · Maximum KSh 100,000</small></div></section></div>';
}
function initDepositPage(){
 const root=$('deposit-flow-card');if(!root)return;
 const amount=$('deposit-page-amount'),phone=$('deposit-page-phone'),submit=$('deposit-page-submit'),error=$('deposit-page-error'),phoneFields=$('deposit-phone-fields'),methodNotice=$('deposit-method-notice');let selectedMethod=pendingDepositPrefill?.method||'mpesa';if(pendingDepositPrefill){amount.value=String(pendingDepositPrefill.amount||300);if(pendingDepositPrefill.phone)phone.value=pendingDepositPrefill.phone;pendingDepositPrefill=null;}
 const format=v=>'KSh '+Number(v).toLocaleString('en-KE');
 loadLiveTestWallet().then(balance=>{const el=$('live-test-wallet-balance');if(el)el.textContent=format(balance);}).catch(()=>{const el=$('live-test-wallet-balance');if(el&&liveTestBalance!==null)el.textContent=format(liveTestBalance);});
 const validPhone=()=>/^(?:\+?254|0)?[17]\d{8}$/.test(phone.value.replace(/[\s-]/g,''));
 const validate=()=>{const n=Number(amount.value),ok=Number.isInteger(n)&&n>=300&&n<=100000,ready=selectedMethod==='mpesa';phoneFields.hidden=!ready;submit.disabled=!(ready&&ok&&validPhone());submit.textContent=ready?'Deposit '+(ok?format(n):'KSh —')+' via M-Pesa':selectedMethod==='crypto'?'Crypto deposits coming soon':selectedMethod==='tigo'?'Tigo Pesa deposits coming soon':'Airtel Money coming soon';methodNotice.textContent=ready?'':(selectedMethod==='crypto'?'Crypto deposits are not available yet. Please choose M-Pesa for now.':selectedMethod==='tigo'?'Tigo Pesa deposits are not available yet. Please choose M-Pesa for now.':'Airtel Money deposits are not available yet. Please choose M-Pesa for now.');error.textContent=amount.value&&!ok?'Enter an amount between KSh 300 and KSh 100,000.':(ready&&phone.value&&!validPhone()?'Enter a valid Kenyan M-PESA number.':'');};
 amount.addEventListener('input',validate);phone.addEventListener('input',validate);root.querySelectorAll('[data-payment-method]').forEach(b=>b.addEventListener('click',()=>{selectedMethod=b.dataset.paymentMethod;root.querySelectorAll('[data-payment-method]').forEach(x=>x.classList.toggle('active',x===b));validate();}));
 root.querySelectorAll('[data-deposit-amount]').forEach(b=>b.addEventListener('click',()=>{amount.value=b.dataset.depositAmount;validate()}));
 const showStatus=(kind,title,description,details,actionText,action)=>{
  const icon=kind==='pending'?'<span class="deposit-spinner"></span>':kind==='success'?'<span class="deposit-status-icon success">✓</span>':'<span class="deposit-status-icon failed">▣</span>';
  root.innerHTML='<div class="deposit-result-view '+kind+'">'+icon+'<h2>'+title+'</h2><p>'+description+'</p>'+(details?'<div class="deposit-result-details">'+details+'</div>':'')+(actionText?'<button type="button" id="deposit-result-action" class="deposit-primary-btn">'+actionText+'</button>':'')+'</div>';
  if(actionText){const b=$('deposit-result-action');if(b)b.onclick=action;}
 };
 const restoreForm=()=>{root.innerHTML=renderDepositPage().match(/<section id="deposit-flow-card"[\s\S]*?<\/section>/)[0];initDepositPage();};
 submit.addEventListener('click',async()=>{
  if(submit.disabled)return;
  const kes=Number(amount.value),payer=phone.value.trim();
  showStatus('pending','Waiting for Payment','Check your phone for the M-Pesa prompt. Enter your M-PESA PIN to approve the payment.','<div><span>Amount</span><b>'+format(kes)+'</b></div><div><span>Phone</span><b>'+payer.replace(/(\d{4})\d+(\d{3})/,'$1•••$2')+'</b></div>');
  try{
   const started=await api('/api/deposits/eqopay/stk-push',{method:'POST',body:JSON.stringify({amount:kes,phone:payer})});
   let finalStatus=null;
   for(let attempt=0;attempt<6;attempt++){await wait(12000);const status=await api('/api/deposits/'+encodeURIComponent(started.transactionId)+'/eqopay-status');if(['succeeded','failed','cancelled'].includes(status.status)){finalStatus=status;break}}
   if(finalStatus?.status==='succeeded'){
    realKesBalance=Number(finalStatus.balanceKes??realKesBalance??0);renderWallet();try{await loadRealWallet()}catch{}try{await loadLiveTestWallet()}catch{}
    showStatus('success','Deposit Successful','Eqopay has verified your M-PESA payment. Your separate virtual LIVE test balance has also been updated with non-cash test credits.','<div><span>Amount received</span><b>'+format(finalStatus.amountKes)+'</b></div><div><span>Payment status</span><b>Confirmed</b></div><p class="deposit-safe-note">This deposit is separate from demo trading funds.</p>','Make Another Deposit',restoreForm);
    showDepositNotification('Deposit successful',format(finalStatus.amountKes)+' payment confirmed.','success');
   }else if(finalStatus?.status==='failed'||finalStatus?.status==='cancelled'){
    const reason=finalStatus.message||'The payment was not completed. No deposit was credited.';
    const insufficient=/insufficient|balance/i.test(reason);
    showStatus('failed',insufficient?'Insufficient M-Pesa balance':'Payment Unsuccessful',insufficient?'There was not enough money in your M-PESA account. Nothing was taken. Try a smaller amount or top up first.':reason,'<div><span>Amount</span><b>'+format(kes)+'</b></div><div><span>Payment status</span><b>Not completed</b></div>','Try Again',restoreForm);
    showDepositNotification('Deposit unsuccessful',reason,'error');
   }else{
    showStatus('pending','Payment Still Pending','We are still waiting for M-PESA confirmation. Do not submit another payment yet.','<div><span>Amount</span><b>'+format(kes)+'</b></div><div><span>Phone</span><b>'+payer+'</b></div>','Back to Deposit',restoreForm);
    showDepositNotification('Payment pending','Do not pay again until this request is confirmed.','error');
   }
  }catch(e){
   showStatus('failed','Could Not Start Payment',e.message||'Could not start the M-PESA payment.','<div><span>Amount</span><b>'+format(kes)+'</b></div>','Try Again',restoreForm);
   showDepositNotification('Deposit unsuccessful',e.message||'Could not start payment.','error');
  }
 });
 validate();
}

function renderWithdrawalPage(){
 const savedPhone=String(accountProfile?.phone_e164||'');
 const digits=savedPhone.replace(/\D/g,'');
 const localPhone=digits.startsWith('254')?'0'+digits.slice(3):digits.startsWith('0')?digits:'0'+digits;
 const hasSavedPhone=!!savedPhone;
 const isPhoneVerified=!!(savedPhone&&accountProfile?.phone_verified_at);
 const maskedPhone=hasSavedPhone&&localPhone.length>=10?localPhone.slice(0,4)+'***'+localPhone.slice(-3):'No M-Pesa number saved';
 return `<div class="withdraw-page-shell">
  <section class="withdraw-balance-card"><div class="withdraw-balance-left"><span class="withdraw-currency-icon">KSh</span><div><strong>Available for Withdrawal</strong><small>Verified payout balance unavailable</small></div></div><div class="withdraw-balance-value"><small>KSh</small><strong>—</strong></div></section>
  <div class="withdraw-method-tabs" role="tablist" aria-label="Withdrawal method">
   <button type="button" class="withdraw-method active" data-withdraw-method="mpesa" role="tab" aria-selected="true"><span class="withdraw-method-icon">▣</span><b>M-Pesa</b></button>
   <button type="button" class="withdraw-method" data-withdraw-method="bank" role="tab" aria-selected="false"><span class="withdraw-method-icon">▤</span><b>BANK WITHDRAW</b></button>
  </div>
  <section class="withdraw-form-card" id="withdraw-form-card">
   <div id="withdraw-mpesa-form">
    <label class="withdraw-label" for="withdraw-phone">M-PESA PHONE NUMBER</label><div class="withdraw-readonly-field" id="withdraw-phone">${safe(maskedPhone)}</div>
    <p class="withdraw-help">${isPhoneVerified?'This verified number is saved to your account.':hasSavedPhone?'Your number is saved. SMS verification is not configured, and withdrawals are currently unavailable.':'Save an M-Pesa number in Account Settings. Withdrawals are currently unavailable.'}</p><button class="withdraw-text-link" id="withdraw-update-phone" type="button">${hasSavedPhone?'Edit phone number':'Add phone number'}</button>
    <label class="withdraw-label" for="withdraw-amount">WITHDRAWAL AMOUNT (KES)</label><div class="withdraw-amount-field"><span>KSh</span><input id="withdraw-amount" type="number" inputmode="numeric" min="100" max="150000" step="1" placeholder="Enter amount"></div>
    <div class="withdraw-limits"><span>Min: KSh 100</span><span>Max: KSh 150,000</span></div>
    <div class="withdraw-receive-preview" id="withdraw-mpesa-preview" hidden aria-live="polite">You will receive via M-Pesa <strong id="withdraw-mpesa-preview-amount">KES 0</strong><span class="withdraw-preview-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>
    <button class="withdraw-submit" id="withdraw-mpesa-submit" type="button" disabled>Withdraw to M-Pesa</button>
    <p class="withdraw-processing-copy">This is an amount preview only. M-Pesa withdrawals are not enabled, so no payout will be processed.</p>
   </div>
   <div id="withdraw-bank-form" hidden>
    <div class="bank-card-heading"><span class="bank-link-icon" aria-hidden="true">↗</span><h3>Bank payout details</h3></div>
    <p class="bank-warning">Enter your Bank details. Check the details carefully because the withdraw cannot be reversed (format 0040 XXXX XXXX XX).</p>
    <div class="bank-fields">
     <div class="bank-field"><label class="withdraw-label" for="bank-name">BANK NAME</label><input id="bank-name" class="bank-input" type="text" maxlength="80" autocomplete="organization" placeholder="e.g. KCB, Equity, Cooperative"></div>
     <div class="bank-field"><label class="withdraw-label" for="bank-account-holder">ACCOUNT HOLDER FULL NAME</label><input id="bank-account-holder" class="bank-input" type="text" maxlength="120" autocomplete="name" placeholder="As shown on your bank account"></div>
     <div class="bank-field"><label class="withdraw-label" for="bank-account-number">ACCOUNT NUMBER</label><input id="bank-account-number" class="bank-input" type="text" inputmode="numeric" autocomplete="off" maxlength="28" placeholder="0040 1234 5678 90" aria-describedby="bank-account-help"></div>
    </div>
    <p class="bank-input-help" id="bank-account-help">Enter digits only or separate groups with spaces. Leading zeros are preserved.</p>
    <button class="bank-save-button" id="bank-save-details" type="button" disabled>Save bank details</button>
    <p class="bank-save-status" id="bank-save-status" role="status" aria-live="polite"></p>
    <section class="withdraw-form-card bank-amount-card">
     <label class="withdraw-label" for="withdraw-bank-amount">WITHDRAWAL AMOUNT (KES)</label>
     <div class="withdraw-amount-field"><span>KSh</span><input id="withdraw-bank-amount" type="number" inputmode="numeric" min="100" max="150000" step="1" placeholder="100"></div>
     <div class="withdraw-limits"><span>Min: KSh 100</span><span>Max: KSh 150,000</span></div>
     <button class="withdraw-submit bank-withdraw-submit" id="withdraw-bank-submit" type="button" disabled>Withdraw to Bank</button>
     <p class="withdraw-unavailable-note" id="withdraw-bank-feedback" role="status" aria-live="polite" hidden>Bank withdrawals are currently unavailable. No money has been deducted or sent.</p>
     <p class="withdraw-processing-copy">Bank withdrawals are not enabled. Saving your bank details does not initiate a transfer.</p>
    </section>
   </div>
  </section>
 </div>`;
}
function initWithdrawalPage(){
 const root=$('withdraw-form-card');if(!root)return;
 const phoneVerified=!!(accountProfile?.phone_e164&&accountProfile?.phone_verified_at);
 const mpesa=$('withdraw-mpesa-form'),bank=$('withdraw-bank-form');
 document.querySelectorAll('[data-withdraw-method]').forEach(button=>button.addEventListener('click',()=>{
  const isBank=button.dataset.withdrawMethod==='bank';
  mpesa.hidden=isBank;bank.hidden=!isBank;
  root.querySelectorAll('[data-withdraw-method]').forEach(tab=>{const active=tab===button;tab.classList.toggle('active',active);tab.setAttribute('aria-selected',String(active));});
 }));
 $('withdraw-update-phone')?.addEventListener('click',()=>openPage('change-phone'));
 const mpesaAmount=$('withdraw-amount'),mpesaSubmit=$('withdraw-mpesa-submit');
 const mpesaPreview=$('withdraw-mpesa-preview'),mpesaPreviewAmount=$('withdraw-mpesa-preview-amount'),mpesaFeedback=$('withdraw-mpesa-feedback');
 const validateMpesaAmount=()=>{
  const raw=String(mpesaAmount?.value||'').trim(),n=Number(raw);
  const ok=raw!==''&&Number.isInteger(n)&&n>=100&&n<=150000;
  if(mpesaAmount)mpesaAmount.setCustomValidity(raw&&!ok?'Enter an amount between KSh 100 and KSh 150,000.':'');
  if(mpesaSubmit)mpesaSubmit.disabled=!ok||!phoneVerified;
  if(mpesaPreview)mpesaPreview.hidden=!ok;
  if(mpesaPreviewAmount&&ok)mpesaPreviewAmount.textContent='KES '+n.toLocaleString('en-KE');
  if(mpesaFeedback)mpesaFeedback.hidden=true;
  return ok;
 };
 mpesaAmount?.addEventListener('input',()=>{
  if(mpesaPreview)mpesaPreview.classList.remove('is-loading');
  validateMpesaAmount();
 });
 mpesaSubmit?.addEventListener('click',()=>{
  if(!validateMpesaAmount())return;
  // The dots are an interaction cue only; no M-Pesa payout is initiated.
  if(mpesaPreview)mpesaPreview.classList.add('is-loading');
  if(mpesaSubmit){mpesaSubmit.disabled=true;mpesaSubmit.textContent='Please wait…';}
  window.setTimeout(()=>{
   if(mpesaPreview)mpesaPreview.classList.remove('is-loading');
   if(mpesaSubmit){mpesaSubmit.textContent='Withdraw to M-Pesa';validateMpesaAmount();}
  },5000);
 });
 const bankName=$('bank-name'),holder=$('bank-account-holder'),account=$('bank-account-number'),save=$('bank-save-details'),status=$('bank-save-status');
 const valid=()=>{
  const accountDigits=String(account?.value||'').replace(/[\s-]/g,'');
  const ok=String(bankName?.value||'').trim().length>=2&&String(holder?.value||'').trim().length>=2&&/^\d{6,24}$/.test(accountDigits);
  if(save)save.disabled=!ok||save.dataset.saving==='true';
  return ok;
 };
 [bankName,holder,account].forEach(input=>input?.addEventListener('input',valid));
 (async()=>{
  if(!session?.user?.id){if(status)status.textContent='Please sign in again to manage bank details.';return;}
  try{
   const {data,error}=await supabase.from('bank_payout_details').select('bank_name,account_holder_name,account_number').eq('user_id',session.user.id).maybeSingle();
   if(error)throw error;
   if(data){bankName.value=data.bank_name||'';holder.value=data.account_holder_name||'';account.value=data.account_number||'';valid();}
  }catch(error){console.error('[bank details load]',error);if(status)status.textContent='Saved bank details could not be loaded. Please refresh and try again.';}
 })();
 save?.addEventListener('click',async()=>{
  if(!valid()||!session?.user?.id)return;
  save.dataset.saving='true';save.disabled=true;save.textContent='Saving…';if(status)status.textContent='';
  const accountNumber=String(account.value).replace(/[\s-]/g,'');
  try{
   const {error}=await supabase.from('bank_payout_details').upsert({
    user_id:session.user.id,
    bank_name:bankName.value.trim(),
    account_holder_name:holder.value.trim(),
    account_number:accountNumber,
    updated_at:new Date().toISOString()
   },{onConflict:'user_id'});
   if(error)throw error;
   if(status)status.textContent='Bank details saved securely to your account.';
  }catch(error){
   console.error('[bank details save]',error);
   if(status)status.textContent='Could not save bank details: '+(error.message||'Please try again.');
  }finally{
   delete save.dataset.saving;save.textContent='Save bank details';valid();
  }
 });
 const amount=$('withdraw-bank-amount'),bankSubmit=$('withdraw-bank-submit'),bankFeedback=$('withdraw-bank-feedback');
 const validateBankAmount=()=>{
  const raw=String(amount?.value||'').trim(),n=Number(raw);
  const ok=raw!==''&&Number.isInteger(n)&&n>=100&&n<=150000;
  if(amount)amount.setCustomValidity(raw&&!ok?'Enter an amount between KSh 100 and KSh 150,000.':'');
  if(bankSubmit)bankSubmit.disabled=!ok;
  if(bankFeedback)bankFeedback.hidden=true;
  return ok;
 };
 amount?.addEventListener('input',validateBankAmount);
 bankSubmit?.addEventListener('click',()=>{
  if(!validateBankAmount())return;
  if(bankFeedback){bankFeedback.hidden=false;bankFeedback.scrollIntoView({behavior:'smooth',block:'nearest'});}
 });
}


function profilePhoneDisplay(){
 const raw=String(accountProfile?.phone_e164||session?.user?.user_metadata?.phone_e164||session?.user?.user_metadata?.phone||'').trim();
 const digits=raw.replace(/\D/g,'');
 if(!digits)return 'Phone number not added';
 const local=digits.startsWith('254')?'0'+digits.slice(3):digits.startsWith('0')?digits:'0'+digits;
 const masked=local.length>=10?local.slice(0,4)+'***'+local.slice(-3):'•••••••';
 return accountProfile?.phone_verified_at?masked:masked+' · unverified';
}
function renderProfilePage(){
 if(!session)return '<div class="status-note">Sign in to view your account details.</div>';
 const meta=session.user.user_metadata||{};
 const username=String(meta.display_name||meta.username||session.user.email?.split('@')[0]||'Member');
 const initial=safe((username.trim()[0]||'C').toUpperCase());
 const phone=profilePhoneDisplay();
 const accountType=String(meta.account_type||meta.accountType||(String(session.user.email||'').toLowerCase()==='candlemaster.admin@gmail.com'?'Administrator':'Standard'));
 const balance=accountMode==='live'?(realKesBalance===null?'KSh —':formatKesBalance(realKesBalance)):money(walletUsd);
 const phoneDigits=String(meta.phone_e164||meta.phone||'').replace(/^\+254/,'').replace(/^0/,'');
 return '<div class="profile-page-shell">'+
  '<header class="profile-page-topbar"><button type="button" class="profile-menu-button" id="profile-menu-open" aria-label="Open account menu"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button><strong class="profile-brand">WORLDFOREX254</strong><button type="button" class="profile-trading-link" id="profile-back-trading"><span>‹</span> TRADING</button></header>'+
  '<div class="profile-page-heading"><h1>Account Profile</h1><p>Manage your account details and security</p></div>'+
  '<section class="profile-main-card">'+
   '<div class="profile-identity"><div class="profile-avatar">'+initial+'</div><div class="profile-identity-copy"><h2>'+safe(username)+'</h2><p>'+safe(phone)+'</p><span class="profile-account-badge">'+safe(accountType.toUpperCase())+' ACCOUNT</span></div></div>'+
   '<div class="profile-stats"><div class="profile-stat profile-stat-balance"><strong>'+safe(balance)+'</strong><small>BALANCE</small></div><div class="profile-stat"><strong>Active</strong><small>STATUS</small></div><div class="profile-stat"><strong>—</strong><small>FOLLOWING</small></div><div class="profile-stat profile-stat-liked"><strong>—</strong><small>LIKED</small></div></div>'+
   '<div class="profile-info-list">'+
    '<article class="profile-info-card"><span class="profile-info-icon"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg></span><div><small>Username</small><strong>'+safe(username)+'</strong></div></article>'+
    '<article class="profile-info-card"><span class="profile-info-icon"><svg viewBox="0 0 24 24"><path d="M6.5 3.5h3l1.5 4-2 1.5a15 15 0 0 0 6 6l1.5-2 4 1.5v3c0 1.1-.9 2-2 2A15.5 15.5 0 0 1 4.5 5.5c0-1.1.9-2 2-2z"/></svg></span><div><small>Phone Number</small><strong>'+safe(phone)+'</strong></div></article>'+
    '<article class="profile-info-card"><span class="profile-info-icon"><svg viewBox="0 0 24 24"><path d="M12 3 19 6v5c0 4.6-2.9 8-7 10-4.1-2-7-5.4-7-10V6z"/><path d="m9 12 2 2 4-4"/></svg></span><div><small>Account Type</small><strong>'+safe(accountType)+'</strong></div></article>'+
   '</div>'+
  '</section>'+
  '<section class="profile-edit-card"><div class="profile-edit-heading"><h3>Account settings</h3><p>Update your display name, password and verified M-Pesa number.</p></div><button id="profile-account-settings" class="account-profile-settings-link" type="button">Manage account settings <span>›</span></button></section>'+
 '</div>';
}
function renderReferralPage(){
 const user=session?.user;
 const phoneMeta=user?.user_metadata||{};
 const phone=String(phoneMeta.phone_e164||phoneMeta.phone||'');
 return '<div class="affiliate-page-shell">'+
  '<header class="affiliate-page-heading"><h1>Refer &amp; Earn</h1><p>Invite friends to join WORLDFOREX254 using your personal link.</p></header>'+
  '<section class="affiliate-stats-grid">'+
   '<article class="affiliate-stat-card"><span class="affiliate-stat-icon blue"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20v-1a6 6 0 0 1 12 0v1M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5v1"/></svg></span><small>Registered Members</small><strong id="affiliate-total-referred">—</strong></article>'+
   '<article class="affiliate-stat-card"><span class="affiliate-stat-icon green"><svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg></span><small>Active Members</small><strong id="affiliate-active-members">—</strong></article>'+
   '<article class="affiliate-stat-card"><span class="affiliate-stat-icon gold"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg></span><small>Inactive Members</small><strong id="affiliate-inactive-members">—</strong></article>'+
   '<article class="affiliate-stat-card"><span class="affiliate-stat-icon purple"><svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/></svg></span><small>Total Deposited</small><strong id="affiliate-total-deposited">KSh —</strong></article>'+
  '</section>'+
  '<section class="affiliate-panel affiliate-link-panel"><h2>Your Referral Link</h2><p>Share this link with friends so their new account is connected to your invite.</p><div class="affiliate-link-row"><input id="affiliate-link-value" type="text" readonly value="Generating your personal link…" aria-label="Your referral link"><button id="affiliate-copy-link" type="button" aria-label="Copy referral link" disabled><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button></div><div class="affiliate-share-actions"><button id="affiliate-share-link" type="button" disabled><span>↗</span> Share invite</button><button id="affiliate-whatsapp-link" type="button" disabled><span>◉</span> WhatsApp</button></div><p id="affiliate-copy-status" class="affiliate-inline-status" role="status" aria-live="polite">Preparing your secure referral link…</p>'+
   '<p class="affiliate-terms-note">Referral sign-ups are tracked. Commission balances and payouts are not active yet, so no earnings are being credited or withdrawn.</p>'+
  '</section>'+
  '<section class="affiliate-panel affiliate-referrals-panel"><h2>Your Invites <span id="affiliate-referral-count">(0)</span></h2><div id="affiliate-referral-list" class="affiliate-referral-list"><div class="affiliate-empty-state"><strong>Loading your invites…</strong></div></div></section>'+
  '<section class="affiliate-panel affiliate-how-panel"><h2>How It Works</h2>'+
   '<article><span>1</span><div><h3>Share your link</h3><p>Send your personal invite through WhatsApp or any app you use.</p></div></article>'+
   '<article><span>2</span><div><h3>Your friend signs up</h3><p>When they create a new account through your link, the referral is recorded.</p></div></article>'+
   '<article><span>3</span><div><h3>Track your invites</h3><p>Your successful sign-ups will appear in the invites list. Commission rewards are not enabled yet.</p></div></article>'+
  '</section>'+
  '<section class="affiliate-panel affiliate-withdraw-panel"><div class="affiliate-withdraw-title"><div><h2>Referral Earnings</h2><p>Commission balance: <b>KSh 0.00</b></p></div><span>➜</span></div></section>'+
 '</div>';
}
async function initReferralPage(){
 const copy=$('affiliate-copy-link'),field=$('affiliate-link-value'),status=$('affiliate-copy-status');
 const share=$('affiliate-share-link'),whatsapp=$('affiliate-whatsapp-link');
 const count=$('affiliate-total-referred'),activeCount=$('affiliate-active-members'),inactiveCount=$('affiliate-inactive-members'),depositTotal=$('affiliate-total-deposited'),countLabel=$('affiliate-referral-count'),list=$('affiliate-referral-list');
 const userId=session?.user?.id;
 if(!userId){if(status)status.textContent='Sign in to generate your referral link.';return;}
 const makeCode=()=>{
  const bytes=new Uint8Array(7);crypto.getRandomValues(bytes);
  return 'CM54-'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
 };
 try{
  let {data:link,error}=await supabase.from('referral_links').select('code').eq('user_id',userId).maybeSingle();
  if(error)throw error;
  if(!link){
   const {data:created,error:createError}=await supabase.from('referral_links').insert({user_id:userId,code:makeCode()}).select('code').single();
   if(createError){
    if(createError.code==='23505'){
     const retry=await supabase.from('referral_links').select('code').eq('user_id',userId).single();
     if(retry.error)throw retry.error;
     link=retry.data;
    }else throw createError;
   }else link=created;
  }
  const referralUrl=window.location.origin+'/?ref='+encodeURIComponent(link.code);
  if(field)field.value=referralUrl;
  [copy,share,whatsapp].forEach(button=>{if(button)button.disabled=false;});
  if(status)status.textContent='Your personal referral link is ready. Share it with friends.';
  copy?.addEventListener('click',async()=>{
   try{await navigator.clipboard.writeText(referralUrl);if(status)status.textContent='Referral link copied. Ready to share!';}
   catch(e){field?.focus();field?.select();if(status)status.textContent='Select and copy your referral link.';}
  });
  const shareText='Join me on WORLDFOREX254. Create your account using my invite link: '+referralUrl;
  share?.addEventListener('click',async()=>{
   if(navigator.share){try{await navigator.share({title:'Join WORLDFOREX254',text:shareText,url:referralUrl});if(status)status.textContent='Invite shared.';}catch(e){if(e.name!=='AbortError'&&status)status.textContent='Sharing was cancelled or unavailable. You can copy the link instead.';}}
   else{try{await navigator.clipboard.writeText(shareText);if(status)status.textContent='Invite message copied. Paste it into your favourite app.';}catch(e){if(status)status.textContent='Use Copy Link to share your invite.';}}
  });
  whatsapp?.addEventListener('click',()=>{window.open('https://wa.me/?text='+encodeURIComponent(shareText),'_blank','noopener,noreferrer');});
  const {data:invites,error:inviteError}=await supabase.rpc('get_my_referral_activity');
  if(inviteError)throw inviteError;
  const rows=Array.isArray(invites)?invites:[];
  const active=rows.filter(member=>member.is_active===true);
  const inactive=rows.length-active.length;
  const deposited=rows.reduce((sum,member)=>sum+Number(member.total_deposited_kes||0),0);
  if(count)count.textContent=String(rows.length);
  if(activeCount)activeCount.textContent=String(active.length);
  if(inactiveCount)inactiveCount.textContent=String(inactive);
  if(depositTotal)depositTotal.textContent='KSh '+deposited.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
  if(countLabel)countLabel.textContent='('+rows.length+')';
  if(list){
   list.innerHTML=rows.length?'<div class="affiliate-invite-rows">'+rows.map((member,index)=>{
    const isActive=member.is_active===true;
    const amount=Number(member.total_deposited_kes||0).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
    const depositInfo=isActive?'Deposited KSh '+amount+' · '+Number(member.successful_deposit_count||0)+' successful deposit(s)':'No successful deposits yet';
    return '<div class="affiliate-invite-row"><span class="affiliate-invite-avatar">'+(index+1)+'</span><div><strong>'+safe(member.member_name||'Member')+'</strong><small>Registered '+safe(new Date(member.registered_at).toLocaleDateString('en-KE',{day:'numeric',month:'short',year:'numeric'}))+' · '+safe(depositInfo)+'</small></div><span class="affiliate-invite-status '+(isActive?'is-active':'is-inactive')+'">'+(isActive?'ACTIVE':'INACTIVE')+'</span></div>';
   }).join('')+'</div>':'<div class="affiliate-empty-state"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20v-1a6 6 0 0 1 12 0v1M16 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5v1"/></svg><strong>No invites yet</strong><p>Share your link. New members who sign up through it will appear here.</p></div>';
  }
 }catch(error){
  console.error('[referrals]',error);
  if(status)status.textContent='Could not load your referral link. Please reopen this page and try again.';
  if(list)list.innerHTML='<div class="affiliate-empty-state"><strong>Referral data unavailable</strong><p>Please try again later.</p></div>';
 }
}

let historyTab='trades';
let historyUserId=null;
const historyData={trades:null,deposits:null,withdrawals:null};
const historyLoading={trades:false,deposits:false,withdrawals:false};
const historyErrors={trades:'',deposits:'',withdrawals:''};
function historyDate(value){
 if(!value)return '—';
 const date=new Date(value);
 return Number.isNaN(date.getTime())?'—':date.toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short'});
}
function historyAmount(value){
 return 'KSh '+Number(value||0).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
}
function historyStatus(value){
 const raw=String(value||'pending').toLowerCase();
 if(['succeeded','success','completed','complete','paid'].includes(raw))return ['Completed','success'];
 if(['failed','cancelled','canceled','rejected'].includes(raw))return ['Failed','danger'];
 if(['processing','initiated','queued'].includes(raw))return ['Processing','info'];
 return ['Pending','warning'];
}
function historyEmpty(icon,title,detail=''){
 return '<div class="history-empty"><span class="history-empty-icon">'+icon+'</span><strong>'+title+'</strong>'+(detail?'<p>'+detail+'</p>':'')+'</div>';
}
function renderHistoryContent(tab){
 const root=$('history-table-content');if(!root)return;
 if(!session){root.innerHTML=historyEmpty('<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>','Sign in to view your history','Your account transactions will appear here after you sign in.');return;}
 if(historyLoading[tab]){root.innerHTML='<div class="history-loading"><span class="history-loader"></span>Loading '+tab+'…</div>';return;}
 if(historyErrors[tab]){root.innerHTML='<div class="history-error">'+safe(historyErrors[tab])+'<button type="button" id="history-retry">Try again</button></div>';$('history-retry')?.addEventListener('click',()=>loadHistoryTab(tab,true));return;}
 const rows=historyData[tab]||[];
 if(tab==='trades'){
  if(!rows.length){root.innerHTML=historyEmpty('<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>','No trades yet');return;}
  root.innerHTML='<div class="history-table-scroll"><table class="history-table trades-history-table"><thead><tr><th>DATE</th><th>PAIR</th><th>DIR</th><th>STAKE</th><th>PAYOUT</th><th>OUTCOME</th></tr></thead><tbody>'+rows.map(t=>{
   const live=accountMode==='live',pnl=Number(live?t.pnl_kes:(t.virtual_pnl_usd||0)),open=String(t.status||'').toLowerCase()==='open';
   const outcome=open?['PENDING','warning']:pnl>0?['WIN','success']:['LOSS','danger'];
   const stake=Number(live?t.stake_kes:(t.stake_usd||0)),payout=stake+(open?0:pnl),dir=String(t.side||'').toUpperCase();
   const amount=value=>live?historyAmount(value):money(value);
   return '<tr><td>'+safe(historyDate(live?t.opened_at:t.created_at))+'</td><td class="history-pair">'+safe(t.symbol||'—')+'</td><td><span class="history-pill '+(dir==='BUY'?'success':'danger')+'">'+safe(dir||'—')+'</span></td><td>'+safe(amount(stake))+'</td><td>'+safe(amount(Math.max(0,payout)))+'</td><td><span class="history-pill '+outcome[1]+'">'+outcome[0]+'</span></td></tr>';
  }).join('')+'</tbody></table></div>';
  return;
 }
 if(tab==='deposits'){
  if(!rows.length){root.innerHTML=historyEmpty('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v13m-5-5 5 5 5-5M4 20h16"/></svg>','No deposits yet');return;}
  root.innerHTML='<div class="history-table-scroll"><table class="history-table"><thead><tr><th>DATE</th><th>METHOD</th><th>AMOUNT</th><th>REFERENCE</th><th>STATUS</th></tr></thead><tbody>'+rows.map(x=>{
   const status=historyStatus(x.status),ref=x.provider_receipt||String(x.id||'').slice(0,12)||'—';
   return '<tr><td>'+safe(historyDate(x.initiated_at))+'</td><td>M-Pesa</td><td>'+safe(historyAmount(x.amount_kes))+'</td><td class="history-reference">'+safe(ref)+'</td><td><span class="history-pill '+status[1]+'">'+status[0]+'</span></td></tr>';
  }).join('')+'</tbody></table></div>';
  return;
 }
 root.innerHTML=historyEmpty('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V8m-5 5 5-5 5 5M4 4h16"/></svg>','No withdrawals yet','Withdrawal payouts are not currently enabled, so no payout transactions can be recorded.');
}
async function loadHistoryTab(tab,force=false){
 if(!session){renderHistoryContent(tab);return;}
 if(historyData[tab]!==null&&!force){renderHistoryContent(tab);return;}
 historyLoading[tab]=true;historyErrors[tab]='';renderHistoryContent(tab);
 try{
  if(tab==='trades'){const d=await api(accountMode==='live'?'/api/live-test/trades':'/api/trades');historyData.trades=(d.trades||[]).slice().sort((a,b)=>new Date((b.opened_at||b.created_at)||0)-new Date((a.opened_at||a.created_at)||0));}
  else if(tab==='deposits'){const d=await api('/api/deposits');historyData.deposits=(d.deposits||[]).slice().sort((a,b)=>new Date(b.initiated_at||0)-new Date(a.initiated_at||0));}
  else historyData.withdrawals=[];
 }catch(error){historyErrors[tab]=error.message||'Could not load transaction history.';}
 finally{historyLoading[tab]=false;if(historyTab===tab)renderHistoryContent(tab);}
}
function initHistoryPage(){
 const root=$('history-page');if(!root)return;
 root.querySelectorAll('[data-history-tab]').forEach(button=>button.addEventListener('click',()=>{
  historyTab=button.dataset.historyTab;
  root.querySelectorAll('[data-history-tab]').forEach(tab=>{const active=tab===button;tab.classList.toggle('active',active);tab.setAttribute('aria-selected',String(active));});
  loadHistoryTab(historyTab);
 }));
 $('history-menu-open')?.addEventListener('click',()=>showDrawer(true));
 $('history-back-trading')?.addEventListener('click',()=>$('back-home').click());
 root.querySelectorAll('[data-history-tab]').forEach(tab=>{const active=tab.dataset.historyTab===historyTab;tab.classList.toggle('active',active);tab.setAttribute('aria-selected',String(active));});
 loadHistoryTab(historyTab,true);
}
function renderHistoryPage(){
 return '<section id="history-page" class="history-page-shell">'+
 '<header class="history-topbar"><button type="button" id="history-menu-open" class="history-menu-button" aria-label="Open menu"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button><strong class="history-brand">WORLDFOREX254</strong><button type="button" id="history-back-trading" class="history-trading-link"><svg viewBox="0 0 24 24"><path d="m14 18-6-6 6-6"/></svg><span>TRADING</span></button></header>'+
 '<div class="history-page-heading"><h1>Transaction History</h1><p>Your trades, deposits, and withdrawals</p></div>'+
 '<div class="history-tabs" role="tablist" aria-label="Transaction category"><button type="button" data-history-tab="trades" class="active" role="tab" aria-selected="true">Trades</button><button type="button" data-history-tab="deposits" role="tab" aria-selected="false">Deposits</button><button type="button" data-history-tab="withdrawals" role="tab" aria-selected="false">Withdrawals</button></div>'+
 '<section class="history-table-card" aria-live="polite"><div id="history-table-content">'+historyEmpty('<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>','Loading history…')+'</div></section>'+
 '</section>';
}

function renderBonusPage(){
 return '<div class="bonus-center-layout">'+
 '<section class="bonus-redeem-card"><h2>Redeem Promo Code</h2><p>Enter a promo code to unlock special rewards</p><div class="bonus-code-row"><input id="bonus-promo-code" type="text" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ENTER CODE HERE" aria-label="Promo code"><button id="bonus-promo-apply" type="button">Apply</button></div><p id="bonus-promo-message" class="bonus-promo-message" role="status" aria-live="polite"></p></section>'+
 '<h2 class="bonus-section-title">Available Bonuses</h2>'+
 '<section class="bonus-offer-card bonus-deposit-offer"><div class="bonus-offer-icon bonus-lightning-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.2 2.5 5.8 13h5.1l-.5 8.5L18.2 11h-5.1l.1-8.5Z"/></svg></div><div class="bonus-offer-copy"><h3>Deposit Bonus</h3><p>Get 100% bonus on every deposit. Bonus funds can be traded but not withdrawn.</p><small>Promotion preview · eligibility and fulfilment are not yet enabled.</small></div><strong class="bonus-offer-value">+100%</strong></section>'+
 '<section class="bonus-offer-card bonus-welcome-offer"><div class="bonus-offer-icon bonus-gift-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12v9H4v-9M2 7h20v5H2zM12 7v14M12 7H7.5a2.5 2.5 0 1 1 2.5-2.5C10 6 12 7 12 7Zm0 0h4.5A2.5 2.5 0 1 0 14 4.5C14 6 12 7 12 7Z"/></svg></div><div class="bonus-offer-copy"><h3>Welcome Bonus</h3><p>New to CandleMaster54? Make your first deposit and receive a bonus on your account. Terms and conditions apply.</p><small>Offer information only · no automatic reward is applied.</small></div></section>'+
 '</div>';
}
function initBonusPage(){
 const input=$('bonus-promo-code'),button=$('bonus-promo-apply'),message=$('bonus-promo-message');
 if(!input||!button||!message)return;
 input.addEventListener('input',()=>{input.value=input.value.toUpperCase().replace(/\s/g,'');message.textContent='';});
 button.addEventListener('click',()=>{if(!input.value.trim()){message.textContent='Enter a promo code first.';input.focus();return;}message.textContent='Invalid or expired code';});
}
function renderSupportPage(){
 return '<div class="support-page-layout">'+
  '<section class="support-ticket-card"><h2>Open a New Ticket</h2><form id="support-ticket-form" novalidate>'+
   '<div class="support-field"><label for="support-category">CATEGORY</label><select id="support-category" required><option value="">Select a category...</option><option>Account Issues</option><option>Deposits</option><option>Withdrawals</option><option>Trading Issues</option><option>Technical Problems</option><option>Bonuses and Promotions</option><option>Other</option></select></div>'+
   '<div class="support-field"><label for="support-subject">SUBJECT</label><input id="support-subject" type="text" maxlength="120" required placeholder="Brief description of your issue" autocomplete="off"></div>'+
   '<div class="support-field support-message-field"><label for="support-message">MESSAGE</label><textarea id="support-message" maxlength="2000" required placeholder="Describe your issue in detail. Include any relevant transaction IDs or amounts."></textarea><div class="support-counter" id="support-message-counter">0/2000</div></div>'+
   '<button class="support-submit-btn" id="support-submit" type="submit">Submit Ticket</button><p class="support-form-feedback" id="support-form-feedback" role="status" aria-live="polite"></p>'+
  '</form></section>'+
  '<section class="support-info-card"><div class="support-info-heading"><div><h2>Your Recent Tickets</h2><p>Track the support requests you have submitted.</p></div><span class="support-history-icon" aria-hidden="true">⌁</span></div><div id="support-ticket-history" class="support-ticket-history"><p class="support-history-empty">Loading your tickets…</p></div></section>'+
 '</div>';
}
async function loadSupportTickets(){
 const root=$('support-ticket-history');if(!root)return;
 root.innerHTML='<p class="support-history-empty">Loading your tickets…</p>';
 try{
  const data=await api('/api/support/tickets');
  const tickets=Array.isArray(data.tickets)?data.tickets:[];
  if(!tickets.length){root.innerHTML='<p class="support-history-empty">You have not submitted any support tickets yet.</p>';return;}
  root.innerHTML=tickets.map(ticket=>{
   const status=String(ticket.status||'open').replace(/_/g,' ');
   const date=ticket.created_at?new Date(ticket.created_at).toLocaleString():'';
   return '<article class="support-ticket-row"><div class="support-ticket-row-top"><strong>'+safe(ticket.subject)+'</strong><span class="support-ticket-status '+safe(ticket.status||'open')+'">'+safe(status)+'</span></div><p>'+safe(ticket.category)+' · '+safe(date)+'</p><small>Ticket #'+safe(String(ticket.id||'').slice(0,8).toUpperCase())+'</small></article>';
  }).join('');
 }catch(error){root.innerHTML='<p class="support-history-empty support-history-error">'+safe(error.message||'Could not load your support tickets.')+'</p>';}
}
function initSupportPage(){
 const form=$('support-ticket-form'),category=$('support-category'),subject=$('support-subject'),message=$('support-message'),counter=$('support-message-counter'),button=$('support-submit'),feedback=$('support-form-feedback');
 if(!form||!category||!subject||!message||!counter||!button||!feedback)return;
 message.addEventListener('input',()=>{counter.textContent=message.value.length+'/2000';});
 form.addEventListener('submit',async event=>{
  event.preventDefault();feedback.textContent='';feedback.className='support-form-feedback';
  if(!category.value||subject.value.trim().length<3||message.value.trim().length<10){
   feedback.textContent='Please complete the category, subject and message before submitting.';feedback.classList.add('error');
   if(!category.value)category.focus();else if(subject.value.trim().length<3)subject.focus();else message.focus();return;
  }
  if(subject.value.trim().length>120||message.value.length>2000){feedback.textContent='Please check the subject and message length.';feedback.classList.add('error');return;}
  button.disabled=true;button.textContent='Submitting…';
  try{
   const result=await api('/api/support/tickets',{method:'POST',body:JSON.stringify({category:category.value,subject:subject.value.trim(),message:message.value.trim()})});
   if(!result.ticket?.id)throw Error('The server did not confirm that your ticket was saved. Please try again.');
   feedback.textContent='Your ticket has been submitted successfully. Our team will review it shortly.';feedback.classList.add('success');
   form.reset();counter.textContent='0/2000';await loadSupportTickets();
  }catch(error){feedback.textContent=error.message||'Your ticket could not be submitted. Please try again.';feedback.classList.add('error');}
  finally{button.disabled=false;button.textContent='Submit Ticket';}
 });
 loadSupportTickets();
}
function accountEditTopbar(){return '<header class="account-edit-topbar"><button type="button" class="account-edit-menu" id="account-edit-menu" aria-label="Open menu"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button><strong>WORLDFOREX254</strong><button type="button" class="account-edit-trading" id="account-edit-trading">‹ TRADING</button></header><button type="button" class="account-edit-back" id="account-edit-back">‹ &nbsp; Back</button>';}
function accountEditShell(title,subtitle,card){return '<div class="account-edit-shell">'+accountEditTopbar()+'<header class="account-edit-heading"><h1>'+safe(title)+'</h1><p>'+safe(subtitle)+'</p></header>'+card+'</div>';}
function renderChangeNamePage(){
 const name=String(session?.user?.user_metadata?.display_name||session?.user?.user_metadata?.username||session?.user?.email?.split('@')[0]||'');
 return accountEditShell('Change Name','Update your display name','<section class="account-edit-card"><form id="change-name-form"><label for="change-display-name">DISPLAY NAME</label><input id="change-display-name" type="text" maxlength="60" autocomplete="name" required value="'+safe(name)+'" data-initial="'+safe(name)+'" placeholder="Enter your display name"><p class="account-edit-help">Shown across your account and in chat</p><button class="account-edit-submit" id="change-name-submit" type="submit">Save Name</button><p class="account-edit-feedback" id="change-name-feedback" role="status" aria-live="polite"></p></form></section>');
}
function renderChangePasswordPage(){
 const field=(id,label,placeholder,autocomplete)=>'<div class="account-edit-field"><label for="'+id+'">'+label+'</label><div class="account-password-wrap"><input id="'+id+'" type="password" autocomplete="'+autocomplete+'" placeholder="'+placeholder+'" required><button type="button" class="account-password-toggle" data-password-target="'+id+'" aria-label="Show '+label.toLowerCase()+'"><svg viewBox="0 0 24 24"><path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></svg></button></div></div>';
 return accountEditShell('Change Password','Update your account password','<section class="account-edit-card"><form id="change-password-form">'+field('current-password','CURRENT PASSWORD','Enter current password','current-password')+field('new-password','NEW PASSWORD','Enter new password','new-password')+'<p class="account-edit-help account-password-help">Minimum 6 characters</p>'+field('confirm-new-password','CONFIRM NEW PASSWORD','Re-enter new password','new-password')+'<button class="account-edit-submit" id="change-password-submit" type="submit">Update Password</button><p class="account-edit-feedback" id="change-password-feedback" role="status" aria-live="polite"></p></form></section>');
}
function renderChangePhonePage(){
 const raw=String(accountProfile?.phone_e164||session?.user?.user_metadata?.phone_e164||session?.user?.user_metadata?.phone||'');
 let digits=raw.replace(/\D/g,'');if(digits.startsWith('254'))digits='0'+digits.slice(3);else if(digits.startsWith('7')||digits.startsWith('1'))digits='0'+digits;
 return accountEditShell('Change Phone Number','Update the M-Pesa phone number linked to your account','<section class="account-edit-card"><form id="change-phone-form"><label for="change-phone-number">M-PESA PHONE NUMBER</label><input id="change-phone-number" type="tel" inputmode="tel" autocomplete="tel" maxlength="16" required placeholder="07XXXXXXXX or +2547XXXXXXXX" value="'+safe(digits)+'" data-initial="'+safe(digits)+'"><p class="account-edit-help">Enter your M-Pesa number using 07XXXXXXXX, 01XXXXXXXX or +2547XXXXXXXX.</p><button class="account-edit-submit" id="change-phone-submit" type="submit">Save Phone Number</button><p class="account-edit-feedback" id="change-phone-feedback" role="status" aria-live="polite"></p></form></section>');
}
function accountPageIsDirty(){
 if(currentPageId==='change-name'){const el=$('change-display-name');return !!el&&el.value.trim()!==el.dataset.initial;}
 if(currentPageId==='change-phone'){const el=$('change-phone-number');return !!el&&el.value.replace(/\D/g,'')!==el.dataset.initial;}
 if(currentPageId==='change-password')return ['current-password','new-password','confirm-new-password'].some(id=>!!$(id)?.value);
 return false;
}
function confirmAccountPageLeave(){return !accountPageIsDirty()||window.confirm('You have unsaved account changes. Leave this page and discard them?');}
function initAccountEditHeader(){
 $('account-edit-menu')?.addEventListener('click',()=>showDrawer(true));
 $('account-edit-back')?.addEventListener('click',()=>showDrawer(true));
 $('account-edit-trading')?.addEventListener('click',()=>$('back-home').click());
}
function initChangeNamePage(){
 initAccountEditHeader();
 const form=$('change-name-form'),input=$('change-display-name'),button=$('change-name-submit'),feedback=$('change-name-feedback');
 form?.addEventListener('submit',async event=>{
  event.preventDefault();feedback.textContent='';feedback.className='account-edit-feedback';
  const name=String(input.value||'').trim();if(name.length<2||name.length>60){feedback.textContent='Enter a display name between 2 and 60 characters.';feedback.classList.add('error');input.focus();return;}
  if(button.disabled)return;button.disabled=true;button.textContent='Saving…';
  try{
   const {data,error}=await supabase.auth.updateUser({data:{...(session.user.user_metadata||{}),display_name:name}});if(error)throw error;
   if(data?.user&&session)session.user=data.user;
   const {error:profileError}=await supabase.from('profiles').upsert({id:session.user.id,display_name:name},{onConflict:'id'});
   if(profileError)throw profileError;
   if(accountProfile)accountProfile={...accountProfile,display_name:name};
   input.dataset.initial=name;updateDrawerAccount();feedback.textContent='Your display name has been updated successfully.';feedback.classList.add('success');
  }catch(error){feedback.textContent=error.message||'Your name could not be saved. Please try again.';feedback.classList.add('error');}
  finally{button.disabled=false;button.textContent='Save Name';}
 });
}
function initChangePasswordPage(){
 initAccountEditHeader();
 document.querySelectorAll('[data-password-target]').forEach(button=>button.addEventListener('click',()=>{const input=$(button.dataset.passwordTarget);if(!input)return;const show=input.type==='password';input.type=show?'text':'password';button.setAttribute('aria-label',(show?'Hide ':'Show ')+input.id.replace(/-/g,' '));button.classList.toggle('visible',show);}));
 const form=$('change-password-form'),button=$('change-password-submit'),feedback=$('change-password-feedback');
 form?.addEventListener('submit',async event=>{
  event.preventDefault();feedback.textContent='';feedback.className='account-edit-feedback';
  const current=$('current-password').value,newPassword=$('new-password').value,confirm=$('confirm-new-password').value;
  if(!current){feedback.textContent='Enter your current password.';feedback.classList.add('error');$('current-password').focus();return;}
  if(newPassword.length<6){feedback.textContent='Your new password must contain at least 6 characters.';feedback.classList.add('error');$('new-password').focus();return;}
  if(newPassword!==confirm){feedback.textContent='The new passwords do not match.';feedback.classList.add('error');$('confirm-new-password').focus();return;}
  if(button.disabled)return;button.disabled=true;button.textContent='Updating…';
  try{
   const {data:reauth,error:reauthError}=await supabase.auth.signInWithPassword({email:session.user.email,password:current});
   if(reauthError||!reauth?.session)throw Error('Your current password is incorrect.');
   session=reauth.session;
   const {data,error}=await supabase.auth.updateUser({password:newPassword});if(error)throw error;
   if(data?.user&&session)session.user=data.user;
   form.reset();feedback.textContent='Your password has been updated successfully.';feedback.classList.add('success');
  }catch(error){feedback.textContent=error.message||'Your password could not be updated. Please try again.';feedback.classList.add('error');}
  finally{button.disabled=false;button.textContent='Update Password';}
 });
}
function normalizeKenyanPhone(value){
 let digits=String(value||'').replace(/\D/g,'');
 if(digits.startsWith('0'))digits='254'+digits.slice(1);else if(digits.startsWith('7')||digits.startsWith('1'))digits='254'+digits;
 if(!/^254[17]\d{8}$/.test(digits))throw Error('Enter a valid Kenyan number, such as 0712 345 678.');
 return '+'+digits;
}
function initChangePhonePage(){
 initAccountEditHeader();
 const form=$('change-phone-form'),input=$('change-phone-number'),button=$('change-phone-submit'),feedback=$('change-phone-feedback');
 form?.addEventListener('submit',async event=>{
  event.preventDefault();feedback.textContent='';feedback.className='account-edit-feedback';
  let phone;
  try{phone=normalizeKenyanPhone(input.value);}
  catch(error){feedback.textContent=error.message;feedback.classList.add('error');input.focus();return;}
  if(button.disabled)return;button.disabled=true;button.textContent='Saving…';
  try{
   const saved=await api('/api/account/phone',{method:'POST',body:JSON.stringify({phone})});
   accountProfile=saved.profile||accountProfile;
   input.value=phone.replace(/^\+254/,'0');
   input.dataset.initial=input.value.replace(/\D/g,'');
   updateDrawerAccount();
   feedback.textContent='';
   showTradeToast('Phone number saved','M-PESA ACCOUNT','Your M-Pesa phone number has been saved successfully.','success');
  }catch(error){
   feedback.textContent=error.message||'Your phone number could not be saved. Please try again.';
   feedback.classList.add('error');
  }finally{button.disabled=false;button.textContent='Save Phone Number';}
 });
}

function renderAdminLiveCreditPage(){
 return '<div class="admin-dashboard admin-live-credit-page"><div class="admin-console-head"><div><p class="eyebrow">WORLDFOREX254 · ADMIN OPERATIONS</p><h2>Credit LIVE Balance</h2><span>Virtual customer balance adjustments</span></div><div class="admin-console-actions"><button id="admin-live-credit-back" type="button">Back to admin dashboard</button></div></div><div class="admin-security-note"><span class="admin-live-dot"></span> Administrator access verified · restricted administrator session</div>'+
 '<section class="admin-section admin-live-credit-section"><div class="admin-section-head"><div><h3>Credit virtual LIVE balance</h3><p>Add virtual KSh test credits to a customer account. This does not create a deposit or change the real KES wallet.</p></div><span class="admin-status succeeded">VIRTUAL ONLY</span></div><form id="admin-live-credit-form" class="admin-live-credit-form"><div class="admin-credit-fields"><label>ACCOUNT EMAIL<input id="admin-live-credit-email" type="email" maxlength="254" autocomplete="off" placeholder="customer@example.com" required></label><label>REGISTERED PHONE NUMBER<input id="admin-live-credit-phone" type="tel" maxlength="20" autocomplete="off" placeholder="07XXXXXXXX" required></label><label>AMOUNT (KSh)<input id="admin-live-credit-amount" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="Enter amount" required></label></div><p class="admin-credit-warning">The email and phone must match the same registered customer. Credits affect only the virtual LIVE trading balance.</p><button id="admin-live-credit-submit" type="submit">Credit LIVE balance</button><p id="admin-live-credit-status" role="status" aria-live="polite"></p></form><div class="admin-credit-history-head"><strong>Recent virtual LIVE credits</strong><button id="admin-live-credit-refresh" type="button" class="admin-secondary-button">Refresh</button></div><div id="admin-live-credit-history" class="admin-live-credit-history"><div class="status-note">Loading credit history…</div></div></section></div>';
}
function initAdminLiveCreditPage(){
  const creditForm=$('admin-live-credit-form');
  const creditButton=$('admin-live-credit-submit');
  const creditStatus=$('admin-live-credit-status');
  const creditHistory=$('admin-live-credit-history');
  const loadLiveCreditHistory=async()=>{
   if(!creditHistory)return;
   creditHistory.innerHTML='<div class="status-note">Loading credit history…</div>';
   try{
    const history=await api('/api/admin/live-test-balance/credits');
    const entries=Array.isArray(history.credits)?history.credits:[];
    if(!entries.length){creditHistory.innerHTML='<div class="admin-credit-empty">No manual virtual LIVE credits have been issued yet.</div>';return;}
    creditHistory.innerHTML=entries.map(entry=>{
     const details=entry.details||{};
     const amount=Number(details.amount_kes||0).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
     const balance=Number(details.balance_after_kes||0).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
     const date=entry.created_at?new Date(entry.created_at).toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short'}):'—';
     return '<article class="admin-credit-history-item"><div><strong>'+safe(details.email||'Customer account')+'</strong><span>'+safe(details.phone_e164||'')+'</span></div><b>+KSh '+amount+'</b><small>'+safe(date)+' · New virtual balance KSh '+balance+'</small></article>';
    }).join('');
   }catch(error){creditHistory.innerHTML='<div class="admin-credit-empty">Could not load credit history: '+safe(error.message)+'</div>';}
  };
  creditForm?.addEventListener('submit',async event=>{
   event.preventDefault();
   const email=$('admin-live-credit-email').value.trim().toLowerCase();
   const phone=$('admin-live-credit-phone').value.trim();
   const amount=Number($('admin-live-credit-amount').value);
   if(!Number.isFinite(amount)||amount<=0){creditStatus.textContent='Enter a valid amount greater than zero.';return;}
   const confirmed=window.confirm('Credit KSh '+amount.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})+' to the virtual LIVE balance for '+email+'? This will not be a deposit.');
   if(!confirmed)return;
   creditButton.disabled=true;creditButton.textContent='Crediting…';creditStatus.textContent='Verifying account details…';creditStatus.className='';
   try{
    const result=await api('/api/admin/live-test-balance/credit',{method:'POST',body:JSON.stringify({email,phone,amount_kes:amount})});
    creditStatus.textContent='Success: KSh '+Number(result.amountKes).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})+' added to the virtual LIVE balance. New balance: KSh '+Number(result.balanceAfterKes).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})+'. Real wallet and deposits unchanged.';
    creditStatus.className='success';
    creditForm.reset();
    await loadLiveCreditHistory();
   }catch(error){creditStatus.textContent=error.message||'Could not credit the virtual LIVE balance.';creditStatus.className='error';}
   finally{creditButton.disabled=false;creditButton.textContent='Credit LIVE balance';}
  });
  $('admin-live-credit-refresh')?.addEventListener('click',loadLiveCreditHistory);
  loadLiveCreditHistory();

 $('admin-live-credit-back')?.addEventListener('click',()=>openPage('admin'));
}

function renderAdminAnalystPage(){
 return '<div class="admin-dashboard admin-analyst-page">'+
 '<header class="analyst-header"><div class="analyst-brand"><span class="analyst-brand-mark">WF</span><div><p>WORLD FOREX 254</p><h2>AI Analyst</h2></div></div><div class="analyst-header-tools"><span class="analyst-connection" id="ai-analyst-connection"><i></i><span>Connecting</span></span><button class="analyst-icon-btn" id="admin-analyst-refresh" type="button" aria-label="Refresh analytics" title="Refresh analytics"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M5.6 9a7 7 0 0 1 11.8-2L20 12M4 12l2.6 5a7 7 0 0 0 11.8-2"/></svg></button><button class="analyst-icon-btn" id="admin-analyst-back" type="button" aria-label="Back to admin dashboard" title="Back to admin dashboard"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6M9 12h11"/></svg></button></div></header>'+
 '<section class="analyst-metrics" aria-label="Platform analytics">'+
 '<article class="analyst-metric metric-neutral"><span>REGISTERED CUSTOMERS</span><b class="analyst-metric-badge">ALL TIME</b><strong id="ai-kpi-users">—</strong><small>Current accounts</small></article>'+
 '<article class="analyst-metric metric-positive"><span>NEW · LAST 30 DAYS</span><b class="analyst-metric-badge">30D</b><strong id="ai-kpi-new30">—</strong><small>Recent registrations</small></article>'+
 '<article class="analyst-metric metric-positive"><span>SUCCESSFUL DEPOSITS</span><b class="analyst-metric-badge">VERIFIED</b><strong id="ai-kpi-deposits">—</strong><small>Verified funding</small></article>'+
 '<article class="analyst-metric metric-warning"><span>PENDING DEPOSITS</span><b class="analyst-metric-badge">REVIEW</b><strong id="ai-kpi-pending">—</strong><small>Awaiting confirmation</small></article>'+
 '<article class="analyst-metric metric-neutral"><span>LIVE S.M ACTIVITY</span><b class="analyst-metric-badge">VIRTUAL</b><strong id="ai-kpi-live">—</strong><small>Virtual trades recorded</small></article>'+
 '<article class="analyst-metric metric-neutral"><span>REFERRAL SIGNUPS</span><b class="analyst-metric-badge">TOTAL</b><strong id="ai-kpi-referrals">—</strong><small>Recorded referrals</small></article></section>'+
 '<div class="analyst-data-status"><span id="ai-analyst-data-status" role="status">Loading platform analytics…</span><span id="ai-analyst-data-time"></span></div>'+
 '<section class="analyst-workspace"><div class="analyst-workspace-head"><div><span class="analyst-kicker">INTELLIGENCE WORKSPACE</span><h3>Ask World Forex Intelligence</h3><p>Explore platform performance and get concise, data-led recommendations.</p></div><span class="analyst-secure-label"><i></i> PRIVATE SESSION</span></div>'+
 '<nav class="analyst-topic-tabs" aria-label="Analysis topics"><button type="button" class="active" aria-pressed="true" data-analyst-question="Give me a brief executive overview. What are the top three priorities?">Overview</button><button type="button" aria-pressed="false" data-analyst-question="Briefly assess customer growth and give two practical improvements.">Growth</button><button type="button" aria-pressed="false" data-analyst-question="Briefly assess deposit performance and key risks to monitor.">Payments</button><button type="button" aria-pressed="false" data-analyst-question="Briefly assess LIVE S.M virtual activity. Keep it separate from real KES funds.">System Activity</button></nav>'+
 '<div class="analyst-composer"><label class="sr-only" for="ai-analyst-question">Ask World Forex Intelligence</label><textarea id="ai-analyst-question" rows="2" maxlength="400" placeholder="Ask about growth, deposits, customer activity or platform performance…"></textarea><button id="ai-analyst-ask" type="button" aria-label="Send question"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 4 17 8-17 8 3-8-3-8Zm3 8h14"/></svg><span>Send</span></button></div>'+
 '<p class="analyst-input-message" id="ai-analyst-input-message" role="status" hidden></p>'+
 '<div class="analyst-response" id="ai-analyst-response" aria-live="polite" hidden><div class="analyst-response-top"><span class="analyst-ai-mark">AI</span><div><strong>Intelligence report</strong><small id="ai-analyst-answer-meta">Ready when you are</small></div><div class="analyst-voice-controls"><button id="ai-analyst-speak" type="button" hidden aria-label="Listen to report" title="Listen to report">▶ Listen</button><button id="ai-analyst-pause" type="button" hidden aria-label="Pause voice report">Ⅱ Pause</button><button id="ai-analyst-stop" type="button" hidden aria-label="Stop voice report">■ Stop</button></div></div><div id="ai-analyst-answer" class="analyst-report-body" role="status">Select a topic or enter a question to generate a concise intelligence report.</div></div></section>'+
 '<p class="analyst-footnote">Aggregate platform analytics only · LIVE S.M and DEMO are virtual · Customer deposits are not company profit.</p></div>';
}
function cleanAnalystSpeechText(value){
 return String(value||'').replace(/^\s{0,3}#{1,6}\s*/gm,'').replace(/\*{1,2}([^*]+)\*{1,2}/g,'$1').replace(/^\s*[-*]\s+/gm,'').replace(/\n{3,}/g,'\n\n').trim();
}
function renderAnalystReport(target,value){
 if(!target)return;
 target.replaceChildren();
 const raw=String(value||'').trim();
 if(!raw){target.textContent='Gemini returned an empty report.';return;}
 const lines=raw.split(/\n+/).map(line=>line.trim()).filter(Boolean);
 const labels=['Executive Summary','Key Observations','Important Figures','Identified Issues','Recommended Actions'];
 const groups={}; let active='Executive Summary'; let recognized=false;
 const normalize=s=>s.toLowerCase().replace(/[^a-z ]/g,'').trim();
 lines.forEach(line=>{
  const heading=labels.find(label=>{const n=normalize(line);return n===normalize(label)||n.startsWith(normalize(label)+' ');});
  if(heading){active=heading;recognized=true;(groups[active]??=[]);return;}
  (groups[active]??=[]).push(line.replace(/^[-*•]\s*/, ''));
 });
 if(!recognized){
  const summary=lines.shift()||raw;
  groups['Executive Summary']=[summary];
  groups['Key Observations']=lines;
 }
 const figures=raw.match(/(?:KSh\s?[\d,]+(?:\.\d{1,2})?|\b\d+(?:\.\d+)?%|\b\d[\d,]*(?:\.\d+)?\b)/g)||[];
 if(!groups['Important Figures']?.length&&figures.length)groups['Important Figures']=[...new Set(figures)].slice(0,8);
 const sectionText={
  'Executive Summary':'The central assessment from this report.',
  'Key Observations':'Signals identified in the available platform data.',
  'Important Figures':'Figures explicitly mentioned in the analysis.',
  'Identified Issues':'Risks or gaps explicitly raised in the report.',
  'Recommended Actions':'Actions explicitly recommended by the analyst.'
 };
 labels.forEach((label,index)=>{
  const items=groups[label]||[];
  const section=document.createElement('section');section.className='analyst-report-section';
  const heading=document.createElement('h4');heading.textContent=label;section.appendChild(heading);
  const body=document.createElement('div');body.className='analyst-report-copy';
  if(items.length){
   if(index===0){body.textContent=items.join(' ');}
   else{const list=document.createElement('ul');items.forEach(item=>{const li=document.createElement('li');li.textContent=item;list.appendChild(li);});body.appendChild(list);}
  }else{const p=document.createElement('p');p.textContent=index===2?'No figures were explicitly stated.':index===3?'No specific issue was explicitly identified.':index===4?'No specific action was explicitly recommended.':'No separate observations were provided.';body.appendChild(p);}
  section.appendChild(body);target.appendChild(section);
 });
 if(!target.children.length){const p=document.createElement('p');p.textContent=raw;target.appendChild(p);}
}

/* WORLD FOREX 254 — floating AI command orb */
function initAdminOrb(){
 if(!document.body.classList.contains('admin-mode')||currentPageId!=='admin')return;
 let orb=$('wf-ai-orb'),panel=$('wf-ai-briefing');
 if(!orb){
  document.body.insertAdjacentHTML('beforeend',
   '<button id="wf-ai-orb" class="wf-ai-orb" type="button" aria-label="Run WORLD FOREX 254 system analysis" title="Ask World Forex Intelligence"><span class="wf-ai-orb-shell"><svg viewBox="0 0 330 330" aria-hidden="true"><g class="wf-ai-orb-face"><path class="wf-ai-orb-eye" d="M122 148 Q117 164 118.5 185"/><path class="wf-ai-orb-eye" d="M210 147 Q205 164 207 187"/></g></svg></span><span class="wf-ai-orb-pulse"></span><span class="wf-ai-tap-hint" aria-hidden="true">Tap here</span></button>'+
   '<div id="wf-ai-briefing" class="wf-ai-briefing" hidden role="dialog" aria-modal="false" aria-labelledby="wf-ai-briefing-title"><section class="wf-ai-briefing-card"><header class="wf-ai-briefing-head"><div class="wf-ai-briefing-identity"><span class="wf-ai-mini-orb">AI</span><div><small>WORLD FOREX 254 · SYSTEM INTELLIGENCE</small><h2 id="wf-ai-briefing-title">System briefing</h2><p id="wf-ai-briefing-meta">Preparing a fresh platform scan…</p></div></div><button id="wf-ai-close" class="wf-ai-close" type="button" aria-label="Close briefing">×</button></header><div class="wf-ai-scan-state" id="wf-ai-scan-state"><span class="wf-ai-scan-ring"></span><div><strong>Analyzing your platform</strong><small>Reviewing growth, deposits, customer activity, virtual trading and support signals.</small></div></div><div id="wf-ai-briefing-report" class="wf-ai-briefing-report" aria-live="polite"></div><p id="wf-ai-briefing-error" class="wf-ai-briefing-error" role="alert" hidden></p><footer class="wf-ai-briefing-footer"><span id="wf-ai-voice-status">Voice briefing will start automatically when ready.</span><span id="wf-ai-speaking-word" class="wf-ai-speaking-word" aria-live="polite" hidden></span><div class="wf-ai-voice-actions"><button id="wf-ai-voice-toggle" type="button" hidden>Ⅱ Pause</button><button id="wf-ai-voice-stop" type="button" hidden>■ Stop</button><button id="wf-ai-rescan" type="button">↻ Run again</button></div></footer></section></div>');
  orb=$('wf-ai-orb');panel=$('wf-ai-briefing');
 }
 orb.classList.remove('hidden');
 if(orb.dataset.hintShown!=='true'){
  orb.dataset.hintShown='true';
  orb.classList.add('wf-ai-hint-show');
  setTimeout(()=>orb.classList.remove('wf-ai-hint-show'),4800);
 }
 if(orb.dataset.initialized==='true')return;
 orb.dataset.initialized='true';
 let lastReport='',busy=false,voiceState='idle',requestToken=0,activeScanController=null;
 const face=orb.querySelector('.wf-ai-orb-face'),head=orb.querySelector('.wf-ai-orb-shell');
 let lookX=-68,lookY=-30,target={x:-68,y:-30},holdUntil=0;
 const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
 document.addEventListener('pointerdown',event=>{
  if(orb.hidden||orb.classList.contains('hidden'))return;
  const r=orb.getBoundingClientRect(),dx=event.clientX-(r.left+r.width/2),dy=event.clientY-(r.top+r.height/2),d=Math.hypot(dx,dy)||1,reach=Math.min(1,d/100);
  target={x:dx/d*75*reach,y:dy/d*65*reach};holdUntil=performance.now()+2200;
 },{capture:true,passive:true});
 const animate=now=>{
  let goal=performance.now()<holdUntil?target:reduced?{x:-68,y:-30}:{x:Math.sin(now/1100)*68,y:-22};
  lookX+=(goal.x-lookX)*.12;lookY+=(goal.y-lookY)*.12;
  const turn=lookX/75;
  face?.setAttribute('transform','translate('+ (165+lookX)+' '+(165+lookY)+') scale('+(1-Math.abs(turn)*.15)+' 1) translate(-165 -165)');
  if(head&&!reduced)head.style.transform='translateX('+(turn*4)+'px) rotate('+(turn*8)+'deg)';
  requestAnimationFrame(animate);
 };
 requestAnimationFrame(animate);
 const blink=()=>{if(!reduced){orb.classList.add('blink');setTimeout(()=>orb.classList.remove('blink'),120);}setTimeout(blink,2200+Math.random()*3000);};
 setTimeout(blink,1800);
 const voiceStatus=$('wf-ai-voice-status'),voiceToggle=$('wf-ai-voice-toggle'),voiceStop=$('wf-ai-voice-stop'),report=$('wf-ai-briefing-report'),scanState=$('wf-ai-scan-state'),errorBox=$('wf-ai-briefing-error'),meta=$('wf-ai-briefing-meta'),wordGlow=$('wf-ai-speaking-word');
 const clearWordGlow=()=>{if(wordGlow){wordGlow.hidden=true;wordGlow.textContent='';wordGlow.classList.remove('is-speaking');}};
 const stopVoice=()=>{if('speechSynthesis'in window)window.speechSynthesis.cancel();voiceState='idle';voiceToggle.hidden=true;voiceStop.hidden=true;clearWordGlow();if(voiceStatus)voiceStatus.textContent='Voice briefing stopped.';};
 const speak=()=>{
  if(!lastReport||!('speechSynthesis'in window)){if(voiceStatus)voiceStatus.textContent='Voice playback is not supported in this browser.';return;}
  window.speechSynthesis.cancel();
  const utterance=new SpeechSynthesisUtterance(lastReport);utterance.rate=.96;utterance.pitch=1;utterance.lang='en-GB';
  utterance.onstart=()=>{voiceState='speaking';voiceToggle.hidden=false;voiceStop.hidden=false;voiceToggle.textContent='Ⅱ Pause';voiceStatus.textContent='Reading the system briefing aloud…';};
  utterance.onboundary=event=>{if(!wordGlow||!event||!Number.isFinite(event.charIndex))return;const text=utterance.text||'';const start=event.charIndex;const before=text.slice(0,start);const match=before.match(/[A-Za-z0-9_’'-]+$/);let word=match?.[0]||'';if(!word){const next=text.slice(start).match(/^[A-Za-z0-9_’'-]+/);word=next?.[0]||'';}if(word){wordGlow.textContent=word;wordGlow.hidden=false;wordGlow.classList.remove('is-speaking');void wordGlow.offsetWidth;wordGlow.classList.add('is-speaking');}};
  utterance.onend=()=>{voiceState='idle';voiceToggle.hidden=true;voiceStop.hidden=true;clearWordGlow();voiceStatus.textContent='Voice briefing complete.';};
  utterance.onerror=()=>{voiceState='idle';voiceToggle.hidden=true;voiceStop.hidden=true;clearWordGlow();voiceStatus.textContent='Automatic voice playback was blocked. Tap Listen to start.';voiceToggle.hidden=false;voiceToggle.textContent='▶ Listen';};
  window.speechSynthesis.speak(utterance);
 };
 const runScan=async()=>{
  if(busy)return;
  busy=true;const token=++requestToken;activeScanController=new AbortController();lastReport='';stopVoice();
  if(report)report.replaceChildren();
  if(errorBox){errorBox.hidden=true;errorBox.textContent='';}
  if(scanState){scanState.hidden=false;scanState.querySelector('strong').textContent='Analyzing your platform';}
  if(meta)meta.textContent='Live scan in progress…';
  const rescan=$('wf-ai-rescan');if(rescan){rescan.disabled=true;rescan.textContent='Scanning…';}
  try{
   const result=await api('/api/admin/ai-analyst/ask',{method:'POST',signal:activeScanController.signal,body:JSON.stringify({question:'Run a comprehensive system-wide executive analysis of WORLD FOREX 254 using the latest available platform snapshot. Summarize the current overall health, customer growth and activity, verified and pending deposits, failed payment signals, support workload, LIVE S.M virtual activity, data-quality limitations, the most important risks and opportunities, and the top three practical actions for the administrator. Clearly distinguish customer deposits from company revenue or profit and virtual trading activity from real cash. Use readable section labels and concise bullet points; prioritize actionable findings.'})});
   if(token!==requestToken)return;
   lastReport=cleanAnalystSpeechText(String(result.answer||''));
   if(!lastReport)throw Error('The analyst returned an empty briefing. Please run the scan again.');
   renderAnalystReport(report,lastReport);
   if(scanState)scanState.hidden=true;
   if(meta)meta.textContent='Generated '+new Date(result.generatedAt||Date.now()).toLocaleString('en-KE');
   if('speechSynthesis'in window){if(voiceStatus)voiceStatus.textContent='Starting voice briefing…';speak();}
   else if(voiceStatus)voiceStatus.textContent='Voice playback is not supported in this browser.';
  }catch(err){
   if(token!==requestToken)return;
   if(scanState){scanState.hidden=false;scanState.querySelector('strong').textContent='Analysis unavailable';scanState.querySelector('small').textContent='The scan could not be completed. Your dashboard data has not been changed.';}
   if(errorBox){errorBox.textContent=err.message||'The system analysis could not be completed.';errorBox.hidden=false;}
   if(meta)meta.textContent='Scan unsuccessful · Try again';
   if(voiceStatus)voiceStatus.textContent='No report is available to read.';
  }finally{if(token===requestToken){busy=false;activeScanController=null;if(rescan){rescan.disabled=false;rescan.textContent='↻ Run again';}}}
 };
 const open=()=>{panel.hidden=false;document.body.classList.add('wf-ai-briefing-open');runScan();};
 const close=()=>{requestToken++;if(activeScanController){activeScanController.abort();activeScanController=null;}busy=false;const rescan=$('wf-ai-rescan');if(rescan){rescan.disabled=false;rescan.textContent='↻ Run again';}panel.hidden=true;document.body.classList.remove('wf-ai-briefing-open');stopVoice();if(scanState){scanState.hidden=true;}if(errorBox){errorBox.hidden=true;errorBox.textContent='';}};
 orb.addEventListener('click',open);
 $('wf-ai-close')?.addEventListener('click',close);
 panel.querySelector('.wf-ai-backdrop')?.addEventListener('click',close);
 $('wf-ai-rescan')?.addEventListener('click',runScan);
 voiceToggle?.addEventListener('click',()=>{
  if(!('speechSynthesis'in window))return;
  if(voiceState==='speaking'&&window.speechSynthesis.speaking){window.speechSynthesis.pause();voiceState='paused';voiceToggle.textContent='▶ Resume';voiceStatus.textContent='Voice briefing paused.';}
  else if(voiceState==='paused'&&window.speechSynthesis.paused){window.speechSynthesis.resume();voiceState='speaking';voiceToggle.textContent='Ⅱ Pause';voiceStatus.textContent='Resuming voice briefing…';}
  else speak();
 });
 voiceStop?.addEventListener('click',stopVoice);
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&panel&&!panel.hidden)close();});
}

async function initAdminAnalystPage(){
 const root=$('subpage-content'),find=id=>root?.querySelector('#'+id);
 const fmt=value=>Number(value||0).toLocaleString('en-KE',{maximumFractionDigits:2});
 const status=find('ai-analyst-data-status'),connection=find('ai-analyst-connection'),answer=find('ai-analyst-answer'),askButton=find('ai-analyst-ask');
 let lastAnswer='',voiceActive=false;
 const setConnection=(ok,label)=>{if(connection){connection.classList.toggle('is-online',Boolean(ok));connection.classList.toggle('is-offline',!ok);const text=connection.querySelector('span');if(text)text.textContent=label;}};
 const setVoiceState=state=>{
  voiceActive=state==='speaking'||state==='paused';
  const play=find('ai-analyst-speak'),pause=find('ai-analyst-pause'),stop=find('ai-analyst-stop');
  if(play)play.hidden=!lastAnswer||voiceActive;
  if(pause)pause.hidden=state!=='speaking'&&state!=='paused';
  if(stop)stop.hidden=!voiceActive;
  if(pause)pause.textContent=state==='paused'?'▶ Resume':'Ⅱ Pause';
 };
 const stopVoice=()=>{if('speechSynthesis' in window)window.speechSynthesis.cancel();setVoiceState('ready');};
 const loadMetrics=async()=>{
  if(status)status.textContent='Refreshing anonymized platform metrics…';
  setConnection(false,'Updating');
  try{
   const result=await api('/api/admin/ai-analyst/overview');
   const m=result.metrics||{},d=m.deposits||{},live=m.liveSm||{},growth=m.registrations||{},activity=m.customerActivity||{};
   if(find('ai-kpi-users'))find('ai-kpi-users').textContent=fmt(m.registeredCustomers);
   if(find('ai-kpi-new30'))find('ai-kpi-new30').textContent=fmt(growth.last30Days);
   if(find('ai-kpi-deposits'))find('ai-kpi-deposits').textContent='KSh '+fmt(d.successfulTotalKes);
   if(find('ai-kpi-pending'))find('ai-kpi-pending').textContent='KSh '+fmt(d.pendingTotalKes);
   if(find('ai-kpi-live'))find('ai-kpi-live').textContent=fmt(live.tradesRecorded);
   if(find('ai-kpi-referrals'))find('ai-kpi-referrals').textContent=fmt(activity.referralSignups);
   if(status)status.textContent=(m.dataQuality?.cappedTables?.length?'Some datasets reached the 5,000-row analysis limit.':'All available analytics loaded.')+' · Signed in last 7 days: '+fmt(activity.signedInLast7Days);
   if(find('ai-analyst-data-time'))find('ai-analyst-data-time').textContent='Updated '+new Date(m.generatedAt||Date.now()).toLocaleString('en-KE');
   setConnection(true,'Connected');
  }catch(error){if(status)status.textContent=error.message||'Could not load analytics.';setConnection(false,'Unavailable');}
 };
 const ask=async question=>{
  const clean=String(question||find('ai-analyst-question')?.value||'').trim();
  if(clean.length<3){const message=find('ai-analyst-input-message');if(message){message.textContent='Please enter a question first.';message.hidden=false;}find('ai-analyst-question')?.focus();return;}
  const inputMessage=find('ai-analyst-input-message');if(inputMessage){inputMessage.hidden=true;inputMessage.textContent='';}
  if(answer)answer.closest('#ai-analyst-response')?.setAttribute('hidden','');
  if(askButton){askButton.disabled=true;askButton.innerHTML='<span>Analyzing…</span>';}
  if(find('ai-analyst-answer-meta'))find('ai-analyst-answer-meta').textContent='Analyzing current platform data';
  if(find('ai-analyst-answer-meta'))find('ai-analyst-answer-meta').textContent='Analysis in progress';
  setConnection(true,'Connected');
  stopVoice();
  try{
   const result=await api('/api/admin/ai-analyst/ask',{method:'POST',body:JSON.stringify({question:clean})});
   lastAnswer=cleanAnalystSpeechText(String(result.answer||''));
   if(!lastAnswer)throw new Error('The analyst returned an empty report. Please try again.');
   renderAnalystReport(answer,lastAnswer);
   answer?.closest('#ai-analyst-response')?.removeAttribute('hidden');
   if(find('ai-analyst-answer-meta'))find('ai-analyst-answer-meta').textContent='Generated '+new Date(result.generatedAt||Date.now()).toLocaleString('en-KE')+' · '+(result.model||'Gemini');
   setVoiceState('ready');
  }catch(error){lastAnswer='';if(answer)answer.closest('#ai-analyst-response')?.setAttribute('hidden','');const message=find('ai-analyst-input-message');if(message){message.textContent=error.message||'AI Analyst could not complete the request.';message.hidden=false;}if(find('ai-analyst-answer-meta'))find('ai-analyst-answer-meta').textContent='Analysis unavailable · Try again';setVoiceState('ready');}
  finally{if(askButton){askButton.disabled=false;askButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 4 17 8-17 8 3-8-3-8Zm3 8h14"/></svg><span>Send</span>';}}
 };
 find('admin-analyst-back')?.addEventListener('click',()=>openPage('admin'));
 find('admin-analyst-refresh')?.addEventListener('click',loadMetrics);
 askButton?.addEventListener('click',()=>ask());
 find('ai-analyst-question')?.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter')ask();});
 root?.querySelectorAll('[data-analyst-question]').forEach(button=>button.addEventListener('click',()=>{
  root.querySelectorAll('[data-analyst-question]').forEach(tab=>{const active=tab===button;tab.classList.toggle('active',active);tab.setAttribute('aria-pressed',String(active));});
  const question=button.getAttribute('data-analyst-question')||'';
  if(find('ai-analyst-question'))find('ai-analyst-question').value=question;
  ask(question);
 }));
 find('ai-analyst-speak')?.addEventListener('click',()=>{
  if(!lastAnswer||!('speechSynthesis' in window))return;
  window.speechSynthesis.cancel();
  const utterance=new SpeechSynthesisUtterance(lastAnswer);
  utterance.rate=1;utterance.pitch=1;
  utterance.onstart=()=>setVoiceState('speaking');
  utterance.onend=()=>setVoiceState('ready');
  utterance.onerror=()=>setVoiceState('ready');
  window.speechSynthesis.speak(utterance);
 });
 find('ai-analyst-pause')?.addEventListener('click',()=>{
  if(!('speechSynthesis' in window))return;
  if(window.speechSynthesis.paused){window.speechSynthesis.resume();setVoiceState('speaking');}
  else if(window.speechSynthesis.speaking){window.speechSynthesis.pause();setVoiceState('paused');}
 });
 find('ai-analyst-stop')?.addEventListener('click',stopVoice);
 if(!('speechSynthesis' in window))find('ai-analyst-speak')?.setAttribute('title','Voice reports are not supported in this browser.');
 setVoiceState('ready');
 await loadMetrics();
}
function pageContent(id){
 if(id==='profile')return renderProfilePage();
 if(id==='change-name')return renderChangeNamePage();
 if(id==='change-password')return renderChangePasswordPage();
 if(id==='change-phone')return renderChangePhonePage();
 if(id==='withdraw')return renderWithdrawalPage();
 if(id==='history')return renderHistoryPage();
 if(id==='deposit')return renderDepositPage();
 if(id==='admin-live-credit')return renderAdminLiveCreditPage();
 if(id==='admin-analyst')return renderAdminAnalystPage();
 if(id==='admin'||id==='admin-access')return '<div id="admin-dashboard" class="admin-dashboard '+(id==='admin-access'?'admin-access-only':'admin-overview-only')+'"><div class="status-note">Loading administrator data…</div></div>';
 if(id==='admin-users')return renderAdminUsersPage();
 if(id==='referrals')return renderReferralPage();
 if(id==='support')return renderSupportPage();
 if(id==='bonus')return renderBonusPage();
 if(id==='how-to-trade')return '<div class="page-copy"><h3>Order workflow</h3><p>Select an instrument and timeframe, choose BUY or SELL, then enter a stake within the displayed limits. Demo orders settle after six seconds using the existing simulated reward engine.</p><h3>LIVE · S.M mode</h3><p>LIVE S.M mode is a virtual simulation. It does not place real forex orders or generate cash-value trading profits. Outcomes are generated by the platform\'s virtual outcome model and update only the virtual LIVE balance. Market charts are reference information only.</p><p>Deposits and the real KES wallet remain separate from the virtual LIVE balance.</p></div>';
 return '<div class="status-note">This section is not available.</div>';
}
async function checkAdminAccess(){
 const nav=$('admin-nav');
 if(!session){nav?.classList.add('hidden');return false;}
 try{
  await api('/api/admin/me');
  nav?.classList.remove('hidden');return true;
 }catch(firstError){
  const email=String(session.user?.email||'').trim().toLowerCase();
  // One-time bootstrap remains restricted to the original owner identity.
  if(email!=='candlemaster.admin@gmail.com'){
   nav?.classList.add('hidden');
   throw firstError;
  }
  try{
   await api('/api/admin/bootstrap',{method:'POST',body:'{}'});
   await getValidSession(true);
   await api('/api/admin/me');
   nav?.classList.remove('hidden');return true;
  }catch(secondError){
   console.error('[admin verification]',firstError.message,secondError.message);
   throw Error(secondError.message||firstError.message||'Administrator verification failed.');
  }
 }
}

function renderAdminUsersPage(){
 return '<section class="admin-section admin-customer-directory"><div class="admin-section-head"><div><p class="eyebrow">ADMINISTRATION · CUSTOMER RECORDS</p><h2>User Management</h2><p>Review registered customer accounts and registration attempts that did not complete.</p></div><button id="admin-users-back" type="button" class="admin-secondary-button">Payments monitor</button></div>'+
 '<div class="admin-user-tabs" role="tablist" aria-label="User records"><button type="button" data-admin-user-tab="registered" class="active" role="tab" aria-selected="true">Registered users</button><button type="button" data-admin-user-tab="attempts" role="tab" aria-selected="false">Registration attempts</button><button type="button" data-admin-user-tab="deposits" role="tab" aria-selected="false">Incomplete / failed deposits</button></div>'+
 '<div class="admin-user-toolbar"><input id="admin-user-search" type="search" placeholder="Search name, email or phone" autocomplete="off"><button type="button" id="admin-users-refresh">Refresh</button></div>'+
 '<div class="admin-user-results-head"><span id="admin-user-count">Loading records…</span><span id="admin-user-page-label"></span></div>'+
 '<div id="admin-user-records" class="admin-user-records" aria-live="polite"><div class="status-note">Loading records…</div></div>'+
 '<div class="admin-user-pagination"><button type="button" id="admin-users-prev" disabled>Previous</button><button type="button" id="admin-users-next" disabled>Next</button></div>'+
 '<p class="admin-user-privacy-note">Account records are visible only to authorized administrators. Passwords and authentication secrets are never displayed or stored in registration attempt records.</p></section>';
}
function initAdminUsersPage(){
 const root=$('admin-users-page')||$('subpage-content');
 const list=$('admin-user-records'),search=$('admin-user-search');
 if(!list)return;
 let activeTab='registered',page=1,pages=1,requestToken=0,searchTimer=null;
 const formatDate=value=>value?new Date(value).toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short'}):'—';
 const statusLabel=value=>value==='verified'?'EMAIL VERIFIED':value==='email_unconfirmed'?'EMAIL NOT VERIFIED':String(value||'').replace(/_/g,' ').toUpperCase();
 const setTab=tab=>{
  activeTab=tab;page=1;
  root.querySelectorAll('[data-admin-user-tab]').forEach(button=>{
   const active=button.dataset.adminUserTab===tab;button.classList.toggle('active',active);button.setAttribute('aria-selected',String(active));
  });
  if(search)search.placeholder=tab==='registered'?'Search name, email or phone':tab==='attempts'?'Search attempted email, name or phone':'Search customer name, email or phone';
  loadRecords();
 };
 const loadRecords=async()=>{
  const token=++requestToken;list.innerHTML='<div class="status-note">Loading '+(activeTab==='registered'?'registered users':activeTab==='attempts'?'registration attempts':'incomplete and failed deposits')+'…</div>';
  const query=new URLSearchParams({page:String(page),limit:'50',search:String(search?.value||'').trim()});
  try{
   const endpoint=activeTab==='registered'?'/api/admin/customer-users':activeTab==='attempts'?'/api/admin/registration-attempts':'/api/admin/incomplete-deposits';
   const result=await api(endpoint+'?'+query.toString());
   if(token!==requestToken)return;
   const records=activeTab==='registered'?(result.users||[]):activeTab==='attempts'?(result.attempts||[]):(result.deposits||[]);
   pages=Math.max(1,Number(result.pages)||1);
   $('admin-user-count').textContent=Number(result.total||0).toLocaleString()+(activeTab==='registered'?' registered accounts':activeTab==='attempts'?' recorded attempts':' incomplete / unsuccessful deposits');
   $('admin-user-page-label').textContent='Page '+page+' of '+pages;
   $('admin-users-prev').disabled=page<=1;$('admin-users-next').disabled=page>=pages;
   if(!records.length){list.innerHTML='<div class="admin-user-empty"><strong>No '+(activeTab==='registered'?'registered users':activeTab==='attempts'?'registration attempts':'incomplete or unsuccessful deposits')+' found</strong><span>'+(search?.value?'Try a different search.':'Records will appear here when available.')+'</span></div>';return;}
   list.innerHTML=records.map(record=>{
    if(activeTab==='registered'){
     const status=statusLabel(record.status);
     return '<article class="admin-customer-card"><div class="admin-customer-card-top"><div><strong>'+safe(record.display_name||'Name not provided')+'</strong><span>'+safe(record.email||'Email unavailable')+'</span></div><span class="admin-user-status '+(record.status==='verified'?'verified':'unverified')+'">'+status+'</span></div><div class="admin-customer-card-meta"><span><small>PHONE</small><b>'+safe(record.phone_e164||'Not provided')+'</b></span><span><small>REGISTERED</small><b>'+safe(formatDate(record.created_at))+'</b></span><span><small>LAST SIGN-IN</small><b>'+safe(formatDate(record.last_sign_in_at))+'</b></span></div></article>';
    }
    if(activeTab==='attempts')return '<article class="admin-customer-card admin-attempt-card"><div class="admin-customer-card-top"><div><strong>'+safe(record.display_name||'Name not provided')+'</strong><span>'+safe(record.email)+'</span></div><span class="admin-user-status failed">INCOMPLETE</span></div><div class="admin-customer-card-meta"><span><small>PHONE</small><b>'+safe(record.phone_e164||'Not provided')+'</b></span><span><small>ATTEMPTED</small><b>'+safe(formatDate(record.attempted_at))+'</b></span><span><small>SOURCE</small><b>'+safe(record.referral_source||'Not specified')+'</b></span></div><p class="admin-attempt-reason"><b>'+safe(statusLabel(record.reason_code))+'</b> · '+safe(record.reason_message)+'</p></article>';
    const depositStatus=String(record.status||'unknown').toLowerCase(),pending=depositStatus==='pending';
    const statusClass=pending?'unverified':'failed';
    return '<article class="admin-customer-card admin-deposit-attempt-card"><div class="admin-customer-card-top"><div><strong>'+safe(record.display_name||'Customer')+'</strong><span>'+safe(record.email||'Email unavailable')+'</span></div><span class="admin-user-status '+statusClass+'">'+safe(depositStatus.replace(/_/g,' ').toUpperCase())+'</span></div><div class="admin-customer-card-meta"><span><small>AMOUNT</small><b class="admin-deposit-attempt-amount">KSh '+Number(record.amount_kes||0).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2})+'</b></span><span><small>PHONE</small><b>'+safe(record.phone_e164||'Not provided')+'</b></span><span><small>INITIATED</small><b>'+safe(formatDate(record.initiated_at))+'</b></span><span><small>PAYMENT PROVIDER</small><b>'+safe(String(record.provider||'Unknown').replace(/_/g,' ').toUpperCase())+'</b></span></div></article>';
   }).join('');
  }catch(error){if(token===requestToken)list.innerHTML='<div class="admin-user-empty"><strong>Could not load records</strong><span>'+safe(error.message||'Please refresh and try again.')+'</span></div>';}
 };
 root.querySelectorAll('[data-admin-user-tab]').forEach(button=>button.addEventListener('click',()=>setTab(button.dataset.adminUserTab)));
 $('admin-users-back')?.addEventListener('click',()=>openPage('admin'));
 $('admin-users-refresh')?.addEventListener('click',loadRecords);
 $('admin-users-prev')?.addEventListener('click',()=>{if(page>1){page--;loadRecords()}});
 $('admin-users-next')?.addEventListener('click',()=>{if(page<pages){page++;loadRecords()}});
 search?.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{page=1;loadRecords()},250)});
 loadRecords();
}

async function loadAdminDashboard(){
 const root=$('admin-dashboard');if(!root)return;
 try{
  const d=await api('/api/admin/overview');
  const deposits=Array.isArray(d.deposits)?d.deposits:[];
  const failedDeposits=Array.isArray(d.failedDeposits)?d.failedDeposits:[];
  const funds=d.merchantFunds||{},verified=funds.source!=='not_connected'&&funds.verified_at;
  const safeNumber=value=>{const n=Number(value);return Number.isFinite(n)?n:0};
  const failedKesAllTime=safeNumber(d.failedKesAllTime);
  const failedCountAllTime=Math.max(0,Math.floor(safeNumber(d.failedCountAllTime)));
  const fmt=n=>'KSh '+safeNumber(n).toLocaleString('en-KE',{maximumFractionDigits:0});
  const dateOf=x=>new Date(x.initiated_at||x.created_at||0);
  const moneyTotal=(items,status)=>items.filter(x=>x.status===status).reduce((sum,x)=>sum+safeNumber(x.amount_kes),0);
  const failedAmountTotal=items=>items.reduce((sum,x)=>sum+safeNumber(x.amount_kes),0);
  const dayKey=date=>{const x=new Date(date);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
  const today=dayKey(new Date());
  const last7=Array.from({length:7},(_,i)=>{const date=new Date();date.setHours(0,0,0,0);date.setDate(date.getDate()-(6-i));return {key:dayKey(date),label:date.toLocaleDateString('en',{weekday:'short'}),total:0}});
  deposits.filter(x=>x.status==='succeeded').forEach(x=>{const bucket=last7.find(v=>v.key===dayKey(dateOf(x)));if(bucket)bucket.total+=safeNumber(x.amount_kes)});
  const maxBar=Math.max(1,...last7.map(x=>x.total));
  const bars=last7.map(x=>'<div class="admin-chart-column"><div class="admin-chart-bar-wrap"><i style="height:'+Math.max(4,Math.round(x.total/maxBar*100))+'%"></i></div><small>'+x.label+'</small><b>'+fmt(x.total)+'</b></div>').join('');
  const customerDeposits=deposits.filter(x=>!['failed','cancelled','canceled','reversed','expired','rejected'].includes(String(x.status||'').toLowerCase()));
  const customerIdentity=x=>String(x.user_id||x.customer_email||x.customer_phone||x.phone_e164||x.customer_name||'unknown').trim().toLowerCase();
  const customerTotals=new Map();
  customerDeposits.forEach(x=>{
   const key=customerIdentity(x);
   customerTotals.set(key,(customerTotals.get(key)||0)+safeNumber(x.amount_kes));
  });
  const rows=[...customerDeposits].sort((a,b)=>dateOf(b)-dateOf(a)).map(x=>{
   const identity=customerIdentity(x);
   const status=String(x.status||'').toLowerCase();
   const statusLabel=status==='succeeded'?'VERIFIED':'PENDING';
   return '<article class="admin-deposit-item" data-deposit-id="'+safe(x.id)+'" data-customer-name="'+safe(x.customer_name||'Customer').toLowerCase()+'" data-customer-key="'+safe(identity)+'" data-date="'+dateOf(x).getTime()+'"><div class="admin-deposit-item-main"><strong class="admin-deposit-customer">'+safe(x.customer_name||'Customer')+'</strong><span class="admin-deposit-amount">'+fmt(x.amount_kes)+'</span></div><div class="admin-deposit-item-details"><span class="admin-deposit-total-label">Customer total <b data-customer-total>'+fmt(customerTotals.get(identity)||0)+'</b></span><time class="admin-deposit-date">'+dateOf(x).toLocaleString()+'</time><span class="admin-deposit-status '+(status==='succeeded'?'succeeded':'pending')+'">'+statusLabel+'</span></div></article>';
  }).join('');
  root.innerHTML='<div class="admin-console-head"><div><p class="eyebrow">WORLDFOREX254 · ADMIN OPERATIONS</p><h2 class="admin-payments-title">Payments Monitor</h2><span>'+safe(session?.user?.email||'')+'</span></div><div class="admin-console-actions"><button id="admin-theme-toggle" class="admin-theme-toggle" type="button" aria-label="Switch to light mode" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg></button><div class="admin-account-menu-wrap"><button id="admin-account-menu" class="admin-account-menu" type="button" aria-label="Open administrator account menu" aria-expanded="false" aria-haspopup="true"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg></button><div id="admin-account-dropdown" class="admin-account-dropdown" hidden><div class="admin-account-dropdown-label">ADMINISTRATOR ACCOUNT</div><div class="admin-account-dropdown-email">'+safe(session?.user?.email||'')+'</div><button id="admin-logout" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17l5-5-5-5M15 12H3M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/></svg><span>Log out</span></button></div></div></div></div>'+
   '<div class="admin-security-note"><span class="admin-live-dot"></span> Administrator access verified · restricted administrator session <button type="button" id="admin-access-open" class="admin-access-open">Administrator access settings</button><button type="button" id="admin-access-back" class="admin-access-back">Back to admin dashboard</button></div><div class="admin-quick-actions"><button id="admin-open-users" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.8M17 15a5 5 0 0 1 3.5 4.5"/></svg><span>User management</span></button><button id="admin-open-live-credit" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M15 9.5c-.6-.8-1.7-1.2-3-1.2-1.7 0-2.8.8-2.8 2s1 1.8 2.8 2.2 2.8 1 2.8 2.2-1.1 2-2.8 2c-1.3 0-2.4-.4-3-1.2"/></svg><span>Credit LIVE balance</span></button></div>'+
   '<section class="admin-section admin-manage-admins"><div class="admin-section-head"><div><h3>Administrator accounts</h3><p>Invite another trusted person to access this admin workspace.</p></div><span class="admin-status succeeded">OWNER CONTROLLED</span></div><form id="admin-invite-form" class="admin-invite-form"><label for="admin-invite-email">ADMIN EMAIL ADDRESSES</label><textarea id="admin-invite-email" rows="4" autocomplete="off" maxlength="5000" placeholder="alex@example.com&#10;sam@example.com&#10;lee@example.com" required></textarea><small class="admin-invite-hint">Enter one email per line. You can also separate addresses with commas or semicolons.</small><div class="admin-invite-controls"><button id="admin-invite-submit" type="submit">Send invitations</button></div><p id="admin-invite-status" role="status" aria-live="polite"></p></form><div class="admin-user-list-head">AUTHORIZED ADMINISTRATORS</div><div id="admin-user-list" class="admin-user-list">Loading administrator accounts…</div></section>'+
   '<section id="admin-create-admin-section" class="admin-section admin-create-admin-section hidden"><div class="admin-section-head"><div><h3>Create Admin Account</h3><p>Create and activate an administrator account directly. No invitation link is required.</p></div><span class="admin-status succeeded">SUPREME ADMIN ONLY</span></div><form id="admin-create-admin-form" class="admin-create-admin-form"><label for="admin-new-name">FULL NAME</label><input id="admin-new-name" type="text" minlength="2" maxlength="80" autocomplete="name" placeholder="Enter full name" required><label for="admin-new-email">EMAIL ADDRESS</label><input id="admin-new-email" type="email" maxlength="254" autocomplete="email" placeholder="newadmin@example.com" required><label for="admin-new-password">TEMPORARY PASSWORD</label><input id="admin-new-password" type="password" minlength="10" maxlength="72" autocomplete="new-password" placeholder="At least 10 characters" required><label for="admin-new-password-confirm">CONFIRM PASSWORD</label><input id="admin-new-password-confirm" type="password" minlength="10" maxlength="72" autocomplete="new-password" placeholder="Re-enter password" required><small class="admin-invite-hint">The account will be activated immediately. Share the password with the new administrator through a private channel; it is not emailed.</small><button id="admin-create-admin-submit" type="submit">Create Admin Account</button><p id="admin-create-admin-status" role="status" aria-live="polite"></p></form></section>'+
   '<section class="admin-section admin-share-section"><div class="admin-section-head"><div><h3>Shared Deposit Dashboard</h3><p>Create a separate read-only link for people you choose to share it with.</p></div><span class="admin-status succeeded">READ ONLY</span></div><div class="admin-share-actions"><button type="button" id="admin-create-deposit-share">Generate share link</button><button type="button" id="admin-copy-deposit-share" disabled>Copy link</button><button type="button" id="admin-revoke-deposit-share" class="admin-remove-btn" disabled>Revoke link</button></div><input id="admin-deposit-share-url" class="admin-share-url" type="url" readonly placeholder="Your secure deposit dashboard link will appear here"><p id="admin-deposit-share-status" class="admin-share-status" role="status" aria-live="polite">No shared dashboard link has been generated.</p><small>The shared page shows successful deposits only. Customer phone numbers, emails and full receipt references are not displayed. Generating a new link automatically revokes the previous one.</small></section>'+
   '<section class="admin-overview-top"><div><p class="eyebrow">FINANCIAL OVERVIEW</p><h3>Deposit performance</h3><p>Track customer payments and transaction activity.</p></div><div class="admin-range-switch" role="group" aria-label="Deposit date range"><button type="button" data-range="today">Today</button><button type="button" data-range="7d" class="active">7 days</button><button type="button" data-range="30d">30 days</button><button type="button" data-range="all">All time</button></div></section>'+
   '<div class="admin-stat-grid admin-stat-grid-live"><article class="admin-stat"><small>REGISTERED CUSTOMERS</small><strong>'+(safeNumber(d.memberCount)>=0?Math.floor(safeNumber(d.memberCount)):0).toLocaleString()+'</strong><span>All registered accounts</span></article><article class="admin-stat"><small>SUCCESSFUL DEPOSITS</small><strong id="admin-kpi-success">'+fmt(moneyTotal(deposits.filter(x=>dateOf(x)>=new Date(Date.now()-7*86400000)),'succeeded'))+'</strong><span id="admin-kpi-success-count">Verified transactions</span></article><article class="admin-stat"><small>PENDING DEPOSITS</small><strong id="admin-kpi-pending">'+fmt(moneyTotal(deposits.filter(x=>dateOf(x)>=new Date(Date.now()-7*86400000)),'pending'))+'</strong><span id="admin-kpi-pending-count">Awaiting confirmation</span></article><article class="admin-stat"><small>FAILED DEPOSITS</small><strong id="admin-kpi-failed">'+fmt(failedAmountTotal(failedDeposits.filter(x=>dateOf(x)>=new Date(Date.now()-7*86400000))))+'</strong><span id="admin-kpi-failed-count">'+failedDeposits.filter(x=>dateOf(x)>=new Date(Date.now()-7*86400000)).length.toLocaleString('en-KE')+' unsuccessful attempts · 7 days</span></article></div>'+
   '<div class="admin-analytics-grid"><section class="admin-section admin-chart-card"><div class="admin-section-head"><div><h3>Successful deposit volume</h3><p>Daily confirmed payments · last 7 days</p></div><span class="admin-chart-total">'+fmt(last7.reduce((a,b)=>a+b.total,0))+'</span></div><div class="admin-volume-chart">'+bars+'</div></section><section class="admin-section admin-quick-summary"><div class="admin-section-head"><h3>Payment health</h3><span class="admin-status '+(deposits.some(x=>x.status==='pending')?'pending':'succeeded')+'">'+(deposits.some(x=>x.status==='pending')?'IN PROGRESS':'STABLE')+'</span></div><div class="admin-health-row"><span>Successful</span><b>'+deposits.filter(x=>x.status==='succeeded').length+'</b></div><div class="admin-health-row"><span>Pending</span><b>'+deposits.filter(x=>x.status==='pending').length+'</b></div><div class="admin-health-row"><span>Failed</span><b>'+deposits.filter(x=>x.status==='failed').length+'</b></div><div class="admin-health-row"><span>Active records</span><b>'+(Number.isFinite(Number(d.depositCount))&&Number(d.depositCount)>=0?Math.floor(Number(d.depositCount)):deposits.length)+'</b></div></section></div>'+
   '<section class="admin-section admin-merchant-withdrawals"><div class="admin-section-head"><div><h3>Merchant withdrawals</h3><p>Verified merchant settlement balance</p></div><span class="admin-status '+(verified?'succeeded':'pending')+'">'+(verified?'BALANCE VERIFIED':'PAYOUTS LOCKED')+'</span></div><div class="admin-funds-value">'+(verified?fmt(funds.available_kes):'KSh 0.00')+'</div><p>'+(verified?'Source: '+safe(funds.source)+' · Verified '+new Date(funds.verified_at).toLocaleString():'No live merchant settlement feed is connected. Successful deposit totals are not the same as cash available to withdraw.')+'</p><div class="admin-payout-form"><label for="admin-payout-amount">WITHDRAWAL AMOUNT (KES)</label><input id="admin-payout-amount" type="number" min="1" step="1" placeholder="Enter amount" disabled><label for="admin-payout-destination">PAYOUT DESTINATION</label><input id="admin-payout-destination" type="text" placeholder="Merchant payout account" disabled><button class="admin-payout-disabled" type="button" disabled>Withdraw merchant funds</button></div><small>Only this administrator can initiate withdrawals. Payout controls unlock after Safaricom production payout approval and verified merchant settlement are connected.</small></section>'+
   '<section class="admin-section admin-payment-section"><div class="admin-section-head"><div><h3>Payment transactions</h3><p>Deposits are listed individually in date order, with each customer’s running total.</p></div></div><div class="admin-table-tools"><input id="admin-deposit-search" type="search" placeholder="Search customer name…" aria-label="Search customer name"><span id="admin-visible-count">'+customerDeposits.length+' deposits · '+new Set(customerDeposits.map(customerIdentity)).size+' customers</span></div><div id="admin-customer-list" class="admin-deposit-list">'+(rows||'<p class="admin-customer-empty">No deposit records.</p>')+'</div></section>'+
   '';
  const shareCreate=$('admin-create-deposit-share');
  const shareCopy=$('admin-copy-deposit-share');
  const shareRevoke=$('admin-revoke-deposit-share');
  const shareUrl=$('admin-deposit-share-url');
  const shareStatus=$('admin-deposit-share-status');
  const shareStorageKey='cm_deposit_share_link';
  const refreshDepositShareStatus=async()=>{
   try{
    const status=await api('/api/admin/deposit-share-link/status');
    let saved=null;try{saved=JSON.parse(localStorage.getItem(shareStorageKey)||'null')}catch{}
    if(status.active){
     if(saved?.url&&saved.created_at===status.created_at){shareUrl.value=saved.url;shareCopy.disabled=false;shareStatus.textContent='Your active share link is ready to copy.';}
     else{shareUrl.value='';shareCopy.disabled=true;shareStatus.textContent='A share link is already active. This device does not have its URL; generate a new link to rotate it.';}
     shareRevoke.disabled=false;shareCreate.textContent='Generate new link';
    }else{
     shareUrl.value='';shareCopy.disabled=true;shareRevoke.disabled=true;shareCreate.textContent='Generate share link';
     shareStatus.textContent='No shared dashboard link is active.';
     localStorage.removeItem(shareStorageKey);
    }
   }catch(error){shareStatus.textContent='Could not check the share link: '+error.message;}
  };
  shareCreate?.addEventListener('click',async()=>{
   shareCreate.disabled=true;shareCreate.textContent='Generating…';shareStatus.textContent='Creating a secure read-only link…';
   try{
    const result=await api('/api/admin/deposit-share-link',{method:'POST',body:'{}'});
    shareUrl.value=result.url;shareCopy.disabled=false;shareRevoke.disabled=false;
    try{localStorage.setItem(shareStorageKey,JSON.stringify({url:result.url,created_at:result.created_at}))}catch{}
    shareStatus.textContent=result.message||'Share link created. Copy it and send it to your chosen viewers.';
   }catch(error){shareStatus.textContent=error.message||'Could not generate the share link.';}
   finally{shareCreate.disabled=false;shareCreate.textContent='Generate new link';}
  });
  shareCopy?.addEventListener('click',async()=>{
   if(!shareUrl.value)return;
   try{await navigator.clipboard.writeText(shareUrl.value);shareStatus.textContent='Link copied. You can now share it.';}
   catch{shareUrl.focus();shareUrl.select();const copied=document.execCommand('copy');shareStatus.textContent=copied?'Link copied. You can now share it.':'Select and copy the link above.';}
  });
  shareRevoke?.addEventListener('click',async()=>{
   if(!confirm('Revoke the shared deposit dashboard link? Anyone using it will lose access.'))return;
   shareRevoke.disabled=true;shareStatus.textContent='Revoking shared link…';
   try{
    await api('/api/admin/deposit-share-link/revoke',{method:'POST',body:'{}'});
    shareUrl.value='';shareCopy.disabled=true;shareRevoke.disabled=true;
    try{localStorage.removeItem(shareStorageKey)}catch{}
    shareStatus.textContent='The shared dashboard link has been revoked.';
    shareCreate.textContent='Generate share link';
   }catch(error){shareRevoke.disabled=false;shareStatus.textContent=error.message||'Could not revoke the link.';}
  });
  await refreshDepositShareStatus();
  const inviteForm=$('admin-invite-form');
  const inviteInput=$('admin-invite-email');
  const inviteButton=$('admin-invite-submit');
  const inviteStatus=$('admin-invite-status');
  const createAdminForm=$('admin-create-admin-form');
  const createAdminStatus=$('admin-create-admin-status');
  const createAdminButton=$('admin-create-admin-submit');
  createAdminForm?.addEventListener('submit',async event=>{
   event.preventDefault();
   const name=String($('admin-new-name')?.value||'').trim();
   const email=String($('admin-new-email')?.value||'').trim().toLowerCase();
   const password=String($('admin-new-password')?.value||'');
   const confirmation=String($('admin-new-password-confirm')?.value||'');
   if(!createAdminForm.reportValidity())return;
   if(password!==confirmation){if(createAdminStatus)createAdminStatus.textContent='The passwords do not match.';return;}
   if(password.length<10){if(createAdminStatus)createAdminStatus.textContent='Use a password with at least 10 characters.';return;}
   if(createAdminButton){createAdminButton.disabled=true;createAdminButton.textContent='Creating account…';}
   if(createAdminStatus)createAdminStatus.textContent='Creating and activating the administrator account…';
   try{
    const result=await api('/api/admin/admins/create',{method:'POST',body:JSON.stringify({name,email,password})});
    createAdminForm.reset();
    if(createAdminStatus)createAdminStatus.textContent='Admin account created and activated for '+result.email+'. Share the password securely so they can log in.';
    await refreshAdminUsers();
   }catch(error){
    if(createAdminStatus)createAdminStatus.textContent=error.message||'Could not create the administrator account.';
   }finally{
    if(createAdminButton){createAdminButton.disabled=false;createAdminButton.textContent='Create Admin Account';}
   }
  });
  const refreshAdminUsers=async()=>{
   const list=$('admin-user-list');
   if(!list)return;
   try{
    const [result,identity]=await Promise.all([api('/api/admin/users'),api('/api/admin/me')]);
    const admins=Array.isArray(result.admins)?result.admins:[];
    const canManageAdmins=identity.isSupremeAdmin===true;
    $('admin-create-admin-section')?.classList.toggle('hidden',!canManageAdmins);
    list.innerHTML=admins.length?admins.map(user=>{
     const isOwner=String(user.email||'').trim().toLowerCase()==='candlemaster.admin@gmail.com';
     const pending=!user.email_confirmed_at;
     const action=canManageAdmins&&!isOwner?(pending?'<button type="button" class="admin-remove-btn secondary" data-cancel-admin-invite="'+safe(user.id)+'">Cancel invite</button>':'<button type="button" class="admin-remove-btn" data-remove-admin="'+safe(user.id)+'">Remove admin</button>'):'';
     return '<div class="admin-user-row"><div><strong>'+safe(user.email||'Unknown email')+(isOwner?' · SUPREME ADMIN':'')+'</strong><small>Added '+(user.created_at?new Date(user.created_at).toLocaleDateString():'—')+'</small></div><span class="admin-status '+(pending?'pending':'succeeded')+'">'+(pending?'PENDING INVITE':'ACTIVE')+'</span>'+action+'</div>';
    }).join(''):'No administrator accounts were returned.';
    list.querySelectorAll('[data-cancel-admin-invite]').forEach(button=>button.addEventListener('click',async()=>{
     const id=button.dataset.cancelAdminInvite;
     if(!confirm('Cancel this pending invitation? The invited account will be deleted and the invitation link will no longer work.'))return;
     button.disabled=true;
     try{const response=await api('/api/admin/invitations/'+encodeURIComponent(id)+'/cancel',{method:'POST',body:'{}'});inviteStatus.textContent='Pending invitation cancelled for '+response.email+'.';await refreshAdminUsers();}
     catch(error){button.disabled=false;inviteStatus.textContent=error.message||'Could not cancel invitation.';}
    }));
    list.querySelectorAll('[data-remove-admin]').forEach(button=>button.addEventListener('click',async()=>{
     const id=button.dataset.removeAdmin;
     if(!confirm('Permanently delete this administrator’s entire account? They will lose access, and their account data will be deleted. This cannot be undone.'))return;
     button.disabled=true;
     try{const response=await api('/api/admin/admins/'+encodeURIComponent(id)+'/remove',{method:'POST',body:'{}'});inviteStatus.textContent='Administrator account permanently deleted for '+response.email+'.';await refreshAdminUsers();}
     catch(error){button.disabled=false;inviteStatus.textContent=error.message||'Could not remove administrator access.';}
    }));
   }catch(error){list.textContent='Could not load administrator accounts: '+error.message;}
  };
  inviteForm?.addEventListener('submit',async event=>{
   event.preventDefault();
   const emails=[...new Set(String(inviteInput?.value||'').split(/[\s,;]+/).map(value=>value.trim().toLowerCase()).filter(Boolean))];
   if(!emails.length||!inviteForm.reportValidity())return;
   if(emails.length>25){if(inviteStatus)inviteStatus.textContent='You can invite up to 25 people at a time.';return;}
   const invalid=emails.filter(email=>email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
   if(invalid.length){if(inviteStatus)inviteStatus.textContent='Check these email addresses: '+invalid.join(', ');return;}
   if(inviteButton){inviteButton.disabled=true;inviteButton.textContent='Sending '+emails.length+'…';}
   if(inviteStatus)inviteStatus.textContent='';
   try{
    const result=await api('/api/admin/invitations',{method:'POST',body:JSON.stringify({emails})});
    const sent=Array.isArray(result.results)?result.results.filter(item=>item.invited).length:0;
    const failed=Array.isArray(result.results)?result.results.filter(item=>!item.invited):[];
    if(inviteStatus)inviteStatus.textContent=sent+' invitation(s) sent.'+(failed.length?' '+failed.map(item=>item.email+': '+item.error).join(' | '):' All invitations processed successfully.');
    if(inviteInput)inviteInput.value=failed.map(item=>item.email).join('\n');
    await refreshAdminUsers();
   }catch(error){
    if(inviteStatus)inviteStatus.textContent=error.message||'Could not send administrator invitation.';
   }finally{
    if(inviteButton){inviteButton.disabled=false;inviteButton.textContent='Send invitations';}
   }
  });
  await refreshAdminUsers();
  let selectedRange='7d';
  const applyFilters=()=>{
   const now=Date.now(),rangeMs=selectedRange==='today'?null:selectedRange==='7d'?7*86400000:selectedRange==='30d'?30*86400000:null;
   const start=selectedRange==='today'?new Date().setHours(0,0,0,0):rangeMs?now-rangeMs:0;
   const search=String($('admin-deposit-search')?.value||'').trim().toLowerCase();
   const visible=customerDeposits.filter(x=>dateOf(x).getTime()>=start&&(!search||String(x.customer_name||'').toLowerCase().includes(search)));
   const visibleFailed=failedDeposits.filter(x=>dateOf(x).getTime()>=start);
   const failedTotal=selectedRange==='all'?failedKesAllTime:failedAmountTotal(visibleFailed);
   const totals=new Map();
   visible.forEach(x=>{const key=customerIdentity(x);totals.set(key,(totals.get(key)||0)+safeNumber(x.amount_kes));});
   const visibleIds=new Set(visible.map(x=>String(x.id)));
   root.querySelectorAll('[data-deposit-id]').forEach(row=>{
    row.hidden=!visibleIds.has(row.dataset.depositId);
    const total=row.querySelector('[data-customer-total]');
    if(total)total.textContent=fmt(totals.get(row.dataset.customerKey)||0);
   });
   const visibleCustomers=new Set(visible.map(customerIdentity)).size;
   $('admin-visible-count').textContent=visible.length+' deposits · '+visibleCustomers+' customers';
   $('admin-kpi-success').textContent=fmt(moneyTotal(visible,'succeeded'));$('admin-kpi-pending').textContent=fmt(moneyTotal(visible,'pending'));
   $('admin-kpi-success-count').textContent=visible.filter(x=>x.status==='succeeded').length+' verified transactions';
   $('admin-kpi-pending-count').textContent=visible.filter(x=>x.status==='pending').length+' awaiting confirmation';
   $('admin-kpi-failed').textContent=fmt(failedTotal);
   $('admin-kpi-failed-count').textContent=(selectedRange==='all'?failedCountAllTime:visibleFailed.length).toLocaleString('en-KE')+' unsuccessful attempts · '+fmt(failedTotal)+' · '+(selectedRange==='today'?'today':selectedRange==='7d'?'7 days':selectedRange==='30d'?'30 days':'all time');

   root.querySelectorAll('[data-range]').forEach(b=>b.classList.toggle('active',b.dataset.range===selectedRange));
  };
  root.querySelectorAll('[data-range]').forEach(b=>b.onclick=()=>{selectedRange=b.dataset.range;applyFilters()});
  $('admin-deposit-search').oninput=applyFilters;
  applyFilters();
  $('admin-access-open')?.addEventListener('click',()=>openPage('admin-access'));$('admin-open-live-credit')?.addEventListener('click',()=>openPage('admin-live-credit'));$('admin-access-back')?.addEventListener('click',()=>openPage('admin'));$('admin-open-users')?.addEventListener('click',()=>openPage('admin-users'));$('admin-open-analyst')?.remove();if(!root.dataset.accountMenuBound){root.dataset.accountMenuBound='true';root.addEventListener('click',event=>{const target=event.target instanceof Element?event.target:null;if(!target)return;const accountButton=target.closest('#admin-account-menu');if(accountButton){event.preventDefault();event.stopPropagation();const dropdown=$('admin-account-dropdown');if(dropdown){const open=dropdown.hidden;dropdown.hidden=!open;accountButton.setAttribute('aria-expanded',String(open));}return;}});document.addEventListener('click',event=>{const target=event.target instanceof Element?event.target:null;if(target?.closest('.admin-account-menu-wrap'))return;const dropdown=$('admin-account-dropdown'),button=$('admin-account-menu');if(dropdown)dropdown.hidden=true;if(button)button.setAttribute('aria-expanded','false');});}initAdminOrb();const logoutButton=$('admin-logout');if(logoutButton)logoutButton.onclick=async()=>{await supabase.auth.signOut()};
 }catch(e){root.innerHTML='<div class="status-note">Administrator dashboard could not load: '+safe(e.message)+'</div>';}
}
async function openPage(id){
 if(!pages[id])return;
 if(!session&&!['deposit','bonus','how-to-trade'].includes(id)){showAccountRequired();return;}
 if(currentPageId!==id&&!confirmAccountPageLeave())return;
 currentPageId=id;
 document.body.classList.toggle('profile-page-active',id==='profile');
 document.body.classList.toggle('affiliate-page-active',id==='referrals');
 document.body.classList.toggle('history-page-active',id==='history');
 document.body.classList.toggle('bonus-page-active',id==='bonus');
 document.body.classList.toggle('support-page-active',id==='support');
 document.body.classList.toggle('account-settings-page-active',['change-name','change-password','change-phone'].includes(id));
 document.body.classList.toggle('account-change-name-active',id==='change-name');
 document.body.classList.toggle('account-change-password-active',id==='change-password');
 document.body.classList.toggle('account-change-phone-active',id==='change-phone');
 $('ai-scanner-float')?.classList.toggle('hidden',id!=='home');
 if(document.body.classList.contains('admin-mode')&&!['admin','admin-access','admin-users','admin-live-credit','admin-analyst'].includes(id))return;
 $('wf-ai-orb')?.classList.toggle('hidden',id!=='admin');
 if(id!=='admin'&&$('wf-ai-briefing')&&!$('wf-ai-briefing').hidden){$('wf-ai-briefing').hidden=true;document.body.classList.remove('wf-ai-briefing-open');if('speechSynthesis'in window)window.speechSynthesis.cancel();}
 showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');
 $('back-home').classList.toggle('hidden',document.body.classList.contains('admin-mode'));
 $('subpage-title').textContent=document.body.classList.contains('admin-mode')?(id==='admin-access'?'Administrator access':id==='admin-users'?'User Management':id==='admin-live-credit'?'Credit LIVE balance':id==='admin-analyst'?'AI Analyst':'Administration'):pages[id][0];$('subpage-description').textContent=document.body.classList.contains('admin-mode')?(id==='admin-access'?'Manage administrator accounts and secure deposit sharing.':id==='admin-users'?'Registered customers and incomplete registration attempts.':id==='admin-live-credit'?'Issue and review virtual LIVE trading balance credits.':id==='admin-analyst'?'Private WORLD FOREX 254 business intelligence and reports.':'Merchant payments, customer deposits and account security.'):pages[id][1];$('subpage-content').innerHTML=pageContent(id);if(id==='history')initHistoryPage();if(id==='profile'){$('profile-menu-open')?.addEventListener('click',()=>showDrawer(true));$('profile-back-trading')?.addEventListener('click',()=>{if(confirmAccountPageLeave())$('back-home').click();});$('profile-account-settings')?.addEventListener('click',()=>{accountSettingsExpanded=true;$('account-settings-toggle')?.classList.add('expanded');$('account-settings-toggle')?.setAttribute('aria-expanded','true');$('account-settings-submenu')?.classList.add('expanded');$('account-settings-submenu')?.setAttribute('aria-hidden','false');if($('account-settings-submenu'))$('account-settings-submenu').inert=false;showDrawer(true);});}
 if(id==='change-name')initChangeNamePage();if(id==='change-password')initChangePasswordPage();if(id==='change-phone')initChangePhonePage();if(id==='deposit'){if(session)initDepositPage();else{const card=$('deposit-flow-card');if(card)card.innerHTML='<div class="visitor-preview"><h3>Account required</h3><p>Sign in or create an account to make a deposit.</p><button type="button" class="visitor-account-cta">Continue to account</button></div>';card?.querySelector('button')?.addEventListener('click',()=>showAccountRequired());}}if(id==='bonus'&&session)initBonusPage();if(id==='bonus'&&!session){const input=$('bonus-promo-code'),button=$('bonus-promo-apply');if(input)input.disabled=true;if(button){button.disabled=false;button.textContent='Sign in to redeem';button.onclick=()=>showAccountRequired();}}if(id==='support')initSupportPage();if(id==='withdraw')initWithdrawalPage();if(id==='referrals')initReferralPage();if(id==='admin'||id==='admin-access'||id==='admin-users'||id==='admin-live-credit'||id==='admin-analyst'){const ok=await checkAdminAccess();if(!ok){$('subpage-content').innerHTML='<div class="status-note">Administrator access required.</div>';return;}if(id==='admin-users')initAdminUsersPage();else if(id==='admin-live-credit')initAdminLiveCreditPage();else if(id==='admin-analyst')initAdminAnalystPage();else await loadAdminDashboard();}
 $('withdraw-support-float')?.classList.toggle('hidden',!['home','withdraw','profile','referrals','history','bonus','support','change-name','change-password','change-phone'].includes(id));
 document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===id));
 $('mobile-more')?.classList.toggle('active',id==='support'||['change-name','change-password','change-phone'].includes(id));
 $('account-settings-toggle')?.classList.toggle('selected',['change-name','change-password','change-phone'].includes(id));
 document.querySelectorAll('.drawer-submenu-item').forEach(button=>button.classList.toggle('selected',button.dataset.page===id));
 document.querySelectorAll('[data-home]').forEach(b=>b.classList.remove('active'));
 
}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
$('back-home').onclick=()=>{if(currentPageId!=='home'&&!confirmAccountPageLeave())return;currentPageId='home';document.body.classList.remove('profile-page-active','history-page-active','bonus-page-active','support-page-active','account-settings-page-active','account-change-name-active','account-change-password-active','account-change-phone-active');$('ai-scanner-float')?.classList.remove('hidden');if(document.body.classList.contains('admin-mode'))return;$('subpage').classList.remove('active');$('home-page').classList.add('active');document.querySelectorAll('[data-page]').forEach(b=>b.classList.remove('active'));document.querySelectorAll('[data-home]').forEach(b=>b.classList.add('active'));};document.querySelectorAll('[data-home]').forEach(b=>b.addEventListener('click',e=>{e.preventDefault();$('back-home').click()}));
function applyTheme(light){
 document.documentElement.classList.toggle('light',light);
 document.body.classList.toggle('light',light);
 const toggle=$('theme-toggle');
 if(toggle){toggle.classList.toggle('on',!light);toggle.setAttribute('aria-pressed',String(!light));toggle.setAttribute('aria-label',light?'Switch to dark theme':'Switch to light theme');}
 const adminToggle=$('admin-theme-toggle');
 if(adminToggle){
  adminToggle.setAttribute('aria-label',light?'Switch to dark mode':'Switch to light mode');
  adminToggle.setAttribute('aria-pressed',String(light));
  adminToggle.innerHTML=light
   ?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z"/></svg>'
   :'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>';
 }
 const authToggle=$('auth-theme-toggle');
 if(authToggle){
  authToggle.setAttribute('aria-label',light?'Switch to dark theme':'Switch to light theme');
  authToggle.setAttribute('aria-pressed',String(light));
  authToggle.innerHTML=light
   ?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z"/></svg>'
   :'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>';
 }
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',light?'#F7F9FC':'#0B111D');
 try{localStorage.setItem('candlemaster-theme',light?'light':'dark')}catch{}
 if(typeof loadCandlestickChart==='function'&&$('tv-chart-container'))loadCandlestickChart();
}
let savedTheme=null;try{savedTheme=localStorage.getItem('candlemaster-theme')}catch{}
const initialLightTheme=savedTheme==='light'||(savedTheme===null&&window.matchMedia?.('(prefers-color-scheme: light)').matches);
applyTheme(initialLightTheme);
if($('theme-toggle'))$('theme-toggle').onclick=()=>applyTheme(!document.body.classList.contains('light'));
if($('auth-theme-toggle'))$('auth-theme-toggle').onclick=()=>applyTheme(!document.body.classList.contains('light'));
document.addEventListener('click',event=>{if(event.target.closest('#admin-theme-toggle'))applyTheme(!document.body.classList.contains('light'));});
try{
 const rememberedEmail=localStorage.getItem('worldforex254-remembered-email');
 if(rememberedEmail){$('email').value=rememberedEmail;$('remember-me').checked=true;}
}catch{}
$('remember-me')?.addEventListener('change',()=>{
 if(!$('remember-me').checked){try{localStorage.removeItem('worldforex254-remembered-email')}catch{}}
});
$('auth-form')?.addEventListener('submit',()=>{
 if(authMode!=='login')return;
 try{
  if($('remember-me').checked)localStorage.setItem('worldforex254-remembered-email',$('email').value.trim());
  else localStorage.removeItem('worldforex254-remembered-email');
 }catch{}
});
function maskDrawerName(value){const raw=String(value||'').trim();if(!raw)return'WORLD FOREX 254';const clean=raw.split('@')[0].replace(/[^a-z0-9]/gi,'');if(clean.length<3)return clean?clean[0]+'**':raw;return clean.slice(0,2)+'****'+clean.slice(-2)}
function updateDrawerAccount(){
 const user=session?.user,meta=user?.user_metadata||{},name=meta.display_name||user?.email?.split('@')[0]||'WORLD FOREX 254';
 $('drawer-name').textContent=maskDrawerName(name);
 $('drawer-email').textContent=user?.email||'Sign in to access your account';
 $('drawer-balance').textContent=session?($('wallet')?.textContent||'KSh —'):'Sign in to view balance';
 const avatar=$('drawer-avatar'),photo=meta.avatar_url||meta.picture||'';
 if(photo){avatar.innerHTML='<img src="'+safe(photo)+'" alt="">'}else{avatar.textContent=(String(name).trim()[0]||'C').toUpperCase()}
}
function updateDrawerClock(){const d=new Date();$('drawer-clock').textContent=d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0')+' '+[d.getUTCHours(),d.getUTCMinutes(),d.getUTCSeconds()].map(x=>String(x).padStart(2,'0')).join(':')+' GMT'}
updateDrawerClock();window.setInterval(updateDrawerClock,1000);
setAccountMode('demo');setSide('buy');refreshCurrencyLabels();renderWallet();loadExchangeRate();loadMarket();supabase.auth.onAuthStateChange((event,nextSession)=>{
 session=nextSession;
 if(event==='PASSWORD_RECOVERY'){
  recoveryFlow=true;
  window.setTimeout(()=>{
   $('auth').classList.remove('hidden');
   setAuthMode('recovery');
   $('auth-message').textContent='Choose a new password for your account.';
  },0);
 }
 if(['INITIAL_SESSION','SIGNED_IN','SIGNED_OUT'].includes(event)){
  if(event==='SIGNED_IN'&&['change-name','change-password','change-phone'].includes(currentPageId)){updateDrawerAccount();return;}
  // Leave Supabase's auth callback/lock before running app work that may
  // request or refresh the session.
  window.setTimeout(()=>showSession(nextSession).catch(error=>{
   console.error('[auth UI]',error);
   $('auth-message').textContent=error.message||'Could not load your account.';
   const button=$('auth-form')?.querySelector('button[type="submit"]');
   if(button){button.disabled=false;button.textContent='Sign in'}
  }),0);
 }
});
if(invitationTokenHash&&invitationTokenType==='invite'){
  inviteFlow=true;
  window.setTimeout(async()=>{
    try{
      const {data,error}=await supabase.auth.verifyOtp({token_hash:invitationTokenHash,type:'invite'});
      if(error)throw error;
      session=data.session||session;
      history.replaceState(null,'',window.location.pathname);
      if(session)await showSession(session);
    }catch(error){
      console.error('[admin invite verification]',error);
      $('auth').classList.remove('hidden');
      setAuthMode('invite');
      $('auth-message').textContent='This invitation link could not be verified or has expired. Ask your administrator for a new invitation.';
    }
  },0);
}
window.setInterval(()=>{syncTradeButton();if(session&&$('home-page').classList.contains('active'))refreshPositions()},5000);


// Keep the loader tied to the browser's real document-load lifecycle.
(()=> {
  const loadingScreen=document.getElementById('brand-loading-screen');
  if(!loadingScreen)return;
  const status=document.getElementById('brand-loading-status');
  const stages=[
    'INITIALIZING TRADING ENVIRONMENT...',
    'PREPARING CHART WORKSPACE...',
    'LOADING INTERFACE COMPONENTS...',
    'FINALIZING YOUR WORKSPACE...'
  ];
  let stageIndex=0;
  if(status){
    status.textContent=stages[0];
    const statusTimer=window.setInterval(()=>{
      if(loadingScreen.classList.contains('is-hidden')){window.clearInterval(statusTimer);return;}
      stageIndex=(stageIndex+1)%stages.length;
      status.textContent=stages[stageIndex];
    },1050);
  }
  let dismissed=false;
  const dismissLoader=()=>{
    if(dismissed)return;
    dismissed=true;
    loadingScreen.classList.add('is-hidden');
  };
  window.addEventListener('load',dismissLoader,{once:true});
  window.setTimeout(dismissLoader,1800);
})();


// Rotate clearly identified illustrative sample-activity notifications on the home page.
(function initSampleActivityPopups(){
  const samples=[
    {name:'Wanjiru Kamau',amount:45.00},
    {name:'Achieng Otieno',amount:28.50},
    {name:'Wekesa Nekesa',amount:62.00},
    {name:'Kipchoge Chebet',amount:37.25},
    {name:'Mutiso Mwikali',amount:54.80},
    {name:'Nyambura Maina',amount:31.40},
    {name:'Atieno Omondi',amount:72.00},
    {name:'Barasa Nafula',amount:26.75},
    {name:'Kiprop Jepchirchir',amount:48.60},
    {name:'Muthoni Mwangi',amount:39.90},
    {name:'Adhiambo Onyango',amount:58.20},
    {name:'Wafula Nasimiyu',amount:33.50},
    {name:'Kiprono Chepkoech',amount:67.30},
    {name:'Mumo Nzioka',amount:42.00},
    {name:'Wambui Karanja',amount:29.80},
    {name:'Awino Okello',amount:51.25},
    {name:'Simiyu Khaemba',amount:36.40},
    {name:'Kibet Cherono',amount:63.75},
    {name:'Musyoka Kamene',amount:47.10},
    {name:'Njeri Kimani',amount:32.60}
  ];
  let lastIndex=-1;
  let showTimer=null;
  let hideTimer=null;
  let started=false;

  function canShow(){
    const auth=document.getElementById('auth');
    const home=document.getElementById('home-page');
    return document.visibilityState==='visible'
      && home?.classList.contains('active')
      && (!auth||auth.classList.contains('hidden'));
  }

  function ensurePopup(){
    let el=document.getElementById('demo-winner-popup');
    if(el)return el;
    el=document.createElement('aside');
    el.id='demo-winner-popup';
    el.className='demo-winner-popup';
    el.setAttribute('role','status');
    el.setAttribute('aria-live','polite');
    el.setAttribute('aria-atomic','true');
    el.innerHTML='<span class="demo-winner-coin" aria-hidden="true">$</span><div class="demo-winner-copy"><div class="demo-winner-line"><strong class="demo-winner-name"></strong><span class="demo-winner-won">won</span></div><b class="demo-winner-amount"></b><span class="demo-winner-source">verified by worldforex254 . <span class="demo-winner-abbr">s.m.a</span></span></div><span class="demo-winner-demo-label" aria-label="S.M. — simulated activity">S.M</span>';
    document.body.appendChild(el);
    return el;
  }

  function nextSample(){
    let index=Math.floor(Math.random()*samples.length);
    if(samples.length>1&&index===lastIndex)index=(index+1+Math.floor(Math.random()*(samples.length-1)))%samples.length;
    lastIndex=index;
    return samples[index];
  }

  function hidePopup(){
    const popup=document.getElementById('demo-winner-popup');
    if(popup){
      popup.classList.remove('is-visible');
      popup.classList.add('is-hiding');
      window.setTimeout(()=>popup.classList.remove('is-hiding'),380);
    }
    hideTimer=null;
  }

  function schedule(delay){
    window.clearTimeout(showTimer);
    showTimer=window.setTimeout(showNext,delay);
  }

  function showNext(){
    showTimer=null;
    if(!canShow()){schedule(3500);return;}
    const sample=nextSample();
    const popup=ensurePopup();
    popup.querySelector('.demo-winner-name').textContent=sample.name;
    popup.querySelector('.demo-winner-amount').textContent='+$'+sample.amount.toFixed(2);
    popup.classList.remove('is-visible','is-hiding');
    void popup.offsetWidth;
    popup.classList.add('is-visible');
    window.clearTimeout(hideTimer);
    hideTimer=window.setTimeout(hidePopup,2400);
    // New sample begins every 3.5 seconds.
    schedule(3500);
  }

  function start(){
    if(!canShow()){started=false;return;}
    if(started)return;
    started=true;
    schedule(3500);
  }

  function pause(){
    started=false;
    window.clearTimeout(showTimer);
    window.clearTimeout(hideTimer);
    showTimer=null;
    hideTimer=null;
    const popup=document.getElementById('demo-winner-popup');
    popup?.classList.remove('is-visible','is-hiding');
  }

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();

  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='hidden')pause();
    else start();
  });
  window.addEventListener('pageshow',start);
  window.addEventListener('focus',start);

  const home=document.getElementById('home-page');
  if(home&&typeof MutationObserver!=='undefined'){
    new MutationObserver(()=>{
      if(canShow())start();
      else pause();
    }).observe(home,{attributes:true,attributeFilter:['class']});
  }
  const auth=document.getElementById('auth');
  if(auth&&typeof MutationObserver!=='undefined'){
    new MutationObserver(()=>{if(canShow())start();}).observe(auth,{attributes:true,attributeFilter:['class']});
  }
})();


// WORLD FOREX 254 — Progressive Web App installation and service worker.
(()=>{
  const isStandalone=()=>window.matchMedia('(display-mode: standalone)').matches
    ||window.matchMedia('(display-mode: fullscreen)').matches
    ||window.navigator.standalone===true;
  const SNOOZE_KEY='wf-install-snooze-until';
  const SNOOZE_MS=30*24*60*60*1000;
  const AUTO_HIDE_MS=9000;
  let installPromptEvent=null;
  let promptElement=null;
  let dismissedThisPage=false;
  let promptTimer=null;
  const isSnoozed=()=>{
    try{return Number(localStorage.getItem(SNOOZE_KEY)||0)>Date.now();}
    catch{return false;}
  };
  const rememberDismissal=()=>{
    dismissedThisPage=true;
    try{localStorage.setItem(SNOOZE_KEY,String(Date.now()+SNOOZE_MS));}catch{}
  };
  if('serviceWorker' in navigator){
    window.addEventListener('load',()=>{
      navigator.serviceWorker.register('/service-worker.js',{scope:'/'})
        .catch(error=>console.warn('WORLD FOREX 254 offline support could not start:',error));
    },{once:true});
  }
  if(isStandalone())return;

  function closePrompt(snooze=true){
    if(snooze)rememberDismissal();
    if(promptElement)promptElement.classList.remove('is-visible');
  }
  function createPrompt(){
    if(promptElement)return promptElement;
    promptElement=document.createElement('aside');
    promptElement.className='wf-install-prompt';
    promptElement.setAttribute('role','region');
    promptElement.setAttribute('aria-label','Install WORLD FOREX 254');
    promptElement.innerHTML='<img class="wf-install-icon" src="/branding/logo/logo.jpg" alt="WORLD FOREX 254 logo"><div class="wf-install-content"><strong class="wf-install-title">Install WORLD FOREX 254</strong><p class="wf-install-copy">Install the app for faster access and a smoother trading workspace.</p><div class="wf-install-actions"><button type="button" class="wf-install-dismiss">Not now</button><button type="button" class="wf-install-action">Install app</button></div></div><button type="button" class="wf-install-close" aria-label="Close install invitation">×</button>';
    document.body.appendChild(promptElement);
    promptElement.querySelector('.wf-install-dismiss').addEventListener('click',()=>closePrompt(true));
    promptElement.querySelector('.wf-install-close').addEventListener('click',()=>closePrompt(true));
    promptElement.querySelector('.wf-install-action').addEventListener('click',async()=>{
      if(!installPromptEvent)return;
      const nativePrompt=installPromptEvent;
      installPromptEvent=null;
      try{
        await nativePrompt.prompt();
        const choice=await nativePrompt.userChoice;
        if(choice?.outcome==='accepted')closePrompt(false);
        else closePrompt(true);
      }catch(error){
        console.warn('Native app installation prompt failed:',error);
        closePrompt(false);
      }
    });
    return promptElement;
  }
  function displayPrompt(){
    promptTimer=null;
    if(!installPromptEvent||isStandalone()||document.visibilityState!=='visible'||isSnoozed()||dismissedThisPage)return;
    if(typeof tradeInProgress!=='undefined'&&tradeInProgress){
      schedulePrompt(2500);
      return;
    }
    createPrompt();
    promptElement.classList.add('is-visible');
    promptElement.querySelector('.wf-install-action').disabled=false;
    promptTimer=window.setTimeout(()=>closePrompt(false),AUTO_HIDE_MS);
  }
  function schedulePrompt(delay=1200){
    if(promptTimer)window.clearTimeout(promptTimer);
    if(!installPromptEvent||isStandalone()||isSnoozed()||dismissedThisPage)return;
    promptTimer=window.setTimeout(displayPrompt,delay);
  }
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    installPromptEvent=event;
    schedulePrompt(1200);
  });
  window.addEventListener('appinstalled',()=>{
    installPromptEvent=null;
    dismissedThisPage=true;
    closePrompt(false);
  });
  window.addEventListener('pageshow',event=>{
    if(event.persisted&&installPromptEvent&&!isStandalone()&&!isSnoozed()&&!dismissedThisPage)schedulePrompt(500);
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='hidden'&&promptTimer){window.clearTimeout(promptTimer);promptTimer=null;}
    else if(document.visibilityState==='visible'&&installPromptEvent)schedulePrompt(500);
  });
})();