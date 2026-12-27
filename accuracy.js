// Lake Placid forecast-vs-measured accuracy. Scoring helpers run in Node tests; the page UI boots only in the browser.
(function(){
const TOKEN_KEY='lpw-acc-token';
const LOG_URL='https://api.github.com/repos/brokkssmidja/lp-accuracy-log/contents/data/log.json';
const TZ='America/New_York';
const WET_IN=0.01,WET_SNOW=0.1;
const INTERVALS={ '7':1,'30':1,season:1,all:1 };
const LEADS={ '24h':1,'48h':1 };
const METRICS={ wind:1,precip:1,temp:1 };

const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const ok=v=>v!=null&&v!==''&&isFinite(+v);
const num=v=>ok(v)?+v:null;
const r=(v,d=0)=>!ok(v)?'--':(+v).toFixed(d);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

function errScore(err,zeroAt){
 if(!ok(err)||!(zeroAt>0))return null;
 return clamp(100-Math.abs(+err)*(100/zeroAt),0,100);
}
function mean(xs){
 const a=xs.filter(ok);if(!a.length)return null;
 return a.reduce((s,v)=>s+ +v,0)/a.length;
}
function ymdInTz(d,tz){
 const p=new Intl.DateTimeFormat('en-CA',{timeZone:tz||TZ,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d||new Date());
 const g=t=>p.find(x=>x.type===t).value;
 return `${g('year')}-${g('month')}-${g('day')}`;
}
function addDays(ymd,n){
 const [y,m,d]=ymd.split('-').map(Number);
 const dt=new Date(Date.UTC(y,m-1,d+n));
 return dt.toISOString().slice(0,10);
}
function seasonStart(today){
 const [y,m]=today.split('-').map(Number);
 if(m>=11)return `${y}-11-01`;
 if(m<=4)return `${y-1}-11-01`;
 return `${y-1}-11-01`;
}
function seasonEnd(today){
 const start=seasonStart(today);
 const y=+start.slice(0,4);
 return `${y+1}-04-30`;
}
function inInterval(date,interval,today){
 if(!date)return false;
 if(interval==='all')return true;
 if(interval==='7')return date>=addDays(today,-6)&&date<=today;
 if(interval==='30')return date>=addDays(today,-29)&&date<=today;
 if(interval==='season')return date>=seasonStart(today)&&date<=seasonEnd(today)&&date<=today;
 return false;
}

function isWet(precip,snow){
 return (ok(precip)&&+precip>=WET_IN)||(ok(snow)&&+snow>=WET_SNOW);
}
function measuredSnow(m){
 if(!m)return null;
 if(ok(m.snow_gain_in))return +m.snow_gain_in;
 if(ok(m.snow_depth_max_in)&&ok(m.snow_depth_start_in))return Math.max(0,+m.snow_depth_max_in-+m.snow_depth_start_in);
 return null;
}

function scoreDay(fc,meas){
 if(!fc||!meas||meas.complete!==true)return null;
 const gustF=num(fc.wind_gust_max_mph),gustM=num(meas.wind_gust_max_mph);
 const avgF=num(fc.wind_avg_mph),avgM=num(meas.wind_avg_mph);
 const pF=num(fc.precip_in),pM=num(meas.precip_in);
 const sF=num(fc.snow_in),sM=measuredSnow(meas);
 const hiF=num(fc.temp_high_f),hiM=num(meas.temp_high_f);
 const loF=num(fc.temp_low_f),loM=num(meas.temp_low_f);
 if([gustF,gustM,avgF,avgM,pF,pM,sF,sM,hiF,hiM,loF,loM].some(v=>v==null))return null;

 const gustErr=gustF-gustM,avgErr=avgF-avgM;
 const wind=0.65*errScore(gustErr,20)+0.35*errScore(avgErr,12.5);

 const fcWet=isWet(pF,sF),msWet=isWet(pM,sM);
 const hit=fcWet===msWet?100:0;
 const precip=0.40*hit+0.30*errScore(pF-pM,0.50)+0.30*errScore(sF-sM,5);

 const hiErr=hiF-hiM,loErr=loF-loM;
 const temp=0.5*errScore(hiErr,10)+0.5*errScore(loErr,10);
 const overall=(wind+precip+temp)/3;
 return {
  wind,precip,temp,overall,hit:hit===100,
  gustErr,avgErr,precipErr:pF-pM,snowErr:sF-sM,hiErr,loErr,
  fcWet,msWet,
  gustF,gustM,avgF,avgM,pF,pM,sF,sM,hiF,hiM,loF,loM
 };
}

function dayLead(day,lead){
 return day&&day.forecasts&&day.forecasts[lead]?day.forecasts[lead]:null;
}
function isScored(day,lead){
 return !!(day&&day.measured&&day.measured.complete===true&&dayLead(day,lead)&&scoreDay(dayLead(day,lead),day.measured));
}

function listDays(log){
 const days=log&&log.days&&typeof log.days==='object'?log.days:{};
 return Object.keys(days).sort().map(k=>{
  const d=days[k]||{};
  return Object.assign({date:d.date||k},d,{date:d.date||k});
 });
}

function filterDays(log,interval,today){
 today=today||ymdInTz(new Date(),(log&&log.timezone)||TZ);
 interval=INTERVALS[interval]?interval:'30';
 return listDays(log).filter(d=>inInterval(d.date,interval,today));
}

function scoredDays(log,lead,interval,today){
 lead=LEADS[lead]?lead:'24h';
 return filterDays(log,interval,today).filter(d=>isScored(d,lead)).map(d=>{
  const s=scoreDay(dayLead(d,lead),d.measured);
  return Object.assign({date:d.date,day:d,lead},s);
 });
}

function biasWind(rows){
 const b=mean(rows.map(x=>x.gustErr));
 if(b==null)return '—';
 if(Math.abs(b)<1)return 'On target';
 const n=Math.round(Math.abs(b));
 return `Gusts avg ${n} mph ${b<0?'low':'high'}`;
}
function biasPrecip(rows){
 const snow=mean(rows.map(x=>x.snowErr)),liq=mean(rows.map(x=>x.precipErr));
 if(snow==null&&liq==null)return '—';
 const snowAbs=snow==null?0:Math.abs(snow),liqAbs=liq==null?0:Math.abs(liq);
 if(snowAbs<0.3&&liqAbs<0.03)return 'On target';
 if(snowAbs>=0.3&&snowAbs>=liqAbs*8){
  const n=Math.abs(snow)>=1?Math.abs(snow).toFixed(1):Math.abs(snow).toFixed(1);
  return `Snow avg ${n} in ${snow<0?'low':'high'}`;
 }
 const n=Math.abs(liq).toFixed(2);
 return `Precip avg ${n} in ${liq<0?'low':'high'}`;
}
function biasTemp(rows){
 const b=mean(rows.map(x=>x.hiErr));
 if(b==null)return '—';
 if(Math.abs(b)<0.5)return 'On target';
 const n=Math.round(Math.abs(b));
 return `Highs avg ${n}°F ${b>0?'warm':'cool'}`;
}

function summarize(log,lead,interval,today){
 const rows=scoredDays(log,lead,interval,today);
 const hitN=rows.filter(x=>x.hit).length;
 return {
  n:rows.length,
  rows,
  overall:mean(rows.map(x=>x.overall)),
  wind:mean(rows.map(x=>x.wind)),
  precip:mean(rows.map(x=>x.precip)),
  temp:mean(rows.map(x=>x.temp)),
  hitRate:rows.length?hitN/rows.length:null,
  windBias:biasWind(rows),
  precipBias:biasPrecip(rows),
  tempBias:biasTemp(rows)
 };
}

function rollingAccuracy(log,lead,interval,today){
 lead=LEADS[lead]?lead:'24h';
 today=today||ymdInTz(new Date(),(log&&log.timezone)||TZ);
 const all=scoredDays(log,lead,'all',today).slice().sort((a,b)=>a.date<b.date?-1:1);
 const out=[];
 for(let i=0;i<all.length;i++){
  const window=all.slice(Math.max(0,i-6),i+1);
  const score=mean(window.map(x=>x.overall));
  if(inInterval(all[i].date,interval||'30',today))out.push({date:all[i].date,score,n:window.length});
 }
 return out;
}

function dayStatus(day,lead){
 if(!day)return 'missing';
 if(isScored(day,lead))return 'scored';
 if(day.measured&&day.measured.complete===true&&!dayLead(day,lead))return 'no-lead';
 if(day.measured&&day.measured.complete===false)return 'progress';
 if(!day.measured)return 'pending';
 return 'pending';
}

function rng(seed){
 let s=seed>>>0;
 return function(){s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};
}
function exampleLog(today){
 today=today||ymdInTz(new Date(),TZ);
 const rand=rng(20261227);
 const days={};
 for(let i=44;i>=0;i--){
  const date=addDays(today,-i);
  const storm=rand()>0.72,windy=rand()>0.6;
  const baseHi=22+rand()*16,baseLo=baseHi-10-rand()*8;
  const gust=8+rand()*(windy?28:14),avg=Math.max(2,gust*(0.35+rand()*0.2));
  const snow=storm?0.4+rand()*7.5:rand()>0.88?rand()*0.4:0;
  const precip=snow>0.1?snow/10+rand()*0.08:rand()>0.8?rand()*0.25:rand()*0.008;
  const mk=(leadBias)=>{
   const wob=()=>(rand()-0.5)*leadBias;
   return {
    captured_at:date+'T12:00:00Z',
    wind_gust_max_mph:+(gust+wob()*10).toFixed(1),
    wind_avg_mph:+(avg+wob()*5).toFixed(1),
    precip_in:+Math.max(0,precip+wob()*0.22).toFixed(2),
    snow_in:+Math.max(0,snow+wob()*2.4).toFixed(1),
    temp_high_f:+(baseHi+wob()*7).toFixed(1),
    temp_low_f:+(baseLo+wob()*7).toFixed(1)
   };
  };
  const complete=i>0;
  const start=+(rand()*0.4).toFixed(1);
  const gain=complete?+Math.max(0,snow+(rand()-0.45)*1.2).toFixed(1):+(snow*0.4).toFixed(1);
  days[date]={
   date,
   forecasts:{'24h':mk(1),'48h':mk(1.7)},
   measured:{
    complete,
    updated_at:date+'T23:50:00Z',
    obs_count:complete?288:Math.round(40+rand()*80),
    wind_gust_max_mph:+(gust+(rand()-0.5)*3).toFixed(1),
    wind_avg_mph:+(avg+(rand()-0.5)*1.6).toFixed(1),
    precip_in:+Math.max(0,precip+(rand()-0.5)*0.08).toFixed(2),
    snow_depth_start_in:start,
    snow_depth_max_in:+(start+gain).toFixed(1),
    snow_gain_in:gain,
    temp_high_f:+(baseHi+(rand()-0.5)*2.4).toFixed(1),
    temp_low_f:+(baseLo+(rand()-0.5)*2.4).toFixed(1)
   }
  };
 }
 return {
  schema_version:1,station:'LKPL',location:'Lake Placid (Uihlein Farm)',
  timezone:TZ,updated_at:today+'T12:35:00Z',days
 };
}

function csvEscape(v){
 const s=v==null?'':String(v);
 return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
}
function toCsv(log,lead,interval,today){
 lead=LEADS[lead]?lead:'24h';
 const rows=filterDays(log,interval,today).slice().reverse();
 const head=['date','lead','status','fc_gust','meas_gust','fc_avg','meas_avg','fc_precip','meas_precip','fc_snow','meas_snow','fc_high','meas_high','fc_low','meas_low','wind','precip','temp','score'];
 const lines=[head.join(',')];
 rows.forEach(d=>{
  const fc=dayLead(d,lead)||{},m=d.measured||{},sc=isScored(d,lead)?scoreDay(fc,m):null;
  lines.push([
   d.date,lead,dayStatus(d,lead),
   fc.wind_gust_max_mph,m.wind_gust_max_mph,fc.wind_avg_mph,m.wind_avg_mph,
   fc.precip_in,m.precip_in,fc.snow_in,measuredSnow(m),
   fc.temp_high_f,m.temp_high_f,fc.temp_low_f,m.temp_low_f,
   sc?sc.wind.toFixed(1):'',sc?sc.precip.toFixed(1):'',sc?sc.temp.toFixed(1):'',sc?sc.overall.toFixed(1):''
  ].map(csvEscape).join(','));
 });
 return lines.join('\n')+'\n';
}

const api={
 TOKEN_KEY,LOG_URL,TZ,errScore,ymdInTz,addDays,seasonStart,seasonEnd,inInterval,
 isWet,measuredSnow,scoreDay,isScored,listDays,filterDays,scoredDays,
 biasWind,biasPrecip,biasTemp,summarize,rollingAccuracy,dayStatus,exampleLog,toCsv
};
if(typeof window!=='undefined')window.LPAccuracy=api;
if(typeof globalThis!=='undefined')globalThis.LPAccuracy=api;

function boot(){
 if(typeof document==='undefined'||!document.getElementById)return;
 const root=document.getElementById('acc-score');
 if(!root)return;

 const $=id=>document.getElementById(id);
 const store={
  get(){try{return localStorage.getItem(TOKEN_KEY)||'';}catch(e){return '';}},
  set(v){try{if(v)localStorage.setItem(TOKEN_KEY,v);else localStorage.removeItem(TOKEN_KEY);}catch(e){}}
 };
 let interval='30',lead='24h',metric='wind',example=false,log=null,errMsg='',loading=false;
 try{const s=localStorage.getItem('lpw-acc-int');if(INTERVALS[s])interval=s;}catch(e){}
 try{const s=localStorage.getItem('lpw-acc-lead');if(LEADS[s])lead=s;}catch(e){}
 try{example=localStorage.getItem('lpw-acc-ex')==='1';}catch(e){}

 function today(){return ymdInTz(new Date(),(activeLog()&&activeLog().timezone)||TZ);}
 function activeLog(){return example?exampleLog(ymdInTz(new Date(),TZ)):log;}
 function token(){return store.get().trim();}

 function setPills(box,attr,val){
  if(!box)return;
  [...box.querySelectorAll('button')].forEach(b=>{
   const on=b.getAttribute(attr)===val;
   b.classList.toggle('on',on);b.setAttribute('aria-pressed',on?'true':'false');
  });
 }
 function scoreColor(v){
  if(!ok(v))return '#9fd3ff';
  if(v>=80)return '#6ee7b7';
  if(v>=60)return '#ffd166';
  return '#ff8a8a';
 }
 function fmtDate(ymd){
  const [y,m,d]=ymd.split('-').map(Number);
  return new Date(Date.UTC(y,m-1,d,12)).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
 }
 function pair(a,b,d){return `${r(a,d)}/${r(b,d)}`;}

 function ring(score){
  const v=ok(score)?clamp(score,0,100):0,rad=42,c=2*Math.PI*rad,off=c*(1-v/100);
  const col=scoreColor(score);
  return `<svg class="ring" viewBox="0 0 108 108" aria-hidden="true"><circle cx="54" cy="54" r="${rad}" fill="none" stroke="#ffffff22" stroke-width="8"/><circle cx="54" cy="54" r="${rad}" fill="none" stroke="${col}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(ok(score)?off:c).toFixed(2)}" transform="rotate(-90 54 54)"/></svg>`;
 }

 function renderConnect(){
  const card=$('acc-connect'),on=!!token();
  if(!card)return;
  card.hidden=false;
  if(on){
   card.innerHTML=`<div class="connrow"><span class="okdot">Connected</span><button type="button" class="ghost" id="acc-disco">Disconnect</button></div>`;
   $('acc-disco').onclick=()=>{store.set('');log=null;errMsg='';example=false;try{localStorage.setItem('lpw-acc-ex','0');}catch(e){}paint();};
  }else{
   card.innerHTML=`<b>Accuracy log</b>
    <div class="tokrow"><input id="acc-token" type="password" autocomplete="off" spellcheck="false" placeholder="Read-only GitHub token" aria-label="Read-only GitHub token"><button type="button" id="acc-save">Save</button></div>
    <details class="how"><summary>How to make a read-only token</summary>
    <ol><li>GitHub → Settings → Developer settings → Fine-grained tokens.</li>
    <li>Repository access: only <code>brokkssmidja/lp-accuracy-log</code>.</li>
    <li>Contents: Read-only. Paste the token here.</li></ol></details>`;
   $('acc-save').onclick=()=>{
    const v=($('acc-token').value||'').trim();
    if(!v)return;
    store.set(v);example=false;try{localStorage.setItem('lpw-acc-ex','0');}catch(e){}
    loadLog();
   };
   $('acc-token').addEventListener('keydown',e=>{if(e.key==='Enter')$('acc-save').click();});
  }
 }

 function chartForecast(rows,metric){
  const W=448,H=176,L=28,R=8,T=12,B=28;
  if(!rows.length)return `<div class="nod">No scored days in this window.</div>`;
  const chrono=rows.slice().sort((a,b)=>a.date<b.date?-1:1);
  let max=1;
  chrono.forEach(x=>{
   if(metric==='wind')max=Math.max(max,x.gustF,x.gustM);
   else if(metric==='precip')max=Math.max(max,x.pF,x.pM,x.sF,x.sM);
   else max=Math.max(max,x.hiF,x.hiM,x.loF,x.loM);
  });
  if(metric==='temp'){
   let min=Math.min(...chrono.flatMap(x=>[x.loF,x.loM,x.hiF,x.hiM]));
   min=Math.floor(min-2);max=Math.ceil(max+2);
   const span=Math.max(1,max-min);
   const xOf=i=>L+(i+0.5)*(W-L-R)/chrono.length;
   const yOf=v=>T+(1-(v-min)/span)*(H-T-B);
   let s=`<svg class="axis" viewBox="0 0 ${W} ${H}" role="img" aria-label="Forecast versus measured temperature">`;
   s+=`<line x1="${L}" y1="${H-B}" x2="${W-R}" y2="${H-B}" stroke="#ffffff33"/>`;
   [min,Math.round((min+max)/2),max].forEach(t=>{
    const y=yOf(t);s+=`<text x="${L-4}" y="${y+3}" fill="#ffffffaa" font-size="9" text-anchor="end">${t}</text>`;
    s+=`<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="#ffffff14"/>`;
   });
   const path=(key,color,dash)=>`<polyline fill="none" stroke="${color}" stroke-width="2"${dash?' stroke-dasharray="4 3"':''} points="${chrono.map((x,i)=>xOf(i).toFixed(1)+','+yOf(x[key]).toFixed(1)).join(' ')}"/>`;
   s+=path('hiF','#d5dde6',true)+path('hiM','#ffd166',false)+path('loF','#d5dde6',true)+path('loM','#9fd3ff',false);
   chrono.forEach((x,i)=>{
    if(chrono.length>16&&i%Math.ceil(chrono.length/8))return;
    s+=`<text x="${xOf(i).toFixed(1)}" y="${H-8}" fill="#ffffffaa" font-size="9" text-anchor="middle">${fmtDate(x.date)}</text>`;
   });
   s+=`</svg>`;
   return s;
  }
  max=metric==='precip'?Math.max(0.2,max*1.15):Math.ceil(max*1.15);
  const slot=(W-L-R)/chrono.length,bw=Math.max(2,Math.min(10,slot*0.32));
  const yOf=v=>T+(1-v/max)*(H-T-B);
  let s=`<svg class="axis" viewBox="0 0 ${W} ${H}" role="img" aria-label="Forecast versus measured ${metric}">`;
  s+=`<line x1="${L}" y1="${H-B}" x2="${W-R}" y2="${H-B}" stroke="#ffffff33"/>`;
  [0,max/2,max].forEach(t=>{
   const y=yOf(t),lab=metric==='precip'?t.toFixed(t>=1?1:2):Math.round(t);
   s+=`<text x="${L-4}" y="${y+3}" fill="#ffffffaa" font-size="9" text-anchor="end">${lab}</text>`;
   s+=`<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="#ffffff14"/>`;
  });
  chrono.forEach((x,i)=>{
   const cx=L+(i+0.5)*slot;
   const a=metric==='wind'?x.gustF:x.pF,b=metric==='wind'?x.gustM:x.pM;
   const ya=yOf(a),yb=yOf(b),base=H-B;
   s+=`<rect x="${(cx-bw-1).toFixed(1)}" y="${ya.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0,base-ya).toFixed(1)}" fill="#9fd3ff" opacity=".85"/>`;
   s+=`<rect x="${(cx+1).toFixed(1)}" y="${yb.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0,base-yb).toFixed(1)}" fill="#5ff2ff"/>`;
   if(chrono.length<=16||i%Math.ceil(chrono.length/8)===0)
    s+=`<text x="${cx.toFixed(1)}" y="${H-8}" fill="#ffffffaa" font-size="9" text-anchor="middle">${fmtDate(x.date)}</text>`;
  });
  s+=`</svg>`;
  return s;
 }

 function chartRolling(pts){
  const W=448,H=160,L=28,R=8,T=12,B=26;
  if(!pts.length)return `<div class="nod">No scored days in this window.</div>`;
  const xOf=i=>pts.length===1?(L+W-R)/2:L+i*(W-L-R)/(pts.length-1);
  const yOf=v=>T+(1-clamp(v,0,100)/100)*(H-T-B);
  let s=`<svg class="axis" viewBox="0 0 ${W} ${H}" role="img" aria-label="Seven-day rolling accuracy">`;
  [0,50,100].forEach(t=>{
   const y=yOf(t);
   s+=`<text x="${L-4}" y="${y+3}" fill="#ffffffaa" font-size="9" text-anchor="end">${t}</text>`;
   s+=`<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="#ffffff14"/>`;
  });
  s+=`<polyline fill="none" stroke="#6ee7b7" stroke-width="2.2" points="${pts.map((p,i)=>xOf(i).toFixed(1)+','+yOf(p.score).toFixed(1)).join(' ')}"/>`;
  pts.forEach((p,i)=>{
   s+=`<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(p.score).toFixed(1)}" r="2.4" fill="#6ee7b7"/>`;
   if(pts.length<=10||i%Math.ceil(pts.length/7)===0)
    s+=`<text x="${xOf(i).toFixed(1)}" y="${H-8}" fill="#ffffffaa" font-size="9" text-anchor="middle">${fmtDate(p.date)}</text>`;
  });
  s+=`</svg>`;
  return s;
 }

 function bindInspect(el,rows,kind){
  if(!el)return;
  const svg=el.querySelector('svg');
  const read=el.parentElement.querySelector('.wread');
  if(!svg||!read||!rows.length){if(read){read.className='wread';read.textContent='Tap a day for forecast vs measured.';}return;}
  const chrono=kind==='roll'?rows:rows.slice().sort((a,b)=>a.date<b.date?-1:1);
  const show=i=>{
   const x=chrono[clamp(i,0,chrono.length-1)];
   if(!x)return;
   read.className='wread on';
   if(kind==='roll')read.innerHTML=`<div class="ln"><b>${esc(fmtDate(x.date))}</b><span class="k">7-day score</span> <b>${r(x.score)}</b></div>`;
   else read.innerHTML=`<div class="ln"><b>${esc(fmtDate(x.date))}</b><span>score ${r(x.overall)}</span></div>
    <div class="ln"><span class="k">Gust</span> ${r(x.gustF,1)} → ${r(x.gustM,1)} mph <span class="k">Precip</span> ${r(x.pF,2)} → ${r(x.pM,2)} in</div>
    <div class="ln"><span class="k">Snow</span> ${r(x.sF,1)} → ${r(x.sM,1)} in <span class="k">High/low</span> ${r(x.hiF)}/${r(x.loF)} → ${r(x.hiM)}/${r(x.loM)}°</div>`;
  };
  const at=ev=>{
   const box=svg.getBoundingClientRect();
   const px=(ev.clientX-box.left)/box.width;
   const i=Math.round(px*(chrono.length-1));
   show(i);
  };
  svg.addEventListener('pointerdown',at);
  svg.addEventListener('pointermove',ev=>{if(ev.pointerType==='mouse'||ev.buttons)at(ev);});
  show(chrono.length-1);
 }

 function renderTable(data,lead){
  const body=$('acc-tbody');if(!body)return;
  const days=filterDays(data,interval,today()).slice().reverse();
  if(!days.length){body.innerHTML=`<tr><td colspan="5" class="nod">No days in this window.</td></tr>`;return;}
  body.innerHTML=days.map(d=>{
   const fc=dayLead(d,lead),m=d.measured||{},st=dayStatus(d,lead),sc=st==='scored'?scoreDay(fc,m):null;
   const tag=st==='scored'?'':st==='progress'?'in progress':st==='no-lead'?'no '+lead:'pending';
   const wind=fc&&m?pair(fc.wind_gust_max_mph,m.wind_gust_max_mph,0):'--';
   const precip=fc&&m?pair(fc.precip_in,m.precip_in,2):'--';
   const temp=fc&&m?`${r(fc.temp_high_f)}/${r(m.temp_high_f)}`:'--';
   const miss=sc?`${sc.gustErr>=0?'+':''}${r(sc.gustErr,0)} mph`:'';
   return `<tr class="${st==='scored'?'':'pend'}"><td>${esc(fmtDate(d.date))}${tag?`<i>${esc(tag)}</i>`:''}</td>
    <td>${esc(wind)}${miss?`<i>${esc(miss)}</i>`:''}</td>
    <td>${esc(precip)}</td>
    <td>${esc(temp)}</td>
    <td>${sc?r(sc.overall):'—'}</td></tr>`;
  }).join('');
 }

 function paint(){
  renderConnect();
  const badge=$('acc-badge');if(badge)badge.hidden=!example;
  const exBtn=$('acc-ex');if(exBtn){exBtn.classList.toggle('on',example);exBtn.setAttribute('aria-pressed',example?'true':'false');exBtn.textContent=example?'Hide example':'Example data';}
  setPills($('acc-int'),'data-int',interval);
  setPills($('acc-lead'),'data-lead',lead);
  setPills($('acc-met'),'data-met',metric);
  const data=activeLog();
  const status=$('acc-status');
  if(status){
   if(example)status.textContent='Previewing example days.';
   else if(loading)status.textContent='Loading log…';
   else if(errMsg)status.textContent=errMsg;
   else if(!token())status.textContent='Connect a token or preview Example data.';
   else if(!data)status.textContent='No log loaded.';
   else status.textContent=data.updated_at?('Updated '+new Date(data.updated_at).toLocaleString('en-US',{timeZone:TZ,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' ET'):'';
  }
  const sum=data?summarize(data,lead,interval,today()):{n:0,rows:[],overall:null,wind:null,precip:null,temp:null,hitRate:null,windBias:'—',precipBias:'—',tempBias:'—'};
  const nEl=$('acc-n');if(nEl)nEl.textContent=sum.n+(sum.n===1?' scored day':' scored days');
  root.innerHTML=`${ring(sum.overall)}<div class="scoretxt"><b>${ok(sum.overall)?r(sum.overall):'--'}</b><span>Accuracy Score</span></div>`;
  $('acc-wind').innerHTML=`<b>Wind</b><span>${ok(sum.wind)?r(sum.wind):'--'}</span><i>${esc(sum.windBias)}</i>`;
  const hit=sum.hitRate==null?'':` · ${Math.round(sum.hitRate*100)}% wet/dry`;
  $('acc-precip').innerHTML=`<b>Precip</b><span>${ok(sum.precip)?r(sum.precip):'--'}</span><i>${esc(sum.precipBias)}${esc(hit)}</i>`;
  $('acc-temp').innerHTML=`<b>Temp</b><span>${ok(sum.temp)?r(sum.temp):'--'}</span><i>${esc(sum.tempBias)}</i>`;
  const fcEl=$('acc-fc');
  if(fcEl){fcEl.innerHTML=chartForecast(sum.rows,metric);bindInspect(fcEl,sum.rows,'fc');}
  const lg=$('acc-fclg');
  if(lg){
   if(metric==='temp')lg.innerHTML='<span><i class="fd"></i>Forecast</span><span><i class="th"></i>High</span><span><i class="tl"></i>Low</span>';
   else lg.innerHTML='<span><i class="fc"></i>Forecast</span><span><i class="ms"></i>Measured</span>';
  }
  const roll=data?rollingAccuracy(data,lead,interval,today()):[];
  const rollEl=$('acc-roll');
  if(rollEl){rollEl.innerHTML=chartRolling(roll);bindInspect(rollEl,roll,'roll');}
  if(data)renderTable(data,lead);
  else if($('acc-tbody'))$('acc-tbody').innerHTML=`<tr><td colspan="5" class="nod">No days yet.</td></tr>`;
  const csv=$('acc-csv');if(csv)csv.disabled=!data;
 }

 async function loadLog(){
  const t=token();
  if(!t){log=null;paint();return;}
  loading=true;errMsg='';paint();
  try{
   const res=await fetch(LOG_URL,{headers:{Accept:'application/vnd.github.raw+json',Authorization:'Bearer '+t},cache:'no-store'});
   if(res.status===401||res.status===403)throw new Error('Token was rejected.');
   if(res.status===404)throw new Error('Log file not found yet.');
   if(!res.ok)throw new Error('HTTP '+res.status);
   const text=await res.text();
   let parsed;
   try{parsed=JSON.parse(text);}catch(e){throw new Error('Log was not JSON.');}
   if(parsed&&parsed.content&&parsed.encoding==='base64'){
    parsed=JSON.parse(atob(parsed.content.replace(/\n/g,'')));
   }
   if(!parsed||typeof parsed!=='object'||!parsed.days)throw new Error('Log schema was unexpected.');
   log=parsed;errMsg='';
  }catch(e){log=null;errMsg=e.message||'Could not load the log.';}
  loading=false;paint();
 }

 $('acc-int')&&$('acc-int').addEventListener('click',e=>{
  const b=e.target.closest('button[data-int]');if(!b)return;
  interval=b.getAttribute('data-int');try{localStorage.setItem('lpw-acc-int',interval);}catch(err){}
  paint();
 });
 $('acc-lead')&&$('acc-lead').addEventListener('click',e=>{
  const b=e.target.closest('button[data-lead]');if(!b)return;
  lead=b.getAttribute('data-lead');try{localStorage.setItem('lpw-acc-lead',lead);}catch(err){}
  paint();
 });
 $('acc-met')&&$('acc-met').addEventListener('click',e=>{
  const b=e.target.closest('button[data-met]');if(!b)return;
  metric=b.getAttribute('data-met');paint();
 });
 $('acc-ex')&&($('acc-ex').onclick=()=>{
  example=!example;try{localStorage.setItem('lpw-acc-ex',example?'1':'0');}catch(e){}
  paint();
 });
 $('acc-csv')&&($('acc-csv').onclick=()=>{
  const data=activeLog();if(!data)return;
  const blob=new Blob([toCsv(data,lead,interval,today())],{type:'text/csv'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);
  a.download=`lp-accuracy-${lead}-${interval}${example?'-example':''}.csv`;
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
 });

 paint();
 if(token()&&!example)loadLog();
 if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js');
}

if(typeof document!=='undefined'){
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);
 else boot();
}
})();
