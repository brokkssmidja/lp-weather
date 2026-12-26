// Wind rose from the same Mesonet timeseries the wind chart uses. Binned in the browser; nothing is republished.
(function(){
const $=id=>document.getElementById(id);
const WX=window.WX||{},KEY=(WX.keys&&WX.keys.rose)||'lpw-rose2',SPANKEY=(WX.keys&&WX.keys.roseSpan)||'lpw-rose-span',TTL=60*60*1000,STN=WX.station||'lkpl',TAG=WX.tag||'LKPL';
const MPH=m=>m*2.23694,HOUR=36e5,MIN_N=6;
const NAMES=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
const BANDS=[{n:'<5',c:'#9ec9e8'},{n:'5–10',c:'#6ee7b7'},{n:'10–20',c:'#ffd166'},{n:'20–30',c:'#ff9f43'},{n:'30+',c:'#ff6b6b'}];
const SPANS={ '12h':1,'24h':1,'7':1,'30':1 };
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ok=v=>v!=null&&isFinite(+v);
let cache=null,span='30',inflight=null;
try{const s=localStorage.getItem(SPANKEY);if(SPANS[s])span=s;}catch(e){}
function sector(deg){const d=((+deg%360)+360)%360;return Math.floor(((d+11.25)%360)/22.5)%16;}
function bandOf(mph){if(mph<5)return 0;if(mph<10)return 1;if(mph<20)return 2;if(mph<30)return 3;return 4;}
function emptyBin(){return {n:0,calm:0,sectors:Array.from({length:16},()=>[0,0,0,0,0])};}
function addPt(bin,mph,dir){
 if(!ok(mph))return;
 if(mph<1){bin.n++;bin.calm++;return;}
 if(!ok(dir))return;
 bin.n++;bin.sectors[sector(dir)][bandOf(mph)]++;
}
function binKey(sp){return sp==='12h'?'d12h':sp==='24h'?'d24h':sp==='7'?'d7':'d30';}
function spanTitle(sp){return sp==='12h'?'12 hours':sp==='24h'?'24 hours':sp+' days';}
function validBin(b){return !!(b&&Array.isArray(b.sectors)&&b.sectors.length===16);}
function valid(c){return !!(c&&c.at&&validBin(c.d7)&&validBin(c.d30)&&validBin(c.d12h)&&validBin(c.d24h));}
function stamp(t){return Date.UTC(+t.slice(0,4),+t.slice(4,6)-1,+t.slice(6,8),+t.slice(9,11),+t.slice(11,13));}
function binPoints(pts,now){
 now=now??Date.now();
 const cut12=now-12*HOUR,cut24=now-24*HOUR,cut7=now-7*864e5;
 const d12h=emptyBin(),d24h=emptyBin(),d7=emptyBin(),d30=emptyBin();
 (pts||[]).forEach(p=>{
  if(!p||!ok(p.mph))return;
  addPt(d30,p.mph,p.dir);
  if(p.t>=cut7)addPt(d7,p.mph,p.dir);
  if(p.t>=cut24)addPt(d24h,p.mph,p.dir);
  if(p.t>=cut12)addPt(d12h,p.mph,p.dir);
 });
 return{d12h,d24h,d7,d30};
}
function polar(cx,cy,r,deg){const a=(deg-90)*Math.PI/180;return [cx+r*Math.cos(a),cy+r*Math.sin(a)];}
function wedge(cx,cy,r0,r1,a0,a1){
 const large=a1-a0>180?1:0,P=(r,a)=>polar(cx,cy,r,a),f=n=>n.toFixed(1);
 const [x0,y0]=P(r1,a0),[x1,y1]=P(r1,a1),[x2,y2]=P(r0,a1),[x3,y3]=P(r0,a0);
 return `M${f(x0)},${f(y0)} A${f(r1)},${f(r1)} 0 ${large} 1 ${f(x1)},${f(y1)} L${f(x2)},${f(y2)} A${f(r0)},${f(r0)} 0 ${large} 0 ${f(x3)},${f(y3)} Z`;
}
function nice(p){const steps=[5,10,15,20,25,30,40,50,60,80,100];for(const s of steps)if(p<=s*0.9)return s;return Math.ceil(p/10)*10;}
function draw(bin,sp){
 const el=$('rose');if(!el)return;
 const sub=$('rosesub');if(sub)sub.textContent='Bars point where the wind comes from · mph';
 if(!bin||bin.n<MIN_N){el.innerHTML='<div class="nod">Not enough data</div>';return;}
 const n=bin.n,calm=bin.calm,sectors=bin.sectors;
 const totals=sectors.map(c=>c.reduce((a,b)=>a+b,0));
 let bestI=0,best=0;totals.forEach((t,i)=>{if(t>best){best=t;bestI=i;}});
 const peakPct=Math.round(best/n*100),calmPct=Math.round(calm/n*100);
 const scale=nice(Math.max(...totals,0)/n*100||1);
 const W=320,H=340,cx=160,cy=164,r0=46,rMax=118,rings=4,gap=3.4;
 let s='';
 for(let i=1;i<=rings;i++){const rr=r0+(rMax-r0)*i/rings;s+=`<circle cx="${cx}" cy="${cy}" r="${rr.toFixed(1)}" fill="none" stroke="#ffffff22"/>`;}
 s+=`<line x1="${cx}" y1="${(cy-rMax).toFixed(1)}" x2="${cx}" y2="${(cy+rMax).toFixed(1)}" stroke="#ffffff12"/>`;
 s+=`<line x1="${(cx-rMax).toFixed(1)}" y1="${cy}" x2="${(cx+rMax).toFixed(1)}" y2="${cy}" stroke="#ffffff12"/>`;
 sectors.forEach((counts,i)=>{
  const ang=i*22.5,a0=ang-11.25+gap,a1=ang+11.25-gap;let rA=r0;const parts=[];
  counts.forEach((c,bi)=>{if(!c)return;const rB=rA+(c/n)*100/scale*(rMax-r0);parts.push(`<path d="${wedge(cx,cy,rA,rB,a0,a1)}" fill="${BANDS[bi].c}"/>`);rA=rB;});
  if(!parts.length)return;
  const pct=Math.round(totals[i]/n*100);
  const mix=BANDS.map((b,bi)=>counts[bi]?b.n+' '+Math.round(counts[bi]/totals[i]*100)+'%':'').filter(Boolean).join(', ');
  s+=`<g><title>${esc(NAMES[i]+' · '+pct+'% · '+mix)}</title>${parts.join('')}</g>`;
 });
 // Stack the ring labels just east of north so a wide "40%" does not sit on the next ring.
 for(let i=1;i<=rings;i++){
  const rr=r0+(rMax-r0)*i/rings,pct=Math.round(scale*i/rings);
  s+=`<text x="${(cx+13).toFixed(1)}" y="${(cy-rr+3).toFixed(1)}" fill="#ffffffcc" font-size="7.5" font-weight="700" text-anchor="middle" stroke="#0b3d5c" stroke-width="2.5" paint-order="stroke">${pct}%</text>`;
 }
 s+=`<circle cx="${cx}" cy="${cy}" r="${r0-2}" fill="#0b3d5c" stroke="#ffffff30"><title>Calm, under 1 mph, ${calmPct}%</title></circle>`;
 s+=`<text x="${cx}" y="${cy-1}" fill="#fff" font-size="15" font-weight="700" text-anchor="middle">${calmPct}%</text>`;
 s+=`<text x="${cx}" y="${cy+13}" fill="#ffffffd0" font-size="8.5" font-weight="600" text-anchor="middle">calm</text>`;
 NAMES.forEach((name,i)=>{
  const ang=i*22.5,card=i%4===0,mid=i%2===0,rr=rMax+(card?18:15),[x,y]=polar(cx,cy,rr,ang),fs=card?12:mid?9:7.5;
  s+=`<text x="${x.toFixed(1)}" y="${(y+fs*0.35).toFixed(1)}" fill="${card?'#fff':'#ffffffcc'}" font-size="${fs}" font-weight="${card?700:600}" text-anchor="middle">${name}</text>`;
 });
 const peak=calm>best?`Mostly calm · ${calmPct}%`:`Most from ${NAMES[bestI]} · ${peakPct}%`;
 const aria=`Wind rose, last ${spanTitle(sp)} at ${TAG}, ${n} observations. ${peak}. Bars point where the wind comes from. Speed bands are mph. Calm, under 1 mph, is the center.`;
 const lg=`<div class="lg"><span>${esc(peak)}</span><span><i class="rcalm"></i>${esc('Calm <1')}</span>${BANDS.map((b,i)=>`<span><i class="rc rc${i}"></i>${esc(b.n)}</span>`).join('')}</div>`;
 el.innerHTML=`<svg class="axis" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${s}</svg>${lg}`;
}
function syncBtns(){document.querySelectorAll('#roset button').forEach(b=>{const on=b.dataset.rose===span;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on?'true':'false');});}
function paint(){syncBtns();const bin=cache&&cache[binKey(span)];if(bin)draw(bin,span);}
function fail(){const el=$('rose');if(el&&!el.querySelector('svg'))el.innerHTML='<div class="nod">Wind rose unavailable</div>';}
async function fetchBins(){
 const start=new Date(Date.now()-30*864e5).toISOString().slice(0,19);
 const r=await fetch('https://api.nysmesonet.org/data/dynserv/timeseries2',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({dataset:'nysm',variables:['wdir_sonic','wspd_sonic'],start,end:'latest',stations:[STN]})});
 if(!r.ok)throw new Error('HTTP '+r.status);
 const j=(await r.json()).response,tm=j.coords.time.data,dv=j.data_vars;
 const get=(k,i)=>{const v=dv[k]&&dv[k].data&&dv[k].data[0]?dv[k].data[0][i]:null;if(v==null)return null;const sc=dv[k].attrs&&dv[k].attrs.scale_factor!=null?dv[k].attrs.scale_factor:1;return v*sc;};
 const pts=[];
 for(let i=0;i<tm.length;i++){
  const sp=get('wspd_sonic',i);if(sp==null)continue;
  pts.push({t:stamp(tm[i]),mph:MPH(sp),dir:get('wdir_sonic',i)});
 }
 return Object.assign({at:Date.now()},binPoints(pts,Date.now()));
}
function load(){
 if(cache)paint();
 if(cache&&Date.now()-cache.at<TTL)return inflight;
 if(inflight)return inflight;
 inflight=(async()=>{
  try{const data=await fetchBins();if(!valid(data))throw new Error('bad rose');cache=data;try{localStorage.setItem(KEY,JSON.stringify(cache));}catch(e){}paint();}
  catch(e){fail();}
  finally{inflight=null;}
 })();
 return inflight;
}
window.loadWindRose=load;
window.LPRose={binPoints,emptyBin,addPt,MIN_N,binKey,spanTitle};
try{cache=JSON.parse(localStorage.getItem(KEY));}catch(e){cache=null;}
if(!valid(cache))cache=null;
if(cache)paint();else syncBtns();
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#roset button');if(!b)return;span=SPANS[b.dataset.rose]?b.dataset.rose:'30';try{localStorage.setItem(SPANKEY,span);}catch(err){}if(cache)paint();else syncBtns();});
// After the first paint, so the 30-day request does not compete with current conditions or the forecast.
setTimeout(load,2500);
setInterval(()=>{if(!document.hidden)load();},TTL);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load();});
})();
