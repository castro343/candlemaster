import {API_BASE} from './config.js?v=deposit-share-20261216';
const $=id=>document.getElementById(id);
const token=new URLSearchParams(location.search).get('token')||'';
const state=$('share-state'),report=$('share-report');
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const kes=value=>'KSh '+Number(value||0).toLocaleString('en-KE',{minimumFractionDigits:2,maximumFractionDigits:2});
const dateTime=value=>value?new Date(value).toLocaleString('en-KE',{dateStyle:'medium',timeStyle:'short'}):'—';
async function loadReport(){
 if(!token){state.textContent='This shared dashboard link is incomplete.';state.classList.add('error');return;}
 try{
  const response=await fetch(API_BASE+'/api/public/deposit-share/'+encodeURIComponent(token),{cache:'no-store'});
  let data={};try{data=await response.json()}catch{}
  if(!response.ok)throw Error(data.error||'This shared dashboard link is unavailable.');
  const deposits=Array.isArray(data.deposits)?data.deposits:[];
  $('share-count').textContent=Number(data.deposit_count||deposits.length).toLocaleString('en-KE');
  $('share-total').textContent=kes(data.total_kes);
  $('share-updated').textContent='Updated '+dateTime(data.generated_at);
  $('share-deposit-rows').innerHTML=deposits.map((item,index)=>'<tr><td>'+(index+1)+'</td><td>'+escapeHtml(item.customer_name||'Customer')+'</td><td class="amount">'+kes(item.amount_kes)+'</td><td class="date">'+escapeHtml(dateTime(item.deposited_at))+'</td><td><span class="success-tag">Successful</span></td></tr>').join('');
  $('share-empty').classList.toggle('hidden',deposits.length>0);
  report.classList.remove('hidden');state.classList.add('hidden');
 }catch(error){state.textContent=error.message||'Could not load this shared deposit report.';state.classList.add('error');}
}
loadReport();