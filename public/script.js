import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { SUPABASE_URL, SUPABASE_KEY, API_BASE } from './config.js';
const supabase=createClient(SUPABASE_URL,SUPABASE_KEY),$=id=>document.getElementById(id);
let session=null,side='buy',currency='KES',walletKes=1000,light=false;
const rates={KES:1,USD:1/129,EUR:1/139},symbols={KES:'KES',USD:'$',EUR:'€'};
const money=n=>{const v=Number(n||0)*rates[currency];return currency==='KES'?'KES '+v.toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2}):symbols[currency]+v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})};
const TV_MARKETS=['OANDA:EURUSD','OANDA:GBPUSD','OANDA:USDJPY','OANDA:AUDUSD','OANDA:USDCAD','OANDA:USDCHF','OANDA:NZDUSD'];
let tvInterval='1',tvMarket='OANDA:EURUSD';
let tvObserver=null,tvLoadTimer=null;
function showChartFallback(container,message){
 const panel=document.createElement('div');panel.className='tv-chart-fallback';
 const note=document.createElement('p');note.textContent=message;
 const link=document.createElement('a');link.href='https://www.tradingview.com/chart/?symbol='+encodeURIComponent(tvMarket);link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open '+tvMarket.replace(':',' ')+' on TradingView';
 panel.append(note,link);container.append(panel);
}
function loadTradingView(){
 const container=$('tv-chart-container');if(!container)return;
 if(tvObserver){tvObserver.disconnect();tvObserver=null}
 if(tvLoadTimer){clearTimeout(tvLoadTimer);tvLoadTimer=null}
 $('market-symbol').textContent=tvMarket;$('updated').textContent='Loading TradingView candlesticks…';
 container.replaceChildren();
 const shell=document.createElement('div');shell.className='tradingview-widget-container';
 shell.style.cssText='width:100%;height:100%;';
 const widget=document.createElement('div');widget.className='tradingview-widget-container__widget';
 widget.style.cssText='width:100%;height:calc(100% - 24px);';
 const credit=document.createElement('div');credit.style.cssText='height:24px;display:flex;align-items:center;justify-content:flex-end;padding-right:8px;font:10px Arial,sans-serif;color:#9aa8b2';
 const creditLink=document.createElement('a');creditLink.href='https://www.tradingview.com/';creditLink.target='_blank';creditLink.rel='noopener noreferrer';creditLink.textContent='Charts by TradingView';creditLink.style.color='inherit';credit.append(creditLink);
 const script=document.createElement('script');script.type='text/javascript';script.async=true;
 script.src='https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
 script.textContent=JSON.stringify({
  autosize:true,symbol:tvMarket,interval:tvInterval,timezone:'Africa/Nairobi',
  theme:light?'light':'dark',style:'1',locale:'en',allow_symbol_change:false,
  calendar:false,details:false,hotlist:false,hide_side_toolbar:false,
  hide_top_toolbar:false,hide_legend:false,hide_volume:false,
  withdateranges:true,save_image:false,support_host:'https://www.tradingview.com'
 });
 shell.append(widget,credit,script);container.append(shell);
 tvObserver=new MutationObserver(()=>{
  const frame=widget.querySelector('iframe');
  if(frame){$('updated').textContent='TradingView chart connected · '+tvMarket;tvObserver.disconnect();tvObserver=null}
 });
 tvObserver.observe(widget,{childList:true,subtree:true});
 script.onerror=()=>{
  if(tvObserver){tvObserver.disconnect();tvObserver=null}
  $('updated').textContent='TradingView could not load in this browser.';
  showChartFallback(container,'The embedded chart could not connect. Open it directly instead.');
 };
 tvLoadTimer=setTimeout(()=>{
  if(!widget.querySelector('iframe')){
   if(tvObserver){tvObserver.disconnect();tvObserver=null}
   $('updated').textContent='Chart embed timed out.';
   showChartFallback(container,'TradingView did not respond in time. Check your connection or open the chart directly.');
  }
 },15000);
}
async function api(path,options={}){if(!session)throw new Error('Please sign in first.');const r=await fetch(API_BASE+path,{...options,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token,...options.headers}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||'Trading service is unavailable.');return d}
function authOpen(mode='login'){$('auth').classList.remove('hidden');$('auth-title').textContent=mode==='register'?'Create your account':'Welcome back';$('display-name').classList.toggle('hidden',mode!=='register');$('signin').textContent=mode==='register'?'Sign in instead':'Sign in';$('email').focus()}
function authClose(){$('auth').classList.add('hidden')}
async function showSession(s){session=s;$('open-login').classList.toggle('hidden',!!s);$('open-register').classList.toggle('hidden',!!s);$('logout').classList.toggle('hidden',!s);if(s){$('drawer-name').textContent=s.user.user_metadata?.display_name||s.user.email.split('@')[0];$('drawer-email').textContent=s.user.email;try{const d=await api('/api/me');walletKes=Number(d.virtualWallet.balance_kes);$('wallet').textContent=money(walletKes)}catch(e){$('trade-message').textContent=e.message}$('trade-submit').textContent='PLACE DEMO TRADE';authClose()}else{$('drawer-name').textContent='Guest account';$('drawer-email').textContent='Sign in to access your account';walletKes=1000;$('wallet').textContent=money(walletKes);$('trade-submit').textContent='LOGIN TO TRADE'}}
$('open-login').onclick=()=>authOpen('login');$('open-register').onclick=()=>authOpen('register');$('close-auth').onclick=authClose;$('auth').onclick=e=>{if(e.target===$('auth'))authClose()};
$('auth-form').onsubmit=async e=>{e.preventDefault();$('auth-message').textContent='Signing in…';const{data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error){$('auth-message').textContent=error.message;return}await showSession(data.session)};
$('signup').onclick=async()=>{const email=$('email').value.trim(),password=$('password').value;if(!email||password.length<6){$('auth-message').textContent='Enter a valid email and password of at least 6 characters.';return}$('auth-message').textContent='Creating account…';const{data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name:$('display-name').value.trim()}}});$('auth-message').textContent=error?error.message:data.session?'Account created. Welcome!':'Account created. Sign in to continue.';if(data.session)await showSession(data.session)};
$('toggle-password').onclick=()=>{const p=$('password'),show=p.type==='password';p.type=show?'text':'password';$('toggle-password').textContent=show?'Hide':'Show'};
function setSide(v){side=v;$('buy').classList.toggle('active',v==='buy');$('sell').classList.toggle('active',v==='sell');$('direction').textContent=v.toUpperCase()}
$('buy').onclick=()=>setSide('buy');$('sell').onclick=()=>setSide('sell');
function amountKesFromField(){return (Number($('amount').value)||0)/rates[currency]}
function setAmountKes(kes){kes=Math.max(100,Math.min(100000,Number(kes)||100));$('amount').value=currency==='KES'?String(Math.round(kes)):(kes*rates[currency]).toFixed(2);$('stake').textContent=money(kes)}
$('amount').oninput=()=>$('stake').textContent=money(amountKesFromField());
document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>setAmountKes(Number(b.dataset.amount)));
$('trade-submit').onclick=async()=>{if(!session){authOpen();return}const amount=amountKesFromField();if(!Number.isFinite(amount)||amount<100||amount>100000){$('trade-message').textContent='Choose an amount from KES 100 to KES 100,000.';return}$('trade-submit').disabled=true;$('trade-submit').textContent='PROCESSING…';try{const d=await api('/api/trades',{method:'POST',body:JSON.stringify({side,amount})});$('trade-message').textContent='Demo trade complete · '+(d.virtualResult==='profit'?'Virtual gain ':'Virtual loss ')+money(d.trade.virtual_pnl_kes);const me=await api('/api/me');walletKes=Number(me.virtualWallet.balance_kes);$('wallet').textContent=money(walletKes)}catch(e){$('trade-message').textContent=e.message}finally{$('trade-submit').disabled=false;$('trade-submit').textContent='PLACE DEMO TRADE'}};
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
return '<div class="page-copy"><h3>1. Choose your amount</h3><p>Set a demo stake between KES 100 and KES 100,000. Only virtual practice funds are used.</p><h3>2. Choose BUY or SELL</h3><p>BUY is a practice position based on an upward move. SELL is based on a downward move.</p><h3>3. Review the result</h3><p>Demo outcomes can be gains or losses. They are fictional and cannot be withdrawn.</p><h3>4. Protect your balance</h3><p>Never risk an amount you cannot afford to lose in real markets. This platform is for practice only and is not connected to a broker.</p></div>'}
function safe(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function openPage(id){showDrawer(false);$('home-page').classList.remove('active');$('subpage').classList.add('active');$('subpage-title').textContent=pages[id][0];$('subpage-description').textContent=pages[id][1];$('subpage-content').innerHTML=pageContent(id);document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.toggle('selected',b.dataset.page===id));if(id==='history'){if(!session){$('history-list').textContent='Sign in to view your history.';return}try{const d=await api('/api/trades');$('history-list').innerHTML=d.trades.length?d.trades.map(t=>'<div class="history-row"><span>'+safe(t.side.toUpperCase())+' · '+money(t.stake_kes)+'</span><b>'+money(t.virtual_pnl_kes)+'</b></div>').join(''):'No demo trades yet.'}catch(e){$('history-list').textContent=e.message}}}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));$('back-home').onclick=()=>{$('subpage').classList.remove('active');$('home-page').classList.add('active');document.querySelectorAll('.drawer-nav button').forEach(b=>b.classList.remove('selected'))};document.querySelector('[data-home]').onclick=e=>{e.preventDefault();$('back-home').click()};
$('currency').onchange=()=>{const oldKes=amountKesFromField();currency=$('currency').value;$('wallet').textContent=money(walletKes);$('amount-prefix').textContent=symbols[currency];$('amount').min=(100*rates[currency]).toFixed(2);$('amount').max=(100000*rates[currency]).toFixed(2);$('amount').step=currency==='KES'?'100':'0.01';$('min-label').textContent=money(100);$('max-label').textContent=money(100000);setAmountKes(oldKes)};
$('theme-toggle').onclick=()=>{light=!light;document.body.classList.toggle('light',light);$('theme-toggle').classList.toggle('on',!light);$('theme-toggle').setAttribute('aria-pressed',String(!light));loadTradingView()};
document.querySelectorAll('.frame-btn').forEach(b=>b.onclick=()=>{document.querySelectorAll('.frame-btn').forEach(x=>x.classList.toggle('active',x===b));tvInterval=b.dataset.frame;loadTradingView()});
$('market-select').onchange=()=>{tvMarket=$('market-select').value;loadTradingView()};
loadTradingView();await supabase.auth.getSession().then(({data})=>showSession(data.session));supabase.auth.onAuthStateChange((_e,s)=>{if(s!==session)showSession(s)});
