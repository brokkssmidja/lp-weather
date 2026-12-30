(function(){
const WX=window.WX||{},DEF={lat:44.2416,lon:-73.9835},TTL=30*60*1000,KEY=(WX.keys&&WX.keys.fc)||'lpw-fc12',PLACE=WX.place||'Uihlein Farm';
const TZ='America/New_York';
// Earlier NWS forecasts, kept on this device only. Station observations are never written here.
const HISTKEY=(WX.keys&&WX.keys.hist)||'lpw-fhist1',KEEP=50*36e5;
function loadHist(){try{const o=JSON.parse(localStorage.getItem(HISTKEY));if(o&&o.h)return o;}catch(e){}return{h:{},q:{}};}
let hist=loadHist();
function publishHist(){
 window.LPFcHist={
  between(t0,t1){const out=[];for(const k in hist.h){const t=+k;if(t>=t0&&t<t1)out.push(Object.assign({t},hist.h[k]));}out.sort((a,b)=>a.t-b.t);return out;},
  get(t){const r=hist.h[t];return r?Object.assign({t:+t},r):null;},
  qpf(){return Object.keys(hist.q).map(k=>Object.assign({t:+k},hist.q[k])).sort((a,b)=>a.t-b.t);}
 };
}
publishHist();
function remember(snap){
 if(!snap)return;
 const now=Date.now();
 (snap.hours||[]).forEach(h=>{
  if(!h||!isFinite(h.t))return;
  if(hist.h[h.t]&&h.t+36e5<=now)return;
  const rec={};
  ['tf','ws','wg'].forEach(k=>{if(h[k]!=null&&isFinite(+h[k]))rec[k]=+h[k];});
  if(Object.keys(rec).length)hist.h[h.t]=rec;
 });
 (snap.qpf||[]).forEach(b=>{
  if(!b||!isFinite(b.t)||!(b.hrs>0)||b.mm==null||!isFinite(+b.mm))return;
  if(hist.q[b.t]&&b.t+b.hrs*36e5<=now)return;
  hist.q[b.t]={mm:+b.mm,hrs:b.hrs};
 });
 const cut=now-KEEP;
 Object.keys(hist.h).forEach(k=>{if(+k<cut)delete hist.h[k];});
 Object.keys(hist.q).forEach(k=>{if(+k<cut)delete hist.q[k];});
 try{localStorage.setItem(HISTKEY,JSON.stringify(hist));}catch(e){}
 publishHist();
}
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function icon(s,night){s=(s||'').toLowerCase();
 if(/thunder/.test(s))return'⛈️';if(/snow|flurr|sleet|ice/.test(s))return'🌨️';
 if(/rain|shower|drizzle/.test(s))return/chance|slight|scattered|isolated/.test(s)?'🌦️':'🌧️';
 if(/fog|haze|mist/.test(s))return'🌫️';if(/wind|breez/.test(s)&&!/cloud/.test(s))return'💨';
 if(/mostly cloudy|cloudy|overcast/.test(s))return/partly|mostly sunny|mostly clear/.test(s)?'⛅':'☁️';
 if(/partly/.test(s))return night?'☁️':'⛅';return night?'🌙':'☀️';}
async function j(u){const r=await fetch(u,{headers:{Accept:'application/geo+json'}});if(!r.ok)throw new Error(r.status+' '+u.split('/').slice(-2).join('/'));return r.json();}
function dur(s){const m=/P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/.exec(s)||[];return((+m[1]||0)*24+(+m[2]||0)+(+m[3]||0)/60)*36e5;}
function gridHours(g,k){const o={};(g?.properties?.[k]?.values||[]).forEach(v=>{const[a,b]=v.validTime.split('/'),t0=Date.parse(a),n=Math.max(1,Math.round(dur(b)/36e5));
 for(let q=0;q<n;q++)o[t0+q*36e5]=v.value;});return o;}
const skyHours=g=>gridHours(g,'skyCover');
function amtBlocks(g,key){
 const src=g?.properties?.[key];if(!src||!src.values)return[];
 const u=String(src.uom||'');
 const toMm=v=>/in/.test(u)&&!/mm/.test(u)?v*25.4:+v;
 return src.values.map(v=>{const[a,b]=String(v.validTime||'').split('/'),t=Date.parse(a),raw=dur(b),ms=raw>0?raw:6*36e5,hrs=Math.max(1,Math.round(ms/36e5));
  return{t,hrs,ms,mm:v.value==null||!isFinite(+v.value)?null:toMm(v.value)};}).filter(b=>isFinite(b.t)&&b.mm!=null);
}
function qpfBlocks(g){return amtBlocks(g,'quantitativePrecipitation');}
function overlapMm(blocks,t0,t1){
 let mm=0;(blocks||[]).forEach(b=>{
  if(!b||b.mm==null||!isFinite(+b.mm))return;
  const span=b.ms||((b.hrs||0)*36e5);if(!(span>0))return;
  const a=b.t,e=b.t+span,s=Math.max(a,t0),n=Math.min(e,t1);
  if(n>s)mm+=(+b.mm)*((n-s)/span);
 });
 return mm;
}
const inOf=mm=>mm/25.4;
function fmtRain(inches){if(!(inches>=0.01))return'';if(inches<0.1)return'<0.1"';return inches.toFixed(2)+'"';}
function fmtSnow(inches){if(!(inches>=0.1))return'';return (Math.round(inches*10)/10).toFixed(1)+'"';}
// Snow depth is inches of snow; QPF is inches of water. A block ratio near 10:1 is
// treated as snow. A low snowfall/QPF ratio means rain is mixed in, so leftover
// liquid uses the typical ~10:1 snow-to-liquid ratio and rain stays visible.
const SNOW_RATIO_TYP=10,SNOW_RATIO_MIN=4;
function splitRainSnow(qpfIn,snowIn){
 const qpf=Math.max(0,+qpfIn||0),snow=Math.max(0,+snowIn||0);
 if(!(snow>=0.05))return{rain:qpf,snow:0,ratio:null,qpf};
 let ratio=qpf>=0.01?snow/qpf:SNOW_RATIO_TYP;
 if(!(ratio>=SNOW_RATIO_MIN))ratio=SNOW_RATIO_TYP;
 const rain=Math.max(0,qpf-snow/ratio);
 return{rain,snow:snow>=0.1?snow:0,ratio,qpf};
}
function blockEnd(b){return b.t+(b.ms||((b.hrs||0)*36e5));}
function precipCuts(fc,t0,t1){
 const s=new Set([t0,t1]);
 (fc&&fc.qpf||[]).concat(fc&&fc.snow||[]).forEach(b=>{
  if(!b||!isFinite(b.t))return;
  if(b.t>t0&&b.t<t1)s.add(b.t);
  const e=blockEnd(b);if(e>t0&&e<t1)s.add(e);
 });
 return [...s].filter(t=>isFinite(t)).sort((a,b)=>a-b);
}
function precipSlice(fc,t0,t1){
 const qpf=inOf(overlapMm(fc&&fc.qpf,t0,t1)),snow=inOf(overlapMm(fc&&fc.snow,t0,t1));
 return Object.assign({t0,t1},splitRainSnow(qpf,snow));
}
function precipBars(fc,rg){
 if(!fc||!rg)return[];
 // NWS amount grids are 6 h blocks. Hourly slices in 48 h view are often
 // thinner than a pixel and below the 0.1" snow label floor, so both spans
 // draw one bar per overlapping NWS block.
 const t0=rg.now,t1=rg.t1,out=[],cuts=precipCuts(fc,t0,t1);
 for(let i=0;i<cuts.length-1;i++){
  const sl=precipSlice(fc,cuts[i],cuts[i+1]);
  if(sl.rain>=0.01||sl.snow>=0.1)out.push(sl);
 }
 return out;
}
function precipTotals(fc,t0,t1){
 let rain=0,snow=0;
 const cuts=precipCuts(fc,t0,t1);
 for(let i=0;i<cuts.length-1;i++){
  const sl=precipSlice(fc,cuts[i],cuts[i+1]);
  rain+=sl.rain;snow+=sl.snow;
 }
 return{rain,snow};
}
function fmtPrecipTotals(rain,snow,label){
 const bits=[];
 if(rain>=0.01)bits.push((fmtRain(rain)||'<0.1"')+' rain');
 if(snow>=0.1)bits.push((fmtSnow(snow)||'0.1"')+' snow');
 if(!bits.length)return'';
 return (label?label+': ':'')+bits.join(' · ');
}
const SNOW_TRACE=0.1,SNOW_GAP=12*36e5,SNOW_BANNER=2,SNOW_DAY=0.5,EIGHT_DAY=8*24*36e5;
function fmtSnowIn(inches){
 const r=Math.round((+inches||0)*10)/10;
 if(!(r>=0.1))return'';
 return (Math.abs(r-Math.round(r))<0.05?String(Math.round(r)):r.toFixed(1))+'"';
}
function snowAmt(fc,t0,t1){return inOf(overlapMm(fc&&fc.snow,t0,t1));}
function snowSlices(fc,t0,t1){
 const cuts=precipCuts(fc,t0,t1),out=[];
 for(let i=0;i<cuts.length-1;i++)out.push(precipSlice(fc,cuts[i],cuts[i+1]));
 return out;
}
function snowStorms(fc,t0,t1){
 const slices=snowSlices(fc,t0,t1),storms=[];
 let cur=null,dryFrom=null;
 const close=()=>{if(cur&&cur.snow>=SNOW_TRACE)storms.push(cur);cur=null;dryFrom=null;};
 slices.forEach(sl=>{
  if(sl.snow>=SNOW_TRACE){
   if(cur&&dryFrom!=null&&sl.t0-dryFrom>=SNOW_GAP)close();
   if(!cur)cur={t0:sl.t0,t1:sl.t1,snow:0,slices:[]};
   cur.t1=sl.t1;cur.snow+=sl.snow;cur.slices.push(sl);dryFrom=null;
  }else if(cur){
   if(dryFrom==null)dryFrom=sl.t0;
   if(sl.t1-dryFrom>=SNOW_GAP)close();
  }
 });
 close();
 return storms;
}
function snowCumulative(fc,t0,t1){
 const slices=snowSlices(fc,t0,t1);let acc=0;const pts=[{t:t0,v:0}];
 slices.forEach(sl=>{
  if(pts[pts.length-1].t<sl.t0)pts.push({t:sl.t0,v:acc});
  if(sl.snow>0){acc+=sl.snow;pts.push({t:sl.t1,v:acc});}
  else pts.push({t:sl.t1,v:acc});
 });
 if(pts[pts.length-1].t<t1)pts.push({t:t1,v:acc});
 return{pts,total:acc};
}
// NYS Mesonet snow depth is meters in both the latest GeoJSON and timeseries2
// (timeseries2 stores hundredths of a meter with scale_factor 0.01).
const SNOW_M_IN=1/0.0254;
function snowMetersToIn(m){
 if(m==null||m===''||!isFinite(+m)||+m<0)return null;
 return +m*SNOW_M_IN;
}
function snowDepthStation(){return typeof document!=='undefined'&&!!document.getElementById('snow');}
function snowDepthNow(){
 if(!snowDepthStation())return null;
 const n=typeof window!=='undefined'?window.LPSnowNow:null;
 if(n&&n.inches!=null&&isFinite(+n.inches)&&+n.inches>=0)return +n.inches;
 const pts=(typeof window!=='undefined'&&window.LPSnowDepthObs)||[];
 for(let i=pts.length-1;i>=0;i--)if(pts[i]&&pts[i].v!=null&&isFinite(+pts[i].v)&&+pts[i].v>=0)return +pts[i].v;
 return null;
}
function localHourStartSnow(t){
 const p=new Intl.DateTimeFormat('en-US',{timeZone:TZ,hourCycle:'h23',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(t));
 const n=ty=>+(p.find(x=>x.type===ty)?.value||0);
 return t-n('minute')*60000-n('second')*1000-(t%1000);
}
function hourlySnowDepth(pts){
 const buckets=new Map();
 (pts||[]).forEach(p=>{
  if(!p||p.v==null||!isFinite(+p.v)||+p.v<0||!isFinite(p.t))return;
  const h=localHourStartSnow(p.t),prev=buckets.get(h);
  if(!prev||p.t>=prev.sample)buckets.set(h,{t:h,v:+p.v,sample:p.t});
 });
 return [...buckets.values()].sort((a,b)=>a.t-b.t).map(p=>({t:p.t,v:p.v}));
}
function snowDepthAt(hs){
 const pts=((typeof window!=='undefined'&&window.LPSnowDepthObs)||[]).filter(p=>p&&p.v!=null&&isFinite(+p.v));
 if(!pts.length)return snowDepthNow();
 const he=hs+36e5,inHour=pts.filter(p=>p.t>=hs&&p.t<he);
 if(inHour.length)return +inHour[inHour.length-1].v;
 let best=null,bd=1e15,mid=hs+18e5;
 pts.forEach(p=>{const d=Math.abs(p.t-mid);if(d<bd){bd=d;best=+p.v;}});
 if(best!=null&&bd<=2*36e5)return best;
 return snowDepthNow();
}
function snowDepthCumulative(fc,t0,t1,base){
 const cum=snowCumulative(fc,t0,t1),b=Math.max(0,+base||0);
 return{pts:cum.pts.map(p=>({t:p.t,v:p.v+b})),total:cum.total+b,added:cum.total};
}
function fmtDepthIn(inches){
 if(inches==null||!isFinite(+inches)||+inches<0)return'';
 return (Math.round(+inches*10)/10).toFixed(1)+'"';
}
function snowGroundHeader(depth,snow,rain,span){
 const d=fmtDepthIn(depth);if(!d)return'';
 let s='On the ground '+d;
 if(snow>=0.1)s+=' · +'+(fmtSnowIn(snow)||fmtSnow(snow)||'0.1"')+' new in '+span;
 if(rain>=0.01)s+=' · '+(fmtRain(rain)||'<0.1"')+' rain';
 return s;
}
function snowHourRead(kind,hs,fc,now){
 const depth=snowDepthNow();
 if(depth==null)return'';
 if(kind!=='forecast'){
  const v=snowDepthAt(hs);
  return v==null?'':fmtDepthIn(v)+' on ground';
 }
 const added=fc?snowAmt(fc,now,hs+36e5):0;
 const neu=fc?snowAmt(fc,hs,hs+36e5):0;
 const ground=fmtDepthIn(depth+added);
 const bits=[];
 if(neu>=0.05)bits.push((fmtSnow(neu)||fmtSnowIn(neu)||'<0.1"')+' new this hour');
 if(ground)bits.push('~'+ground+' on ground');
 return bits.join(' · ');
}
function nyParts(t){
 const p=new Intl.DateTimeFormat('en-US',{timeZone:TZ,weekday:'short',hour:'numeric',hourCycle:'h23',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(t));
 const n=ty=>p.find(x=>x.type===ty)?.value;
 return{wd:n('weekday'),hh:+n('hour')%24,mm:+n('minute'),ss:+n('second')};
}
function nyMidnight(t){
 const {hh,mm,ss}=nyParts(t);
 return t-(hh*36e5+mm*60000+ss*1000+(t%1000));
}
function nextNyMidnight(t){return nyMidnight(t+26*36e5);}
function snowDayTotals(fc,t0,t1){
 const out=[];let d=nyMidnight(t0);
 for(let i=0;i<12&&d<t1;i++){
  const a=Math.max(d,t0),b=Math.min(nextNyMidnight(d),t1);
  if(b>a){
   const snow=precipTotals(fc,a,b).snow;
   if(snow>=SNOW_DAY)out.push({t0:a,t1:b,mid:(a+b)/2,snow,label:nyParts(a).wd+' '+fmtSnowIn(snow)});
  }
  d=nextNyMidnight(d);
 }
 return out;
}
function snowHalfTotals(fc,now){
 const out=[];
 [[0,12,'Next 12 h'],[12,24,'12–24 h']].forEach(([a,b,name])=>{
  const t0=now+a*36e5,t1=now+b*36e5,snow=precipTotals(fc,t0,t1).snow;
  if(snow>=SNOW_DAY)out.push({t0,t1,mid:(t0+t1)/2,snow,label:name+' '+fmtSnowIn(snow)});
 });
 return out;
}
function perLab(p){
 const n=String(p&&p.name||'');
 if(/^(today|tonight|overnight|this (morning|afternoon|evening))$/i.test(n))return n.toLowerCase();
 if(/christmas/i.test(n))return p.isDaytime?'Christmas':'Christmas night';
 if(/new year/i.test(n))return p.isDaytime?"New Year's Day":"New Year's night";
 return new Date(p.startTime).toLocaleString('en-US',{timeZone:TZ,weekday:'short'})+(p.isDaytime?'':' night');
}
function stormWindow(fc,storm){
 const hit=(fc&&fc.daily||[]).filter(p=>{
  const a=Math.max(Date.parse(p.startTime),storm.t0),b=Math.min(Date.parse(p.endTime),storm.t1);
  if(!(b>a))return false;
  return snowAmt(fc,a,b)>=SNOW_TRACE;
 });
 if(hit.length){
  const a=perLab(hit[0]),b=perLab(hit[hit.length-1]);
  return a===b?a:a+' – '+b;
 }
 const a=nyParts(storm.t0),b=nyParts(Math.max(storm.t0,storm.t1-1));
 const left=a.wd+(a.hh>=18||a.hh<6?' night':'');
 const right=b.wd+(b.hh>=18||b.hh<6?' night':'');
 return left===right?left:left+' – '+right;
}
function clkShort(t){const h=nyParts(t).hh;return (h%12||12)+(h<12?'a':'p');}
function heaviestStretch(storm){
 if(!storm||!storm.slices||!storm.slices.length)return'';
 let best=null;
 storm.slices.forEach(sl=>{
  const hrs=Math.max(0.25,(sl.t1-sl.t0)/36e5),rate=sl.snow/hrs;
  if(!best||sl.snow>best.snow+1e-9||(Math.abs(sl.snow-best.snow)<1e-9&&rate>best.rate))best={t0:sl.t0,t1:sl.t1,snow:sl.snow,rate,hrs};
 });
 if(!best||best.snow<1)return'';
 const rate=best.rate>=0.95?Math.round(best.rate):Math.round(best.rate*10)/10;
 const rateTxt=rate>=0.3?'~'+rate+'"/hr':'';
 return ['heaviest',nyParts(best.t0).wd+' '+clkShort(best.t0)+'–'+clkShort(best.t1),rateTxt].filter(Boolean).join(', ').replace('heaviest, ','heaviest ');
}
function pickStorms(storms){
 const list=(storms||[]).slice().sort((a,b)=>b.snow-a.snow||a.t0-b.t0);
 return{primary:list[0]||null,second:list[1]&&list[1].snow>=SNOW_DAY?list[1]:null};
}
function snowBannerModel(fc,now){
 now=now??Date.now();
 const t1=now+EIGHT_DAY,total=snowAmt(fc,now,t1);
 if(!(total>=SNOW_BANNER))return null;
 const storms=snowStorms(fc,now,t1),picked=pickStorms(storms);
 const storm=picked.primary||{t0:now,t1,snow:total,slices:snowSlices(fc,now,t1)};
 const inches=storm.snow>=SNOW_TRACE?storm.snow:total;
 return{
  total,storm,second:picked.second,
  amount:'❄️ '+fmtSnowIn(inches)+' snow',
  window:stormWindow(fc,storm),
  heaviest:heaviestStretch(storm),
  extra:picked.second?'+ '+fmtSnowIn(picked.second.snow)+' '+nyParts(picked.second.t0).wd:''
 };
}
function precipType(h){
 const snow=Math.max(0,+(h&&h.snow)||0),rain=Math.max(0,+(h&&h.rain)||0);
 const temp=h&&h.temp,txt=String(h&&h.shortForecast||'').toLowerCase();
 if((snow>0&&rain>0)||/sleet|freezing rain|wintry mix|rain and snow|snow and rain/.test(txt))return'mix';
 if(snow>0||/snow|flurr|blizzard/.test(txt))return'snow';
 const liquid=/rain|shower|drizzle|thunder/.test(txt)&&!/snow|flurr|sleet|ice|wintry|blizzard/.test(txt);
 if(temp!=null&&isFinite(+temp)&&+temp<=32&&!liquid)return'snow';
 return'rain';
}
window.LPPrecip={splitRainSnow,precipSlice,precipBars,precipTotals,fmtPrecipTotals,overlapMm,inOf,fmtRain,fmtSnow,fmtSnowIn,snowAmt,snowStorms,snowCumulative,snowDayTotals,snowHalfTotals,stormWindow,heaviestStretch,pickStorms,snowBannerModel,snowSlices,precipType,snowMetersToIn,hourlySnowDepth,snowDepthCumulative,snowGroundHeader,fmtDepthIn,snowHourRead,snowDepthNow,snowDepthStation};
function mixedPrecip(p,rain,snow){
 const t=String(p?.shortForecast||'')+' '+String(p?.detailedForecast||'');
 if(snow>=0.1&&rain>=0.1&&/rain|shower|drizzle|thunder/i.test(t)&&/snow|sleet|wintry|ice/i.test(t))return true;
 return snow>=0.1&&rain>=0.15&&rain>snow/4;
}
function amtBit(p){
 if(!p||!lastFc)return'';
 const t0=Date.parse(p.startTime),t1=Date.parse(p.endTime);if(!isFinite(t0)||!isFinite(t1))return'';
 const rain=inOf(overlapMm(lastFc.qpf,t0,t1)),snow=inOf(overlapMm(lastFc.snow,t0,t1)),ice=inOf(overlapMm(lastFc.ice,t0,t1));
 const bits=[];
 if(snow>=0.1&&!mixedPrecip(p,rain,snow))bits.push(`<span class="amt snow">❄️ ${fmtSnow(snow)}</span>`);
 else{
  if(rain>=0.01)bits.push(`<span class="amt">${fmtRain(rain)}</span>`);
  if(snow>=0.1)bits.push(`<span class="amt snow">❄️ ${fmtSnow(snow)}</span>`);
 }
 if(ice>0.01)bits.push(`<span class="amt ice">🧊 ${ice<0.1?'<0.1"':ice.toFixed(2)+'"'}</span>`);
 return bits.length?`<div class="amtrow">${bits.join('')}</div>`:'';
}
function precipPhrase(fc,t0,t1){
 if(!fc)return'';
 const rain=inOf(overlapMm(fc.qpf,t0,t1)),snow=inOf(overlapMm(fc.snow,t0,t1)),ice=inOf(overlapMm(fc.ice,t0,t1));
 const bits=[];
 if(rain>=0.01&&!(snow>=0.1&&rain<0.1))bits.push(fmtRain(rain)+' rain');
 if(snow>=0.1)bits.push(fmtSnow(snow)+' snow');
 if(ice>0.01)bits.push((ice<0.1?'<0.1"':ice.toFixed(2)+'"')+' ice');
 if(!bits.length)return'';
 return bits.join(' · ')+' expected';
}
function alertRank(ev){const s=String(ev||'');if(/warning/i.test(s))return 0;if(/watch/i.test(s))return 1;if(/advisory/i.test(s))return 2;if(/statement/i.test(s))return 3;return 4;}
function alertClass(ev){const r=alertRank(ev);return r===0?'warn':r===1?'watch':'adv';}
function untilTxt(p){
 const t=Date.parse(p.ends||p.expires||'');if(!isFinite(t))return'';
 const wd=new Date(t).toLocaleString('en-US',{timeZone:TZ,weekday:'short'});
 const h=+new Date(t).toLocaleString('en-US',{timeZone:TZ,hour:'numeric',hour12:false})%24;
 const m=+new Date(t).toLocaleString('en-US',{timeZone:TZ,minute:'numeric'});
 const clock=(h%12||12)+(m?':'+String(m).padStart(2,'0'):'')+(h<12?' AM':' PM');
 return 'until '+wd+' '+clock;
}
function grabCap(desc,lab){
 const re=new RegExp('\\*\\s*'+lab+'\\.\\.\\.\\s*([\\s\\S]*?)(?=\\n\\s*\\*|$)','i');
 const m=re.exec(String(desc||''));return m?m[1].replace(/\s+/g,' ').trim():'';
}
function briefDesc(desc){
 const what=grabCap(desc,'WHAT'),when=grabCap(desc,'WHEN'),imp=grabCap(desc,'IMPACTS');
 const bits=[what,when,imp].filter(Boolean);
 if(bits.length)return bits;
 const t=String(desc||'').replace(/\s+/g,' ').trim();
 return t?[t.length>280?t.slice(0,277)+'…':t]:[];
}
function briefInstr(s){const t=String(s||'').replace(/\s+/g,' ').trim();if(!t)return'';return t.length>260?t.slice(0,257)+'…':t;}
function nwsHref(p){
 const w=String(p.web||'').trim();
 if(/^https?:\/\//i.test(w))return w.replace(/^http:\/\//i,'https://');
 return 'https://www.weather.gov';
}
function normalizeAlerts(features){
 const seen=new Set(),out=[];
 (features||[]).forEach(f=>{
  const p=f&&f.properties||f;if(!p||!p.event)return;
  const id=String(p.id||f.id||'');
  const key=id||[p.event,p.onset||p.effective||'',p.ends||p.expires||'',p.headline||''].join('|');
  const dup=[p.event,p.onset||'',p.ends||p.expires||'',p.areaDesc||''].join('|');
  if(seen.has(key)||seen.has(dup))return;seen.add(key);seen.add(dup);
  out.push({id,event:p.event,headline:p.headline||p.event,description:p.description||'',instruction:p.instruction||'',
   onset:p.onset||p.effective||'',ends:p.ends||'',expires:p.expires||'',web:p.web||'',area:p.areaDesc||''});
 });
 out.sort((a,b)=>alertRank(a.event)-alertRank(b.event)||Date.parse(a.onset||a.ends||0)-Date.parse(b.onset||b.ends||0)||String(a.event).localeCompare(b.event));
 return out;
}
async function getAlerts(ll){
 try{
  const d=await j(`https://api.weather.gov/alerts/active?point=${ll.lat.toFixed(4)},${ll.lon.toFixed(4)}`);
  return normalizeAlerts(d.features||[]);
 }catch(e){return null;}
}
function renderAlerts(list){
 const el=$('wxalerts');if(!el)return;
 const rows=Array.isArray(list)?list:[];
 if(!rows.length){el.hidden=true;el.innerHTML='';return;}
 el.hidden=false;
 el.innerHTML=rows.map(a=>{
  const until=untilTxt(a),warn=/warning/i.test(a.event);
  const line=(warn?'⚠️ ':'')+a.event+(until?' · '+until:'');
  const desc=briefDesc(a.description).map(t=>`<p>${esc(t)}</p>`).join('');
  const instr=briefInstr(a.instruction);
  const href=nwsHref(a);
  return `<details class="wxal ${alertClass(a.event)}"><summary>${esc(line)}</summary><div class="wxal-body">${a.headline?`<p class="hd">${esc(a.headline)}</p>`:''}${desc}${instr?`<p class="ins">${esc(instr)}</p>`:''}<p class="lnk"><a href="${esc(href)}" target="_blank" rel="noopener">NWS alert details →</a></p></div></details>`;
 }).join('');
}
function renderN12Amt(fc,hours){
 const el=$('n12amt');if(!el)return;
 const n=hours||+(document.querySelector('#n12t button.on')?.dataset.n)||12;
 const txt=precipPhrase(fc||lastFc,Date.now(),Date.now()+n*36e5);
 if(!txt){el.hidden=true;el.textContent='';return;}
 el.hidden=false;el.textContent=txt;
}
window.renderN12Amt=renderN12Amt;
const WDIR={N:0,NNE:22.5,NE:45,ENE:67.5,E:90,ESE:112.5,SE:135,SSE:157.5,S:180,SSW:202.5,SW:225,WSW:247.5,W:270,WNW:292.5,NW:315,NNW:337.5};
const OPP={N:'S',NNE:'SSW',NE:'SW',ENE:'WSW',E:'W',ESE:'WNW',SE:'NW',SSE:'NNW',S:'N',SSW:'NNE',SW:'NE',WSW:'ENE',W:'E',WNW:'ESE',NW:'SE',NNW:'SSE'};
function windBit(p){
 const dir=String(p.windDirection||'').trim(),raw=String(p.windSpeed||'').trim();
 if(!dir&&!raw)return'';
 const sp=raw.replace(/\s+to\s+/gi,'–'),deg=WDIR[dir];
 const arrow=deg==null?'':`<svg class="darr" viewBox="-8 -8 16 16" aria-hidden="true"><g transform="rotate(${(deg+180)%360})"><path d="M0,-6.2 L3.15,2.8 L0,.9 L-3.15,2.8 Z" fill="#e7eef6"/></g></svg>`;
 const tip=dir?`From ${dir}${OPP[dir]?', blowing toward '+OPP[dir]:''}${raw?', '+raw:''}. Arrow points downwind.`:raw;
 return `<div class="wd" title="${esc(tip)}">${arrow}<span>${esc([dir,sp].filter(Boolean).join(' '))}</span></div>`;
}
async function getFc(){
 const w=window.WX,ll=w&&w.lat!=null&&w.lon!=null?{lat:+w.lat,lon:+w.lon}:window.LKPL||DEF,pt=await j(`https://api.weather.gov/points/${ll.lat.toFixed(4)},${ll.lon.toFixed(4)}`);
 const alertsP=getAlerts(ll);
 const [d,h,g]=await Promise.all([j(pt.properties.forecast),j(pt.properties.forecastHourly),
  pt.properties.forecastGridData?j(pt.properties.forecastGridData).catch(()=>null):Promise.resolve(null)]);
 const alerts=await alertsP;
 const sk=skyHours(g),gu=gridHours(g,'windGust'),gk=String(g?.properties?.windGust?.uom||'km_h');
 const wsR=gridHours(g,'windSpeed'),wsU=String(g?.properties?.windSpeed?.uom||gk);
 const wdR=gridHours(g,'windDirection');
 const wcU=String(g?.properties?.windChill?.uom||'degC'),wcR=gridHours(g,'windChill');
 const mphOf=(v,u)=>v==null||!isFinite(+v)?null:/km_h/.test(u)?+v*0.621371:/m_s/.test(u)?+v*2.23694:/kt/.test(u)?+v*1.15078:+v;
 const toMph=v=>mphOf(v,gk);
 const chillF=v=>v==null||!isFinite(+v)?null:Math.round(/degF/.test(wcU)?+v:+v*9/5+32);
 const hourly=h.properties.periods.slice(0,168).map(p=>{const t=Date.parse(p.startTime),v=sk[t];return Object.assign(p,{sky:v==null?null:v,gust:toMph(gu[t]??null),chill:chillF(wcR[t])});});
 const gtU=String(g?.properties?.temperature?.uom||'degC'),gtR=gridHours(g,'temperature'),gridT={};for(const k in gtR)if(gtR[k]!=null)gridT[k]=Math.round(/degF/.test(gtU)?gtR[k]:gtR[k]*9/5+32);
 const by={},put=(t,fields)=>{if(!isFinite(t))return;const o=by[t]||(by[t]={t});for(const k in fields){const v=fields[k];if(v!=null&&isFinite(+v))o[k]=+v;}};
 for(const k in gridT)put(+k,{tf:gridT[k]});
 for(const k in wsR)put(+k,{ws:mphOf(wsR[k],wsU)});
 for(const k in gu)put(+k,{wg:mphOf(gu[k],gk)});
 hourly.forEach(p=>{const t=Date.parse(p.startTime),m=String(p.windSpeed||'').match(/\d+/g),sp=m?Math.max(...m.map(Number)):null;
  put(t,{tf:p.temperature,ws:sp,wg:p.gust});});
 const qpf=qpfBlocks(g),snow=amtBlocks(g,'snowfallAmount'),ice=amtBlocks(g,'iceAccumulation');
 const toMphGrid=(v,u)=>v==null||!isFinite(+v)?null:/km_h/.test(u)?+v*0.621371:/m_s/.test(u)?+v*2.23694:/kt/.test(u)?+v*1.15078:+v;
 const windGrid={speed:{},gust:{},dir:{}};
 for(const k in wsR)windGrid.speed[k]=toMphGrid(wsR[k],wsU);
 for(const k in gu)windGrid.gust[k]=toMphGrid(gu[k],gk);
 for(const k in wdR)if(wdR[k]!=null&&isFinite(+wdR[k]))windGrid.dir[k]=+wdR[k];
 return{at:Date.now(),daily:d.properties.periods,hourly,gridT,hasSky:!!g&&Object.keys(sk).length>0,qpf,snow,ice,alerts,windGrid,snap:{hours:Object.values(by),qpf}};
}
function part(p,lbl){if(!p)return`<div class="pt"><div class="pl">${lbl}</div><div class="t">—</div></div>`;
 const pp=p.probabilityOfPrecipitation?.value||0;
 return`<div class="pt"><div class="pl">${esc(p.name)}</div><div class="i">${icon(p.shortForecast,!p.isDaytime)}</div>
  <div class="hl${p.isDaytime?'':' lo'}">${p.temperature}°</div><div class="pp">💧 ${pp}%</div>${amtBit(p)}${windBit(p)}<div class="t">${esc(p.shortForecast)}</div></div>`;}
function days(per){
 const out=[];let i=0;
 while(i<per.length){const p=per[i];
  if(p.isDaytime){const n=per[i+1]&&!per[i+1].isDaytime?per[i+1]:null;out.push({day:p,night:n});i+=n?2:1;}
  else{out.push({day:null,night:p});i++;}}
 return out.map((o,k)=>{const m=o.day||o.night,d=new Date(m.startTime);
  const name=k===0?'Today':d.toLocaleString('en-US',{timeZone:'America/New_York',weekday:'short',month:'short',day:'numeric'});
  return`<div class="day"><div class="n">${esc(name)}</div><div class="dn">${part(o.day,'Day')}${part(o.night,'Night')}</div></div>`;}).join('');}
const pill=(x,y,t,fill,fs,anc,fw)=>{const w=String(t).length*fs*0.6+6,h=fs+4,x0=anc==='end'?x-w+3:anc==='start'?x-3:x-w/2;return`<rect x="${x0.toFixed(1)}" y="${(y-fs*0.82-2).toFixed(1)}" width="${w.toFixed(1)}" height="${h}" rx="3.5" fill="#0b3d5c" fill-opacity=".88"/><text x="${x}" y="${y}" fill="${fill}" font-size="${fs}" font-weight="${fw||700}" text-anchor="${anc||'middle'}">${t}</text>`;};
let lastFc=null;
function chart(hr){
 const A=window.LPAxis;if(!A||!hr||!hr.length)return'';
 const {W,H,T,B,L,R}=A,rg=A.range(),x=t=>A.x(t,rg),yb=H-B,ph=yb-T;
 const tOf=h=>Date.parse(h.startTime),endOf=h=>h.endTime?Date.parse(h.endTime):tOf(h)+36e5;
 const fhr=hr.filter(h=>{const t=tOf(h);return isFinite(t)&&endOf(h)>rg.now&&t<rg.t1+36e5;});
 const obs=(window.LPTempObs||[]).filter(o=>o&&o.t>=rg.t0-6e4&&o.t<=rg.now+6e4&&o.v!=null&&isFinite(o.v));
 const pastFc=(window.LPFcHist?LPFcHist.between(rg.t0,rg.now):[]).filter(h=>h.tf!=null&&isFinite(h.tf)&&h.t>=rg.t0);
 const ts=fhr.map(h=>h.temperature).filter(v=>v!=null&&isFinite(v)).concat(obs.map(o=>o.v),pastFc.map(h=>h.tf));
 if(!ts.length)return'<div class="nod">No temperature data</div>';
 const mn=Math.min(Math.floor(Math.min(...ts)/5)*5-2,28),mx=Math.max(Math.ceil(Math.max(...ts)/5)*5+2,36);
 const y=t=>T+(mx-t)*ph/(mx-mn),xf=t=>x(Math.max(t,rg.now)),xm=t=>x(Math.min(t,rg.now));
 let s=A.back(rg);
 const step=(mx-mn)>52?10:5;
 for(let t=Math.ceil(mn/step)*step;t<=mx;t+=step)s+=`<line x1="${L}" x2="${W-R}" y1="${y(t)}" y2="${y(t)}" stroke="#ffffff22"/><text x="${L-4}" y="${y(t)+3}" fill="#ffffffaa" font-size="9" text-anchor="end">${t}</text>`;
 s+=A.grid(rg);
 const y32=y(32);
 if(y32>T&&y32<yb)s+=`<rect x="${L}" y="${y32}" width="${W-L-R}" height="${yb-y32}" fill="rgba(127,216,255,0.12)"/>`;
 // cloud, then rain — same stacking as before, forecast hours only
 if(fhr.some(h=>h.sky!=null)){let seg=[];const flush=()=>{
  if(seg.length){const pts=seg.map(h=>`${xf(tOf(h)).toFixed(1)},${(yb-h.sky/100*ph).toFixed(1)}`);
   const x0=+pts[0].split(',')[0],x1=+pts[pts.length-1].split(',')[0];
   if(x1-x0>0.5)s+=`<polygon points="${x0},${yb} ${pts.join(' ')} ${x1},${yb}" fill="rgba(160,140,200,0.25)"/><polyline points="${pts.join(' ')}" fill="none" stroke="#8f78d0" stroke-width="1.5" stroke-dasharray="4 3"/>`;}
  seg=[];};
  fhr.forEach(h=>h.sky==null?flush():seg.push(h));flush();}
 fhr.forEach(h=>{const p=h.probabilityOfPrecipitation?.value||0;if(!p)return;const t=tOf(h),e=endOf(h);if(e<=rg.now||t>=rg.t1)return;
  const x0=xf(t),x1=x(Math.min(e,rg.t1));if(x1-x0<0.4)return;const bh=p/100*ph;
  s+=`<rect x="${x0.toFixed(1)}" y="${(yb-bh).toFixed(1)}" width="${(x1-x0).toFixed(1)}" height="${bh.toFixed(1)}" fill="#2b7bd6"/>`;});
 if(y32>T&&y32<yb)s+=`<line x1="${L}" x2="${W-R}" y1="${y32}" y2="${y32}" stroke="#7fd8ff" stroke-width="1.2" stroke-dasharray="6 3"/>`+pill(Math.min(W-R-36,L+4),y32+11,'32°F','#7fd8ff',9,'start');
 [0,50,100].forEach(p=>s+=`<text x="${W-R+3}" y="${yb-p/100*ph+3}" fill="#ffffff88" font-size="8">${p}%</text>`);
 const fpts=fhr.filter(h=>h.temperature!=null&&isFinite(h.temperature));
 if(fpts.length){
  const pts=fpts.map(h=>`${xf(tOf(h)).toFixed(1)},${y(h.temperature).toFixed(1)}`).join(' ');
  const x0=xf(tOf(fpts[0])),x1=xf(tOf(fpts[fpts.length-1]));
  s+=`<polygon points="${x0},${yb} ${pts} ${x1},${yb}" fill="url(#tgf)"/><polyline points="${pts}" fill="none" stroke="#ffd166" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const vals=fpts.map(h=>h.temperature),iM=vals.indexOf(Math.max(...vals)),im=vals.indexOf(Math.min(...vals));
  [[iM,-7],[im,13]].forEach(([i,dy])=>{const h=fpts[i],xx=xf(tOf(h));let yy=y(h.temperature)+dy;
   if(yy>yb-4)yy=yb-4;if(yy<T+10)yy=T+10;
   const anc=xx>W-R-18?'end':xx<L+18?'start':'middle';
   s+=`<text x="${xx.toFixed(1)}" y="${yy.toFixed(1)}" fill="#ffd166" font-size="10" font-weight="700" text-anchor="${anc}">${h.temperature}°</text>`;});
 }
 let gold='';
 if(pastFc.length){
  const line=pastFc.map(h=>({t:h.t,v:h.tf}));
  const cur=pastFc.filter(h=>h.t<=rg.now&&h.t+36e5>rg.now).pop();
  const hold=cur?cur.tf:(fpts.length?fpts[0].temperature:null);
  if(hold!=null&&isFinite(hold)&&(!line.length||rg.now-line[line.length-1].t>60e3))line.push({t:rg.now,v:hold});
  if(line.length>1){const pts=line.map(p=>`${x(Math.min(p.t,rg.now)).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
   gold=`<polyline points="${pts}" fill="none" stroke="#083044" stroke-width="4" stroke-dasharray="5 3" stroke-linejoin="round" stroke-linecap="round"/><polyline points="${pts}" fill="none" stroke="#ffd166" stroke-width="2.3" stroke-dasharray="5 3" stroke-linejoin="round" stroke-linecap="round"/>`;}
 }
 if(obs.length>1){
  const pts=obs.map(o=>`${xm(o.t).toFixed(1)},${y(o.v).toFixed(1)}`).join(' ');
  const x0=xm(obs[0].t),x1=xm(obs[obs.length-1].t);
  s+=`<polygon points="${x0},${yb} ${pts} ${x1},${yb}" fill="url(#tgm)"/>`;
  s+=`<polyline points="${pts}" fill="none" stroke="#083044" stroke-width="4.2" stroke-linejoin="round" stroke-opacity=".75"/>`;
  s+=`<polyline points="${pts}" fill="none" stroke="#5ff2ff" stroke-width="2.15" stroke-linejoin="round" stroke-linecap="round"/>`;
 }
 s+=gold;
 if(obs.length>1){
  const lo=obs[obs.length-1],xx=xm(lo.t),yy=y(lo.v);
  s+=`<circle cx="${xx.toFixed(1)}" cy="${yy.toFixed(1)}" r="2.8" fill="#5ff2ff" stroke="#083044" stroke-width="1"/>`;
  const below=yy+18<yb-2;
  s+=pill(xx-3,below?yy+16:yy-8,Math.round(lo.v)+'°','#5ff2ff',9,'end');
 }
 s+=A.front(rg);
 const aria='Temperature, precipitation and cloud on a shared clock from 24 hours ago through the NWS forecast. Cyan is measured at '+PLACE+', gold is the NWS forecast, including earlier hours left of now, and the dashed line is now.';
 return `<svg class="axis" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMinYMin meet" role="img" aria-label="${aria}"><defs><linearGradient id="tgf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd16655"/><stop offset="1" stop-color="#ffd16600"/></linearGradient><linearGradient id="tgm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5ff2ff40"/><stop offset="1" stop-color="#5ff2ff00"/></linearGradient></defs>${s}</svg>`;}
function legend(fc){const obs=(window.LPTempObs||[]).length;
 return `<div class="lg">${obs?'<span><i class="ob"></i>Measured °F</span>':''}<span><i class="tp"></i>Forecast °F</span><span><i class="fz"></i>Freezing</span><span><i class="rn"></i>Precip %</span>${fc.hasSky?'<span><i class="cd"></i>Cloud %</span>':''}</div>`;}
function precipMm(t0,t1){
 const pts=(window.LPPrecipObs||[]).filter(o=>o&&o.v!=null&&isFinite(o.v)&&o.t>=t0-36e5&&o.t<=t1+6e4).sort((a,b)=>a.t-b.t);
 if(pts.length<2)return null;
 let mm=0,prev=null,saw=false;
 for(const p of pts){
  if(p.t<t0){prev=p;continue;}
  if(p.t>t1)break;
  saw=true;
  if(prev){const d=p.v-prev.v;mm+=d>=-0.05?Math.max(0,d):Math.max(0,p.v);}
  prev=p;
 }
 return saw?mm:null;
}
function chartMiss(){
 const A=window.LPAxis;if(!A||!window.LPFcHist)return'';
 const rg=A.range(),hours=LPFcHist.between(rg.t0,rg.now),obs=window.LPTempObs||[],errs=[];
 hours.forEach(h=>{
  if(h.tf==null||!isFinite(h.tf))return;
  const xs=obs.filter(o=>o.t>=h.t&&o.t<h.t+36e5&&o.t<=rg.now+6e4&&o.v!=null&&isFinite(o.v));
  if(xs.length<3)return;
  errs.push(Math.abs(h.tf-xs.reduce((a,o)=>a+o.v,0)/xs.length));
 });
 const parts=[];
 if(errs.length>=3)parts.push('Avg miss '+Math.round(errs.reduce((a,b)=>a+b,0)/errs.length)+'°F');
 const rain=[];
 LPFcHist.qpf().forEach(b=>{
  const end=b.t+b.hrs*36e5;
  if(b.t<rg.t0||end>rg.now+6e4)return;
  const mm=precipMm(b.t,end);
  if(mm==null)return;
  rain.push(Math.abs(b.mm-mm)/25.4);
 });
 if(rain.length){const e=rain.reduce((a,b)=>a+b,0)/rain.length;parts.push('rain ±'+(e>=1?e.toFixed(1):e.toFixed(2))+' in');}
 return parts.join(' · ');
}
function hourLabel(t){return new Date(t).toLocaleString('en-US',{timeZone:TZ,weekday:'short',hour:'numeric'});}
function hourEnd(hs){return hs+36e5;}
function measuredTemp(hs){
 const he=hourEnd(hs),xs=(window.LPTempObs||[]).filter(o=>o&&o.t>=hs&&o.t<he&&o.v!=null&&isFinite(o.v));
 if(!xs.length)return null;
 return xs.reduce((a,o)=>a+o.v,0)/xs.length;
}
function forecastHour(hs){
 const hr=(lastFc&&lastFc.hourly)||[];
 let best=null,bd=1e15;
 hr.forEach(h=>{
  const t=Date.parse(h.startTime);if(!isFinite(t))return;
  const d=Math.abs(t-hs);if(d<bd){bd=d;best=h;}
 });
 return bd<=36e5?best:null;
}
function hourAmtTxt(hs){
 if(!lastFc)return'';
 const t0=hs,t1=hourEnd(hs);
 const qpf=inOf(overlapMm(lastFc.qpf,t0,t1)),snow=inOf(overlapMm(lastFc.snow,t0,t1)),ice=inOf(overlapMm(lastFc.ice,t0,t1));
 const sl=splitRainSnow(qpf,snow);
 const now=window.LPAxis?LPAxis.range().now:Date.now();
 const soFar=t1>now?precipTotals(lastFc,now,Math.max(t1,now)):{rain:0,snow:0};
 const bits=[];
 if(sl.rain>=0.01){
  bits.push((fmtRain(sl.rain)||'<0.1"')+' this hour');
  if(soFar.rain>=0.01)bits.push((fmtRain(soFar.rain)||'<0.1"')+' so far');
 }
 const ground=snowHourRead('forecast',hs,lastFc,now);
 if(ground)bits.push(ground);
 else if(snow>=0.05){
  bits.push('❄️ '+(fmtSnow(snow)||'<0.1"')+' this hour');
  if(soFar.snow>=0.1)bits.push((fmtSnowIn(soFar.snow)||fmtSnow(soFar.snow))+' so far');
 }
 if(ice>0.01)bits.push((ice<0.1?'<0.1"':ice.toFixed(2)+'"')+' ice');
 return bits.join(' · ');
}
function hourPrecipType(hs,h){
 let rain=0,snow=0;
 if(lastFc){
  const t0=hs,t1=hourEnd(hs);
  const qpf=inOf(overlapMm(lastFc.qpf,t0,t1));
  snow=inOf(overlapMm(lastFc.snow,t0,t1));
  rain=splitRainSnow(qpf,snow).rain;
  if(rain<0.01)rain=0;
 }
 return precipType({snow,rain,temp:h&&h.temperature,shortForecast:h&&h.shortForecast});
}
function tempReadHTML(hour){
 const kind=hour.kind==='measured'?'measured':'forecast';
 const label=hourLabel(hour.t);
 if(kind==='measured'){
  const tf=measuredTemp(hour.t);
  const bits=tf==null?[]:[`<span>${Math.round(tf)}°</span>`];
  const ground=snowHourRead('measured',hour.t,lastFc,window.LPAxis?LPAxis.range().now:Date.now());
  if(ground)bits.push(`<span>${ground}</span>`);
  if(!bits.length)bits.push('<span>—</span>');
  return `<span class="ln"><b>${label}</b><span class="k">${kind}</span></span><span class="ln">${bits.join('')}</span>`;
 }
 const h=forecastHour(hour.t);
 const tf=h&&h.temperature!=null&&isFinite(h.temperature)?Math.round(h.temperature)+'°':null;
 const pop=h&&h.probabilityOfPrecipitation&&h.probabilityOfPrecipitation.value!=null?h.probabilityOfPrecipitation.value:null;
 const cloud=h&&h.sky!=null&&isFinite(h.sky)?Math.round(h.sky):null;
 const amt=hourAmtTxt(hour.t);
 const bits=[];
 if(tf!=null)bits.push(`<span>${tf}</span>`);
 if(pop!=null)bits.push(`<span>${pop}% ${hourPrecipType(hour.t,h)}</span>`);
 if(cloud!=null)bits.push(`<span>${cloud}% cloud</span>`);
 if(amt)bits.push(`<span>${amt}</span>`);
 if(!bits.length)bits.push('<span>—</span>');
 return `<span class="ln"><b>${label}</b><span class="k">${kind}</span></span><span class="ln">${bits.join('')}</span>`;
}
function ensureTempChart(){
 if($('tinspect'))return;
 const hint=(window.LPScrub&&LPScrub.HINT)||'Drag sideways or hover for an hour.';
 $('chart').innerHTML='<div class="winspect" id="tinspect"><div id="tsvg"></div><div class="wcross" id="tcross" hidden></div></div><div class="wread" id="tread" role="status">'+hint+'</div><div id="tlg"></div><div class="acc" id="tacc"></div>';
 if(window.LPScrub){
  LPScrub.register('temp',{
   svg(){return $('tsvg')&&$('tsvg').querySelector('svg');},
   box(){return $('tinspect');},
   cross(){return $('tcross');},
   read(){return $('tread');},
   html:tempReadHTML
  });
  LPScrub.bind($('tinspect'));
 }
}
function drawChart(fc){
 const el=$('chart');if(!el||!fc)return;
 const html=chart(fc.hourly),hint=chartMiss();
 if(!html||html.indexOf('<svg')<0){el.innerHTML=html||'<div class="nod">No temperature data</div>';drawPrecip(fc);return;}
 ensureTempChart();
 $('tsvg').innerHTML=html;
 $('tlg').innerHTML=legend(fc);
 const acc=$('tacc');if(acc)acc.textContent=hint||'';
 drawPrecip(fc);
 if(window.LPScrub)LPScrub.restore();
}
function niceMax(v,floor,step){
 const m=Math.max(floor,v||0);
 return Math.ceil(m/step-1e-9)*step;
}
function precipReadHTML(hour){
 const label=hourLabel(hour.t);
 const now=window.LPAxis?LPAxis.range().now:Date.now();
 const ground=snowHourRead(hour.kind,hour.t,lastFc,now);
 if(hour.kind!=='forecast'){
  const txt=ground||'forecast amounts start at now';
  return `<span class="ln"><b>${label}</b><span class="k">measured</span></span><span class="ln"><span>${txt}</span></span>`;
 }
 const amt=hourAmtTxt(hour.t);
 const txt=ground||amt||'no rain or snow';
 return `<span class="ln"><b>${label}</b><span class="k">forecast</span></span><span class="ln"><span>${txt}</span></span>`;
}
function ensurePrecip(){
 const chartEl=$('chart');if(!chartEl)return null;
 let el=$('pchart');
 if(!el){
  el=document.createElement('div');
  el.id='pchart';el.className='pstrip';
  chartEl.after(el);
 }
 return el;
}
function precipChartSVG(fc,rg,bars,rainMax,snowMax,cum,storm,ground){
 const A=window.LPAxis,W=A.W,L=A.L,R=A.R;
 const tall=storm||!!ground;
 const Hs=tall?156:78,Ts=tall?22:16,Bs=tall?14:10,yb=Hs-Bs,ph=yb-Ts;
 const x=t=>A.x(t,rg),xn=x(rg.now);
 const ys=v=>yb-Math.max(0,v)/snowMax*ph;
 const barMax=ground&&ground.barMax?ground.barMax:snowMax;
 const barPh=ground?ph*0.34:ph;
 let s=`<rect class="plotbox" x="${L}" y="${Ts}" width="${W-L-R}" height="${ph}" fill="none"/>`;
 s+=`<rect class="pastshade" x="${L}" y="${Ts}" width="${Math.max(0,xn-L).toFixed(1)}" height="${ph}" fill="rgba(255,255,255,0.10)"/>`;
 s+=A.grid(rg).replace(new RegExp(`y1="${A.T}" y2="${A.H-A.B}"`,'g'),`y1="${Ts}" y2="${yb}"`);
 s+=`<text x="${L-4}" y="${Ts-4}" fill="#9fd3ff" font-size="${tall?9:8}" text-anchor="end">${rainMax.toFixed(2)}"</text>`;
 s+=`<text x="${W-R+3}" y="${Ts-4}" fill="#e8f4ff" font-size="${tall?9:8}">${snowMax.toFixed(1)}"</text>`;
 s+=`<text x="${L-4}" y="${yb+1}" fill="#9fd3ff" font-size="7" text-anchor="end">rain</text>`;
 s+=`<text x="${W-R+3}" y="${yb+1}" fill="#e8f4ff" font-size="7">snow</text>`;
 bars.forEach(b=>{
  const x0=x(Math.max(b.t0,rg.now)),x1=x(Math.min(b.t1,rg.t1));
  const w=x1-x0;if(w<0.4)return;
  const both=b.rain>=0.01&&b.snow>=0.1,gap=both?Math.min(1.1,w*0.12):0;
  const rw=both?(w-gap)/2:w;
  if(b.rain>=0.01){
   const bh=Math.max(2.4,b.rain/rainMax*(ground?barPh:ph));
   s+=`<rect class="prbar" x="${x0.toFixed(1)}" y="${(yb-bh).toFixed(1)}" width="${rw.toFixed(1)}" height="${bh.toFixed(1)}" fill="#2b7bd6"/>`;
  }
  if(b.snow>=0.1){
   const bh=Math.max(2.4,b.snow/barMax*barPh),sx=both?x0+rw+gap:x0;
   s+=`<rect class="psbar" x="${sx.toFixed(1)}" y="${(yb-bh).toFixed(1)}" width="${rw.toFixed(1)}" height="${bh.toFixed(1)}" fill="#e8f4ff" fill-opacity="${cum&&(ground||cum.total>=0.1)?0.55:1}"/>`;
  }
 });
 if(ground){
  const obs=(ground.obs||[]).filter(p=>p&&p.v!=null&&isFinite(p.v)&&p.t>=rg.t0-36e5&&p.t<=rg.now+6e4);
  const past=obs.slice();
  if(ground.depth!=null&&isFinite(ground.depth)){
   if(!past.length||rg.now-past[past.length-1].t>60e3)past.push({t:rg.now,v:ground.depth});
   else past[past.length-1]={t:rg.now,v:ground.depth};
   if(past.length===1)past.unshift({t:rg.t0,v:past[0].v});
  }
  if(past.length>1){
   const line=past.map(p=>`${x(Math.min(p.t,rg.now)).toFixed(1)},${ys(p.v).toFixed(1)}`);
   s+=`<polyline class="psdepth" points="${line.join(' ')}" fill="none" stroke="#5ff2ff" stroke-width="${tall?2.4:2}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
 }
 const showCum=cum&&cum.pts&&cum.pts.length>1&&(ground?cum.total>=0.1:cum.total>=0.1);
 if(showCum){
  const vis=cum.pts.filter(p=>p.t>=rg.now-1&&p.t<=rg.t1+1);
  if(vis.length>1){
   const line=vis.map(p=>`${x(p.t).toFixed(1)},${ys(p.v).toFixed(1)}`);
   const x0=x(vis[0].t),x1=x(vis[vis.length-1].t);
   s+=`<polygon class="pcarea" points="${x0.toFixed(1)},${yb} ${line.join(' ')} ${x1.toFixed(1)},${yb}" fill="rgba(232,244,255,0.22)"/>`;
   s+=`<polyline class="pcline" points="${line.join(' ')}" fill="none" stroke="#ffffff" stroke-width="${tall?2.6:2}" stroke-linejoin="round" stroke-linecap="round"/>`;
   let end=vis[vis.length-1];
   for(const p of vis){if(p.v>=cum.total-1e-6){end=p;break;}}
   const lab=ground?(fmtDepthIn(cum.total)||fmtSnowIn(cum.total)):(fmtSnowIn(cum.total)||fmtSnow(cum.total));
   const xx=Math.min(W-R-4,Math.max(L+10,x(end.t)));
   let yy=ys(end.v)-(tall?10:7);if(yy<Ts+14)yy=Math.min(yb-4,ys(end.v)+16);
   const anc=xx>W-R-28?'end':xx<L+28?'start':'middle';
   s+=`<text class="pctot" x="${xx.toFixed(1)}" y="${yy.toFixed(1)}" fill="#fff" font-size="${tall?16:12}" font-weight="800" text-anchor="${anc}">${lab}</text>`;
  }
 }
 s+=`<line x1="${L}" x2="${W-R}" y1="${yb}" y2="${yb}" stroke="#ffffff3a" stroke-width="1"/>`;
 s+=`<line class="nowline" x1="${xn.toFixed(1)}" x2="${xn.toFixed(1)}" y1="2" y2="${yb}" stroke="#f4f8ff" stroke-width="1.25" stroke-dasharray="3 2.5"/>`;
 const aria=ground
  ?'Snow on the ground and forecast precipitation on the same clock as the temperature chart. The cyan line is measured snow depth. The white line starts at the current depth and adds forecast new snow. White bars are new snow. Blue bars are rain.'
  :'Forecast precipitation amounts on the same clock as the temperature chart. Blue bars are rain in inches of water. White bars are snow in inches of snow depth. The white line is the running snow total.';
 return `<svg class="axis" viewBox="0 0 ${W} ${Hs}" preserveAspectRatio="xMinYMin meet" role="img" aria-label="${aria}">${s}</svg>`;
}
function dayTotalHTML(rows,rg){
 const A=window.LPAxis;if(!A||!rows||!rows.length)return'';
 const placed=[];
 rows.forEach(r=>{
  const xx=A.x(Math.min(rg.t1,Math.max(rg.now,r.mid)),rg);
  const w=Math.max(28,String(r.label).length*5.4);
  let row=0;
  while(placed.some(p=>p.row===row&&Math.abs(p.xx-xx)<(p.w+w)/2+4))row++;
  placed.push({xx,w,row,label:r.label});
 });
 const maxRow=placed.reduce((m,p)=>Math.max(m,p.row),0);
 dayTotalHTML.rows=maxRow+1;
 return placed.map(p=>{
  const pct=(p.xx/A.W*100).toFixed(2);
  const top=p.row*14;
  return `<span style="left:${pct}%;top:${top}px">${p.label}</span>`;
 }).join('');
}
function renderSnowBanner(fc){
 const el=$('snowban');if(!el)return;
 const model=snowBannerModel(fc||lastFc,window.LPAxis?LPAxis.range().now:Date.now());
 if(!model){el.hidden=true;el.innerHTML='';el.removeAttribute('aria-label');return;}
 el.hidden=false;
 el.innerHTML=`<span class="sbn">${model.amount}</span>`+
  (model.window?`<span class="sbw">${esc(model.window)}</span>`:'')+
  (model.heaviest?`<span class="sbh">${esc(model.heaviest)}</span>`:'')+
  (model.extra?`<span class="sb2">${esc(model.extra)}</span>`:'');
 el.setAttribute('aria-label',model.amount+(model.window?', '+model.window:'')+'. Show snow chart.');
}
window.renderSnowBanner=renderSnowBanner;
function bindSnowBanner(){
 const el=$('snowban');if(!el||el.dataset.bound)return;
 el.dataset.bound='1';
 el.addEventListener('click',()=>{
  const dest=$('pchart')||$('outlook');
  if(dest)dest.scrollIntoView({behavior:'smooth',block:'center'});
 });
}
function ensurePrecipInspect(){
 if($('pinspect'))return;
 const hint=(window.LPScrub&&LPScrub.HINT)||'Drag sideways or hover for an hour.';
 const how=snowDepthStation()
  ?'<p>Snow depth comes from NWS\'s snow-to-liquid ratio (~10:1 typical). The depth is measured at '+esc(PLACE)+', and new snow settles, so the projected depth is an upper estimate.</p>'
  :'<p>Snow depth comes from NWS\'s snow-to-liquid ratio (~10:1 typical).</p>';
 $('pchart').innerHTML='<div class="phd" id="ptot"></div><div class="winspect" id="pinspect"><div id="psvg"></div><div class="wcross" id="pcross" hidden></div></div><div class="pdays" id="pdays"></div><div class="wread pread" id="pread" role="status">'+hint+'</div><div class="lg" id="plg"></div><details class="phow"><summary>How this works</summary>'+how+'</details>';
 if(window.LPScrub){
  LPScrub.register('precip',{
   svg(){return $('psvg')&&$('psvg').querySelector('svg');},
   box(){return $('pinspect');},
   cross(){return $('pcross');},
   read(){return $('pread');},
   html:precipReadHTML
  });
  LPScrub.bind($('pinspect'));
 }
}
function drawPrecip(fc){
 const el=ensurePrecip();if(!el||!fc)return;
 const A=window.LPAxis;if(!A){el.innerHTML='';return;}
 const rg=A.range();
 const totEnd=rg.mode==='48h'?rg.now+24*36e5:rg.t1;
 const tot=precipTotals(fc,rg.now,totEnd);
 const bars=precipBars(fc,rg);
 const depth=snowDepthNow();
 const groundOn=depth!=null&&depth>=0.1;
 if(!(tot.rain>=0.01)&&!(tot.snow>=0.1)&&!bars.length&&!groundOn){
  el.classList.remove('storm');
  el.classList.remove('ground');
  el.innerHTML='<div class="pnone">No rain or snow forecast</div>';
  return;
 }
 const rainMax=niceMax(Math.max(0,...bars.map(b=>b.rain),tot.rain),0.25,0.05);
 const added=snowCumulative(fc,rg.now,totEnd);
 const cum=groundOn?snowDepthCumulative(fc,rg.now,totEnd,depth):added;
 const obs=((window.LPSnowDepthObs||[]).filter(p=>p&&p.v!=null&&isFinite(p.v)&&p.t>=rg.t0-36e5&&p.t<=rg.now+6e4));
 const depthPeak=Math.max(depth||0,cum.total||0,...obs.map(p=>p.v));
 const snowMax=groundOn
  ?niceMax(depthPeak,2,depthPeak>8?2:0.5)
  :niceMax(Math.max(0,...bars.map(b=>b.snow),tot.snow,cum.total),2,0.5);
 const barMax=niceMax(Math.max(0,...bars.map(b=>b.snow),tot.snow),0.5,0.1);
 const storm=tot.snow>=SNOW_BANNER;
 const label=rg.mode==='48h'?'Next 24 h':'8 day';
 const span=rg.mode==='48h'?'24 h':'8 days';
 ensurePrecipInspect();
 el.classList.toggle('storm',storm);
 el.classList.toggle('ground',groundOn);
 if(groundOn){
  $('ptot').textContent=snowGroundHeader(depth,tot.snow,tot.rain,span);
 }else if(storm){
  let hd='Snow next '+span+': '+(fmtSnowIn(tot.snow)||fmtSnow(tot.snow));
  if(tot.rain>=0.01)hd+=' · '+(fmtRain(tot.rain)||'<0.1"')+' rain';
  $('ptot').textContent=hd;
 }else $('ptot').textContent=fmtPrecipTotals(tot.rain,tot.snow,label)||'Precipitation amounts';
 const ground=groundOn?{depth,obs,barMax}:null;
 $('psvg').innerHTML=precipChartSVG(fc,rg,bars,rainMax,snowMax,cum,storm,ground);
 const days=$('pdays');
 if(days){
  const rows=tot.snow>=SNOW_DAY?(rg.mode==='48h'?snowHalfTotals(fc,rg.now):snowDayTotals(fc,rg.now,totEnd)):[];
  days.innerHTML=dayTotalHTML(rows,rg);
  days.classList.toggle('two',(dayTotalHTML.rows||1)>1);
  days.hidden=!rows.length;
 }
 const snowLeg=groundOn
  ?'<span><i class="sd"></i>Snow on ground</span>'
  :(cum.total>=0.1?'<span><i class="pc"></i>Snow total</span>':'');
 $('plg').innerHTML='<span><i class="pr"></i>Rain, inches of water</span><span><i class="ps"></i>Snow, inches of snow</span>'+snowLeg;
 if(window.LPScrub)LPScrub.restore();
}
window.redrawForecastChart=function(){if(lastFc){drawChart(lastFc);renderSnowBanner(lastFc);}};
function render(fc,stale){lastFc=fc;window.LPForecast=fc;try{window.renderSummary&&renderSummary(fc);}catch(e){}
 window.renderNext12&&renderNext12(fc.hourly,fc.gridT);
 renderN12Amt(fc);
 renderAlerts(fc.alerts);
 bindSnowBanner();
 renderSnowBanner(fc);
 if(window.LPAxis){if(fc.hourly&&fc.hourly.length)LPAxis.setForecastEnd(Date.parse(fc.hourly[fc.hourly.length-1].startTime));LPAxis.syncNow();}
 window.renderWindFc&&renderWindFc(fc.hourly);
 $('days').innerHTML=days(fc.daily);drawChart(fc);
 $('ftime').textContent='Forecast updated '+new Date(fc.at).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'})+' ET'+(stale?' (saved copy)':'');}
let busy=false;
window.loadForecast=async function(force){
 let c=null;try{c=JSON.parse(localStorage.getItem(KEY));}catch{}
 if(c)render(c,false);if(busy||(!force&&c&&Date.now()-c.at<TTL))return;busy=true;
 try{let fc,err;for(let k=0;k<2&&!fc;k++){try{fc=await getFc();}catch(e){err=e;await new Promise(r=>setTimeout(r,1500));}}
  if(!fc)throw err;if(fc.snap){remember(fc.snap);delete fc.snap;}
  if(fc.alerts==null)fc.alerts=(c&&Array.isArray(c.alerts))?c.alerts:[];
  localStorage.setItem(KEY,JSON.stringify(fc));render(fc);$('ferr').textContent='';}
 catch(e){$('ferr').textContent='Forecast unavailable ('+e.message+')'+(c?' — showing last saved forecast.':'');if(c)render(c,true);}
 finally{busy=false;}};
async function loadSnowDepth(){
 if(!snowDepthStation())return;
 try{
  const STN=(window.WX&&WX.station)||'lkpl';
  const start=new Date(Date.now()-25*36e5).toISOString().replace('Z','');
  const r=await fetch('https://api.nysmesonet.org/data/dynserv/timeseries2',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({dataset:'nysm',variables:['snow_depth'],start,end:'latest',stations:[STN]})});
  if(!r.ok)throw new Error('HTTP '+r.status);
  const j=(await r.json()).response,tm=j.coords.time.data,dv=j.data_vars,raw=dv.snow_depth;
  const sc=raw&&raw.attrs&&raw.attrs.scale_factor!=null?+raw.attrs.scale_factor:0.01;
  const series=raw&&raw.data&&Array.isArray(raw.data[0])?raw.data[0]:(raw&&raw.data)||[];
  const stamp=t=>Date.UTC(+t.slice(0,4),+t.slice(4,6)-1,+t.slice(6,8),+t.slice(9,11),+t.slice(11,13));
  const pts=[];
  (tm||[]).forEach((t,i)=>{
   const v=series[i];if(v==null||!isFinite(+v))return;
   const inches=snowMetersToIn(+v*sc);if(inches==null)return;
   pts.push({t:stamp(t),v:inches});
  });
  window.LPSnowDepthObs=hourlySnowDepth(pts);
  if((!window.LPSnowNow||window.LPSnowNow.inches==null)&&window.LPSnowDepthObs.length){
   const last=window.LPSnowDepthObs[window.LPSnowDepthObs.length-1];
   window.LPSnowNow={t:last.t,inches:last.v};
  }
 }catch(e){}
 if(window.redrawForecastChart)window.redrawForecastChart();
}
window.loadSnowDepth=loadSnowDepth;
setTimeout(()=>loadForecast(),300);setInterval(()=>loadForecast(),TTL);
setTimeout(loadSnowDepth,250);setInterval(loadSnowDepth,5*60*1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){loadForecast();loadSnowDepth();}});
})();
