(function(){
const $=id=>document.getElementById(id);
const WX=window.WX||{},STN=WX.station||'lkpl',TAG=WX.tag||'LKPL';
const SPANKEY=(WX.keys&&WX.keys.span)||'lpw-span';
const DIRS={N:0,NNE:22.5,NE:45,ENE:67.5,E:90,ESE:112.5,SE:135,SSE:157.5,S:180,SSW:202.5,SW:225,WSW:247.5,W:270,WNW:292.5,NW:315,NNW:337.5};
const TZ='America/New_York',HOUR=36e5,DAY=864e5;
const ok=v=>v!=null&&isFinite(v);
const BANDS=[{lo:30,hi:45,name:'Watch',lbl:'30–45 mph · 13–20 m/s',fill:'rgba(255,214,102,0.10)',c:'#ffd166'},
 {lo:45,hi:58,name:'Advisory',lbl:'45–58 mph · 20–26 m/s',fill:'rgba(255,159,67,0.14)',c:'#ff9f43'},
 {lo:58,hi:1e4,name:'Warning',lbl:'58+ mph · 26+ m/s',fill:'rgba(255,90,90,0.15)',c:'#ff6b6b'}];
const gcol=g=>g>=58?'#ff6b6b':g>=45?'#ff9f43':g>=30?'#ffd166':'#f78fb3';
const hhOf=t=>+new Date(t).toLocaleString('en-US',{timeZone:TZ,hour:'numeric',hour12:false})%24;
const wdOf=t=>new Date(t).toLocaleString('en-US',{timeZone:TZ,weekday:'short'});
const clk=hh=>(hh%12||12)+(hh<12?'a':'p');
function shortWhen(t){
 const wd=new Date(t).toLocaleString('en-US',{timeZone:TZ,weekday:'short'});
 const hm=new Date(t).toLocaleString('en-US',{timeZone:TZ,hour:'numeric',minute:'2-digit'});
 const m=/(\d+):(\d+)\s*([AP])/i.exec(hm);
 return {wd,clock:m?m[1]+':'+m[2]+m[3].toLowerCase():hm};
}
const CARD16=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
const fromName=d=>CARD16[Math.round((((d%360)+360)%360)/22.5)%16];
const DR=34;
// Hourly circular mean so 5-minute direction noise does not paint a new arrow every sample.
function hourDirs(pts,t0,t1){
 const buckets=new Map();
 pts.forEach(p=>{
  if(!ok(p.d)||p.t<t0||p.t>t1)return;
  const h=Math.floor(p.t/HOUR)*HOUR;
  let b=buckets.get(h);
  if(!b){b={sx:0,sy:0,n:0,s:0,ns:0,g:null};buckets.set(h,b);}
  const rad=p.d*Math.PI/180;
  b.sx+=Math.sin(rad);b.sy+=Math.cos(rad);b.n++;
  if(ok(p.s)){b.s+=p.s;b.ns++;}
  if(ok(p.g)&&(b.g==null||p.g>b.g))b.g=p.g;
 });
 const out=[];
 buckets.forEach((b,h)=>{
  if(!b.n)return;
  let d=Math.atan2(b.sx,b.sy)*180/Math.PI;if(d<0)d+=360;
  out.push({t:h+HOUR/2,d,s:b.ns?b.s/b.ns:null,g:b.g});
 });
 out.sort((a,c)=>a.t-c.t);
 return out;
}
// Local clock hour (America/New_York), so measured rows line up with NWS hours.
function localHourStart(t){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:TZ,hourCycle:'h23',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(t));
 const n=ty=>+(parts.find(p=>p.type===ty)?.value||0);
 return t-n('minute')*60000-n('second')*1000-new Date(t).getMilliseconds();
}
function hourStarts(t0,t1){
 const out=[];let t=localHourStart(t0);
 for(let i=0;i<400&&t<=t1+1000;i++){
  out.push(t);
  const n=localHourStart(t+HOUR+60000);
  if(n<=t)break;
  t=n;
 }
 return out;
}
function hourLabel(t){return new Date(t).toLocaleString('en-US',{timeZone:TZ,weekday:'short',hour:'numeric'});}
function degTxt(v){v=Math.round(v);return (v<0?'−'+Math.abs(v):String(v))+'°';}
// NWS wind-chill (°F). Same threshold as the feels-like card: at or below 50°F and faster than 3 mph.
function windChillF(tf,mph){
 if(!ok(tf)||!ok(mph)||tf>50||mph<=3)return null;
 const v=Math.pow(mph,0.16);
 return Math.round(35.74+0.6215*tf-35.75*v+0.4275*tf*v);
}
// One clock hour of 5-minute samples: mean speed, max gust, vector-mean of the from-direction
// (same unit-vector mean the ribbon uses). Wind chill uses that mean speed and the mean temperature.
function aggMeasured(samples,hs,he){
 let sx=0,sy=0,nd=0,s=0,ns=0,g=null,tf=0,nt=0,n=0;
 samples.forEach(p=>{
  if(p.t<hs||p.t>=he)return;
  n++;
  if(ok(p.d)){const rad=p.d*Math.PI/180;sx+=Math.sin(rad);sy+=Math.cos(rad);nd++;}
  if(ok(p.s)){s+=p.s;ns++;}
  if(ok(p.g)&&(g==null||p.g>g))g=p.g;
  if(ok(p.tf)){tf+=p.tf;nt++;}
 });
 if(!n)return null;
 let d=null;if(nd){d=Math.atan2(sx,sy)*180/Math.PI;if(d<0)d+=360;}
 const spd=ns?s/ns:null;
 return {s:spd,g,d,chill:windChillF(nt?tf/nt:null,spd)};
}
function fromFc(p){return {s:p.s,g:p.g,d:p.d,chill:ok(p.c)?Math.round(p.c):null};}
function buildRows(rg,obs,fc){
 const starts=hourStarts(rg.t0,rg.t1),fcBy=new Map();
 (fc||[]).forEach(p=>{
  if(!isFinite(p.t))return;
  const hs=localHourStart(p.t),prev=fcBy.get(hs);
  if(!prev||Math.abs(p.t-hs)<Math.abs(prev.t-hs))fcBy.set(hs,p);
 });
 const rows=[];
 for(let i=0;i<starts.length;i++){
  const hs=starts[i],he=i+1<starts.length?starts[i+1]:hs+HOUR;
  if(he<rg.t0||hs>rg.t1)continue;
  const isNow=hs<=rg.now&&rg.now<he,past=he<=rg.now;
  const label=hourLabel(hs);
  if(past||isNow){
   const m=aggMeasured(obs,hs,past?he:Math.min(he,rg.now+1));
   if(m)rows.push(Object.assign({t:hs,kind:'measured',now:isNow,label},m));
   else if(!isNow)continue;
  }
  if(!past){
   let fp=fcBy.get(hs);
   if(!fp){
    let bd=1e15;
    (fc||[]).forEach(p=>{
     if(!isFinite(p.t))return;
     const d=Math.abs(p.t-hs);if(d<bd){bd=d;fp=d<=HOUR?p:fp;}
    });
    if(bd>HOUR)fp=null;
   }
   if(!fp)continue;
   const haveMeas=rows.length&&rows[rows.length-1].t===hs&&rows[rows.length-1].kind==='measured';
   rows.push(Object.assign({t:hs,kind:'forecast',now:isNow&&!haveMeas,label},fromFc(fp)));
  }
 }
 return rows;
}
function arrowSvg(deg){
 if(!ok(deg))return '';
 const rot=((+deg+180)%360+360)%360;
 return `<svg class="darr" viewBox="-8 -8 16 16" aria-hidden="true"><g transform="rotate(${rot.toFixed(0)})"><path d="M0,-6.2 L3.15,2.8 L0,.9 L-3.15,2.8 Z" fill="currentColor"/></g></svg>`;
}
function dirBits(deg){return ok(deg)?`<span class="dirbit">${arrowSvg(deg)}<span>${fromName(deg)}</span></span>`:'';}
const HINT='Drag sideways or hover for an hour.';
let lastRg=null,rows=[];
function readHTML(h){
 const kind=h.kind==='measured'?'measured':'forecast';
 const spd=ok(h.s)?Math.round(h.s)+' mph':'—';
 const gst=ok(h.g)?'gust '+Math.round(h.g):'';
 const ch=h.chill==null?'':`chill ${degTxt(h.chill)}`;
 let fcst='';
 if(h.kind==='measured'&&window.LPFcHist){
  const f=LPFcHist.get(h.t);
  if(f){const bits=[];if(ok(f.ws))bits.push(Math.round(f.ws)+' mph');if(ok(f.wg))bits.push('g'+Math.round(f.wg));if(bits.length)fcst=`<span>forecast ${bits.join(' ')}</span>`;}
 }
 return `<span class="ln"><b>${h.label}</b><span class="k">${kind}</span></span><span class="ln"><span>${spd}</span>${gst?`<span>${gst}</span>`:''}${dirBits(h.d)}${ch?`<span>${ch}</span>`:''}${fcst}</span>`;
}
function linearMode(rg){return rg.mode==='48h';}
function gridAt(map,t){
 if(!map)return null;
 if(map[t]!=null&&isFinite(+map[t]))return +map[t];
 const hs=localHourStart(t);
 if(map[hs]!=null&&isFinite(+map[hs]))return +map[hs];
 let best=null,bd=1e15;
 for(const k in map){
  const kt=+k;if(!isFinite(kt)||map[k]==null||!isFinite(+map[k]))continue;
  const d=Math.abs(kt-t);if(d<bd){bd=d;best=+map[k];}
 }
 return bd<=HOUR?best:null;
}
function nearestFc(hs){
 const he=hs+HOUR, mid=hs+HOUR/2;
 let inside=null, near=null, nd=1e15;
 (fcPts||[]).forEach(p=>{
  if(!isFinite(p.t))return;
  if(p.t>=hs-60000&&p.t<he+60000){
   if(!inside||Math.abs(p.t-hs)<Math.abs(inside.t-hs))inside=p;
  }
  const d=Math.abs(p.t-mid);if(d<nd){nd=d;near=p;}
 });
 if(inside)return inside;
 return nd<=HOUR?near:null;
}
function hourFc(hs){
 const hr=(window.LPForecast&&LPForecast.hourly)||[];
 let best=null,bd=1e15;
 hr.forEach(h=>{
  const t=Date.parse(h.startTime);if(!isFinite(t))return;
  const end=h.endTime?Date.parse(h.endTime):t+HOUR;
  if(bd>0&&t<=hs+HOUR/2&&hs+HOUR/2<end){best=h;bd=0;return;}
  if(bd===0)return;
  const d=Math.abs(t-hs);if(d<bd){bd=d;best=h;}
 });
 return bd<=HOUR?best:null;
}
function windHour(hour){
 const hs=hour.t, he=hs+HOUR;
 const row=rows.find(r=>r.t===hs&&r.kind===hour.kind)||rows.find(r=>Math.abs(r.t-hs)<60000&&r.kind===hour.kind)||rows.find(r=>Math.abs(r.t-hs)<60000);
 if(hour.kind==='measured'){
  const m=aggMeasured(obsPts||[],hs,Math.min(he,(LPAxis&&LPAxis.range().now||he)+1));
  if(m&&(ok(m.s)||ok(m.g)||ok(m.d)))return Object.assign({t:hs,kind:'measured',label:hourLabel(hs)},m);
  if(row&&row.kind==='measured')return row;
 }
 const fp=nearestFc(hs), hp=hourFc(hs), grid=(window.LPForecast&&LPForecast.windGrid)||null;
 const spdFrom=txt=>{const m=String(txt||'').match(/\d+/g);return m?Math.max(...m.map(Number)):null;};
 const s=fp&&ok(fp.s)?fp.s:(hp?spdFrom(hp.windSpeed):null);
 const g=fp&&ok(fp.g)?fp.g:(hp&&ok(hp.gust)?hp.gust:gridAt(grid&&grid.gust,hs));
 const d=fp&&ok(fp.d)?fp.d:(hp&&DIRS[hp.windDirection]!=null?DIRS[hp.windDirection]:gridAt(grid&&grid.dir,hs));
 const c=fp&&ok(fp.c)?fp.c:(hp&&ok(hp.chill)?hp.chill:null);
 const s2=ok(s)?s:gridAt(grid&&grid.speed,hs);
 if(ok(s2)||ok(g)||ok(d)|| (row&&row.kind==='forecast')){
  if(row&&row.kind==='forecast'&&ok(row.s))return row;
  return {t:hs,kind:'forecast',label:hourLabel(hs),s:s2,g,d,chill:c==null?null:Math.round(c)};
 }
 if(row)return row;
 return {t:hs,kind:hour.kind,label:hourLabel(hs),s:null,g:null,d:null,chill:null};
}
function windReadHTML(hour){
 const h=windHour(hour);
 const kind=h.kind==='measured'?'measured':'forecast';
 const bits=[];
 if(ok(h.s))bits.push(`<span>${Math.round(h.s)} mph</span>`);
 if(ok(h.g))bits.push(`<span>gust ${Math.round(h.g)}</span>`);
 const dir=dirBits(h.d);if(dir)bits.push(dir);
 if(h.chill!=null)bits.push(`<span>chill ${degTxt(h.chill)}</span>`);
 if(h.kind==='measured'&&window.LPFcHist){
  const f=LPFcHist.get(h.t);
  if(f){const fb=[];if(ok(f.ws))fb.push(Math.round(f.ws)+' mph');if(ok(f.wg))fb.push('g'+Math.round(f.wg));if(fb.length)bits.push(`<span>forecast ${fb.join(' ')}</span>`);}
 }
 if(!bits.length)bits.push('<span>—</span>');
 return `<span class="ln"><b>${h.label||hourLabel(hour.t)}</b><span class="k">${kind}</span></span><span class="ln">${bits.join('')}</span>`;
}
function renderTable(list){
 const body=$('whourb');if(!body)return;
 body.innerHTML=list.map(h=>{
  const cls=((h.kind==='measured'?'meas ':'')+(h.now?'now':'')).trim();
  const dir=ok(h.d)?`<span class="wdcell">${arrowSvg(h.d)}<span>${fromName(h.d)}</span></span>`:'—';
  const ch=h.chill==null?'—':degTxt(h.chill);
  const n=v=>ok(v)?String(Math.round(v)):'—';
  return `<tr class="${cls}"><td>${h.label}${h.now?' <b class="nowtag">now</b>':''}</td><td>${n(h.s)}</td><td>${n(h.g)}</td><td>${dir}</td><td>${ch}</td></tr>`;
 }).join('');
}
let hourTableBound=false;
function bindHourTable(){
 if(hourTableBound)return;
 hourTableBound=true;
 document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('#whourtg');if(!b)return;
  const open=b.getAttribute('aria-expanded')!=='true';
  b.setAttribute('aria-expanded',open?'true':'false');
  const panel=$('whour');if(!panel)return;
  panel.hidden=!open;
  if(!open)return;
  requestAnimationFrame(()=>{
   const row=panel.querySelector('tr.now');if(!row)return;
   const pr=panel.getBoundingClientRect(),rr=row.getBoundingClientRect();
   panel.scrollTop+=(rr.top-pr.top)-(panel.clientHeight-rr.height)/2;
  });
 });
}
function ensureChart(){
 if($('winspect'))return;
 $('wchart').innerHTML='<div class="winspect" id="winspect"><div id="wsvg"></div><div class="wcross" id="wcross" hidden></div></div><div class="wread" id="wread" role="status">'+HINT+'</div><div class="lg" id="wlg"></div><div class="acc" id="wacc"></div>';
 bindHourTable();
 if(window.LPScrub){
  LPScrub.register('wind',{
   svg(){return $('wsvg')&&$('wsvg').querySelector('svg');},
   box(){return $('winspect');},
   cross(){return $('wcross');},
   read(){return $('wread');},
   html:windReadHTML
  });
  LPScrub.bind($('winspect'));
 }
}
// Arrows point downwind. The letter under each arrow is the direction the wind comes from.
function dirRibbon(obs,fc,rg,x){
 // Chips are ~14px wide, so arrows stay at least minGap apart. A letter is drawn only when it clears the previous one.
 const minGap=18,maxGap=linearMode(rg)?50:36;
 const xm=t=>x(Math.min(t,rg.now)),xf=t=>x(Math.max(t,rg.now));
 const raw=hourDirs(obs,rg.t0,rg.now).map(p=>({p,xx:xm(p.t)}))
  .concat((fc||[]).filter(p=>ok(p.d)&&p.t>=rg.now-HOUR&&p.t<=rg.t1+HOUR).map(p=>({p,xx:xf(p.t)})));
 raw.sort((a,b)=>a.xx-b.xx||a.p.t-b.p.t);
 const kept=[];
 raw.forEach(it=>{
  if(it.xx<L+10||it.xx>W-R-10)return;
  if(!kept.length){kept.push(it);return;}
  const prev=kept[kept.length-1],gap=it.xx-prev.xx;
  if(gap<minGap)return;
  if(fromName(it.p.d)!==fromName(prev.p.d)||gap>=maxGap)kept.push(it);
 });
 if(!kept.length)return '';
 const xn=x(rg.now);
 let s=`<rect x="0" y="${H}" width="${W}" height="${DR}" fill="rgba(255,255,255,0.04)"/>`;
 s+=`<text x="2" y="${H+27}" fill="#ffffff99" font-size="7.5" font-weight="600" text-anchor="start">from</text>`;
 s+=`<line x1="${xn.toFixed(1)}" x2="${xn.toFixed(1)}" y1="${H}" y2="${H+DR-1}" stroke="#f4f8ff" stroke-width="1.15" stroke-dasharray="3 2.5"/>`;
 let lastLabX=-1e9;
 kept.forEach(it=>{
  const name=fromName(it.p.d),to=fromName(it.p.d+180),rot=((it.p.d+180)%360+360)%360;
  const spd=ok(it.p.g)?it.p.g:ok(it.p.s)?it.p.s:0;
  const col=spd>=58?'#ff6b6b':spd>=45?'#ff9f43':spd>=30?'#ffd166':'#f4f8ff';
  const whenTxt=new Date(it.p.t).toLocaleString('en-US',{timeZone:TZ,weekday:'short',hour:'numeric'});
  s+=`<g transform="translate(${it.xx.toFixed(1)},${H+12})"><title>From ${name}, blowing toward ${to} · ${whenTxt}. Arrow points downwind.</title><circle r="6.6" fill="#0b3d5c"/><g transform="rotate(${rot.toFixed(0)})"><path d="M0,-5.6 L3.05,2.9 L0,1.05 L-3.05,2.9 Z" fill="${col}"/></g></g>`;
  const labGap=name.length>=3?22:16;
  if(it.xx-lastLabX>=labGap){
   const anc=it.xx<L+16?'start':it.xx>W-R-16?'end':'middle';
   s+=`<text x="${it.xx.toFixed(1)}" y="${H+28}" fill="${col}" font-size="8" font-weight="700" text-anchor="${anc}">${name}</text>`;
   lastLabX=it.xx;
  }
 });
 return s;
}

// Shared time axis for every multi-day series on the page.
// Week view is piecewise: the last 24 h (PAST of the width) is stretched
// about 3× versus the following forecast days, so a phone can still show
// the measured trace and the week on one line. 48 h view is linear.
// Fixed gutters, wide enough for the widest tick ("100" on the left, "100%" on the right)
// so both charts share one plot box. Time maps to the same viewBox x, and the SVGs
// are the same CSS width, so "now" is the same screen x at every viewport.
const W=400,H=196,T=16,B=40,L=38,R=46,PAST=0.38;
const WKEY=(WX.keys&&WX.keys.wspan)||'lpw-wspan';
function readSpan(){
 try{
  const s=localStorage.getItem(SPANKEY);
  if(s==='48h'||s==='week')return s;
  const w=localStorage.getItem(WKEY);
  if(w==='2d'||w==='48h')return '48h';
  if(w==='8d'||w==='week')return 'week';
 }catch(e){}
 return 'week';
}
let mode=readSpan(),fcEnd=0,synced=0;
function syncNow(){synced=Math.floor(Date.now()/60000)*60000;return synced;}
function setForecastEnd(t){if(t>0&&isFinite(t)){fcEnd=t;syncChrome();}}
function range(){
 const now=synced||syncNow();
 if(mode==='48h')return{t0:now-24*HOUR,t1:now+24*HOUR,now,mode};
 const t1=fcEnd>now+36*HOUR?fcEnd:now+7*DAY;
 return{t0:now-24*HOUR,t1,now,mode};
}
// Wind uses the same window as the temperature chart so "now" stays on one vertical line.
function windRange(){return range();}
function stretch(rg){
 rg=rg||range();if(rg.mode!=='week')return 1;
 const pastH=(rg.now-rg.t0)/HOUR,futH=(rg.t1-rg.now)/HOUR,linear=pastH/(pastH+futH);
 return linear>0?PAST/linear:1;
}
function xOf(t,rg){
 const plot=W-L-R;
 if(linearMode(rg)){const u=(t-rg.t0)/(rg.t1-rg.t0||1);return L+Math.min(1,Math.max(0,u))*plot;}
 if(t<=rg.now){const u=(t-rg.t0)/(rg.now-rg.t0||1);return L+Math.min(1,Math.max(0,u))*plot*PAST;}
 const u=(t-rg.now)/(rg.t1-rg.now||1);return L+plot*PAST+Math.min(1,Math.max(0,u))*plot*(1-PAST);
}
function pill(x,y,t,fill,fs){
 const w=String(t).length*fs*0.62+8,h=fs+5,top=Math.max(1,y-fs*0.82-2);
 let x0=x-w/2;x0=Math.max(1,Math.min(x0,W-w-1));
 return `<rect x="${x0.toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}" height="${h}" rx="3.5" fill="#0b3d5c" fill-opacity=".92"/><text x="${(x0+w/2).toFixed(1)}" y="${(top+fs+0.6).toFixed(1)}" fill="${fill}" font-size="${fs}" font-weight="700" text-anchor="middle">${t}</text>`;
}
function ticks(rg){
 const out=[];let t=Math.ceil(rg.t0/HOUR)*HOUR;
 for(;t<=rg.t1+1000;t+=HOUR)out.push({t,hh:hhOf(t)});
 return out;
}
function back(rg){
 const xn=xOf(rg.now,rg),yb=H-B;
 return `<rect class="plotbox" x="${L}" y="${T}" width="${W-L-R}" height="${yb-T}" fill="none"/>`+
  `<line class="plotL" x1="${L}" x2="${L}" y1="0" y2="${H}" stroke="#fff" stroke-opacity="0" stroke-width="1"/>`+
  `<line class="plotR" x1="${W-R}" x2="${W-R}" y1="0" y2="${H}" stroke="#fff" stroke-opacity="0" stroke-width="1"/>`+
  `<rect class="pastshade" x="${L}" y="${T}" width="${(xn-L).toFixed(1)}" height="${yb-T}" fill="rgba(255,255,255,0.10)"/>`;
}
function grid(rg){
 const yb=H-B,xn=xOf(rg.now,rg);let s='';
 ticks(rg).forEach(tk=>{
  const xx=xOf(tk.t,rg);if(xx<L-1||xx>W-R+1||Math.abs(xx-xn)<3)return;
  const midnight=tk.hh===0;
  let show,stroke;
  if(rg.mode==='48h'){show=tk.hh%6===0;stroke=midnight?'#ffffff55':'#ffffff1c';}
  else{show=tk.t<rg.now?tk.hh%6===0:midnight||tk.hh===12;stroke=midnight?'#ffffff55':'#ffffff1c';}
  if(!show)return;
  s+=`<line x1="${xx.toFixed(1)}" x2="${xx.toFixed(1)}" y1="${T}" y2="${yb}" stroke="${stroke}"${midnight?' stroke-dasharray="2 3"':''}/>`;
 });
 return s;
}
function front(rg){
 const yb=H-B,xn=xOf(rg.now,rg);let s='';
 s+=`<line x1="${L}" x2="${xn.toFixed(1)}" y1="${yb}" y2="${yb}" stroke="#9fd3ff" stroke-width="2.2"/>`;
 s+=`<line x1="${xn.toFixed(1)}" x2="${W-R}" y1="${yb}" y2="${yb}" stroke="#ffffff3a" stroke-width="1"/>`;
 s+=`<line class="nowline" x1="${xn.toFixed(1)}" x2="${xn.toFixed(1)}" y1="2" y2="${yb}" stroke="#f4f8ff" stroke-width="1.25" stroke-dasharray="3 2.5"/>`;
 s+=pill(xn,11,'now','#fff',8);
 // scale factor sits in the empty tick slot under "now", not on the data
 if(rg.mode==='week')s+=pill(xn,yb+14,Math.round(stretch(rg))+'×','#fff',8);
 // time labels — skip any that would collide, and anything sitting on "now"
 let last=-1e9;
 const labs=[],minLab=26,nowClear=18;
 ticks(rg).forEach(tk=>{
  const inPast=tk.t<rg.now-HOUR/2;
  let text=null;
  if(rg.mode==='48h'){if(tk.hh%6===0)text=tk.hh===0?wdOf(tk.t):clk(tk.hh);}
  else if(inPast){if(tk.hh%6===0)text=tk.hh===0?wdOf(tk.t):clk(tk.hh);}
  else if(tk.hh===0)text=wdOf(tk.t);
  if(!text)return;
  const xx=xOf(tk.t,rg);
  if(xx<L+14||xx>W-R-14||Math.abs(xx-xn)<nowClear||xx-last<minLab)return;
  last=xx;labs.push({xx,text,strong:tk.hh===0});
 });
 // left edge: name the start of the axis when the first tick is inset
 if(!labs.length||labs[0].xx-L>36){
  const hh=hhOf(rg.t0);
  labs.unshift({xx:L+2,text:hh===0?wdOf(rg.t0):clk(hh),strong:false,edge:true});
 }
 labs.forEach(lb=>{
  const anc=lb.edge?'start':lb.xx>W-R-20?'end':'middle';
  s+=`<text x="${lb.xx.toFixed(1)}" y="${yb+13}" fill="${lb.strong?'#fff':'#ffffffaa'}" font-size="9" font-weight="${lb.strong?700:500}" text-anchor="${anc}">${lb.text}</text>`;
 });
 const pc=L+(xn-L)/2,fc=xn+(W-R-xn)/2;
 s+=`<text x="${pc.toFixed(1)}" y="${H-8}" fill="#9fd3ff" font-size="8.5" font-weight="600" text-anchor="middle">measured</text>`;
 s+=`<text x="${fc.toFixed(1)}" y="${H-8}" fill="#ffffffc4" font-size="8.5" font-weight="600" text-anchor="middle">forecast</text>`;
 return s;
}
window.LPAxis={W,H,T,B,L,R,PAST,get mode(){return mode;},syncNow,setForecastEnd,range,windRange,x:xOf,back,grid,front,stretch,pill};

// Shared hour scrubber for the Temp and Wind charts. Both use the same
// time domain and x(t), so one snapped hour places both vertical lines.
(function(){
 const charts={};
 let active=null,docBound=false;
 function tAt(px,rg){
  const plot=W-L-R;let u=(px-L)/plot;u=Math.min(1,Math.max(0,u));
  if(linearMode(rg))return rg.t0+u*(rg.t1-rg.t0);
  if(u<=PAST)return rg.t0+(u/PAST)*(rg.now-rg.t0);
  return rg.now+((u-PAST)/(1-PAST))*(rg.t1-rg.now);
 }
 // Left of now is a measured hour; on and right of now is a forecast hour.
 function snapHour(px,rg){
  rg=rg||range();
  const t=tAt(px,rg);
  const kind=t<rg.now?'measured':'forecast';
  let hs=localHourStart(t);
  if(kind==='measured'&&hs>=rg.now)hs=localHourStart(rg.now-1);
  if(kind==='forecast'&&hs+HOUR<=rg.now)hs=localHourStart(rg.now);
  return {t:hs,kind,mid:hs+HOUR/2,at:t};
 }
 function lineX(hour,rg){
  rg=rg||range();
  let xx=xOf(hour.t+HOUR/2,rg),xn=xOf(rg.now,rg);
  if(hour.kind==='measured')xx=Math.min(xx,xn);else xx=Math.max(xx,xn);
  return xx;
 }
 function eachChart(fn){Object.keys(charts).forEach(k=>fn(charts[k],k));}
 function hide(){
  active=null;
  eachChart(ch=>{
   const c=ch.cross&&ch.cross(),r=ch.read&&ch.read();
   if(c)c.hidden=true;
   if(r){r.classList.remove('on');r.textContent=HINT;}
  });
 }
 function place(hour){
  if(!hour)return;
  const rg=range(),xx=lineX(hour,rg);
  active=hour;
  eachChart(ch=>{
   const svg=ch.svg&&ch.svg(),box=ch.box&&ch.box(),cross=ch.cross&&ch.cross(),read=ch.read&&ch.read();
   if(!svg||!box||!cross||!read)return;
   const sr=svg.getBoundingClientRect();
   if(sr.width<20)return;
   const br=box.getBoundingClientRect();
   cross.hidden=false;
   cross.style.left=((xx/W)*sr.width+(sr.left-br.left)).toFixed(1)+'px';
   read.classList.add('on');
   read.innerHTML=ch.html?ch.html(hour):'';
  });
 }
 function showFromEvent(e,svg){
  if(!svg)return;
  const sr=svg.getBoundingClientRect();
  if(sr.width<20)return;
  let px=(e.clientX-sr.left)/sr.width*W;
  px=Math.max(L,Math.min(W-R,px));
  place(snapHour(px,range()));
 }
 function svgOf(box){
  const id=box&&box.id;
  if(id==='tinspect')return charts.temp&&charts.temp.svg();
  if(id==='winspect')return charts.wind&&charts.wind.svg();
  if(id==='pinspect')return charts.precip&&charts.precip.svg();
  return box&&box.querySelector('svg');
 }
 function inside(el){
  if(!el)return false;
  let hit=false;
  eachChart(ch=>{
   const b=ch.box&&ch.box(),r=ch.read&&ch.read();
   if((b&&b.contains(el))||(r&&r.contains(el)))hit=true;
  });
  return hit;
 }
 function bind(box){
  if(!box||box.dataset.on)return;
  box.dataset.on='1';
  let st=null,ptr='mouse';
  const mouse=e=>e.pointerType==='mouse';
  box.addEventListener('pointerdown',e=>{
   ptr=e.pointerType||'mouse';
   if(mouse(e)){if(e.button!==0)return;showFromEvent(e,svgOf(box));return;}
   st={id:e.pointerId,x:e.clientX,y:e.clientY,lock:null};
  });
  box.addEventListener('pointermove',e=>{
   ptr=e.pointerType||ptr;
   if(mouse(e)){showFromEvent(e,svgOf(box));return;}
   if(!st||e.pointerId!==st.id)return;
   const dx=e.clientX-st.x,dy=e.clientY-st.y;
   if(!st.lock){
    if(dx*dx+dy*dy<64)return;
    st.lock=Math.abs(dx)>Math.abs(dy)?'x':'y';
    if(st.lock==='x'){try{box.setPointerCapture(e.pointerId);}catch(err){}}
   }
   if(st.lock==='x')showFromEvent(e,svgOf(box));
  });
  box.addEventListener('pointerup',e=>{
   if(mouse(e))return;
   if(st&&e.pointerId===st.id){
    const dx=e.clientX-st.x,dy=e.clientY-st.y,tap=dx*dx+dy*dy<64;
    // A vertical swipe can end without move events. Only a tap or a sideways drag inspects.
    if(st.lock==='x'||(st.lock==null&&tap))showFromEvent(e,svgOf(box));
   }
   st=null;
  });
  box.addEventListener('pointercancel',e=>{if(st&&e.pointerId===st.id)st=null;});
  box.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&ptr==='mouse')hide();});
  if(!docBound){
   docBound=true;
   document.addEventListener('pointerdown',e=>{if(!inside(e.target))hide();});
  }
 }
 window.LPScrub={
  HINT,tAt,snapHour,lineX,place,hide,bind,
  register(name,ch){charts[name]=ch;},
  restore(){if(active)place(active);},
  active(){return active;},
  charts(){return Object.keys(charts);}
 };
})();

function spanOf(btn){
 const raw=btn.dataset.span||btn.dataset.wspan;
 if(raw==='2d'||raw==='48h')return '48h';
 if(raw==='8d'||raw==='week')return 'week';
 return null;
}
function syncChrome(){
 document.querySelectorAll('#spant button, #wspant button').forEach(b=>{
  const on=spanOf(b)===mode;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on?'true':'false');
 });
 const note=$('scalenote');if(!note)return;
 if(mode==='48h')note.textContent='Close-up, one even scale: 24 hours ago through 24 hours ahead. The dashed line is now.';
 else note.textContent='Same clock on both graphs. Shaded 24 h is stretched about '+Math.round(stretch())+'×; the dashed line is now.';
}
function setMode(m){
 if(m==='2d')m='48h';if(m==='8d')m='week';
 if(m!=='48h'&&m!=='week')return;
 mode=m;
 try{localStorage.setItem(SPANKEY,mode);localStorage.setItem(WKEY,mode==='48h'?'48h':'week');}catch(e){}
 syncNow();syncChrome();
 window.redrawForecastChart&&window.redrawForecastChart();
 drawWind();
 window.renderNext12&&window.renderNext12();
}

let obsPts=null,fcPts=null,obsError='';
// Past hours come from the on-device forecast log. Live hours fill anything it does not have yet.
function forecastTrace(rg){
 const by=new Map();
 (fcPts||[]).forEach(p=>{if(isFinite(p.t)&&p.t>=rg.now&&p.t<=rg.t1+HOUR)by.set(p.t,{t:p.t,s:p.s,g:p.g});});
 const past=window.LPFcHist?LPFcHist.between(rg.t0,rg.now):[];
 past.forEach(h=>{if(h.t>=rg.t0&&h.t<rg.now)by.set(h.t,{t:h.t,s:h.ws??null,g:h.wg??null});});
 (fcPts||[]).forEach(p=>{if(isFinite(p.t)&&p.t<rg.now&&p.t>=rg.t0&&!by.has(p.t))by.set(p.t,{t:p.t,s:p.s,g:p.g});});
 return [...by.values()].sort((a,b)=>a.t-b.t);
}
function windMiss(rg){
 const hours=window.LPFcHist?LPFcHist.between(rg.t0,rg.now):[],obs=obsPts||[],sp=[],gu=[];
 hours.forEach(h=>{
  const xs=obs.filter(p=>p.t>=h.t&&p.t<h.t+HOUR&&p.t<=rg.now+6e4);
  if(xs.length<3)return;
  if(ok(h.ws)){const m=xs.filter(p=>ok(p.s));if(m.length>=3)sp.push(Math.abs(h.ws-m.reduce((a,p)=>a+p.s,0)/m.length));}
  if(ok(h.wg)){let g=null;xs.forEach(p=>{if(ok(p.g)&&(g==null||p.g>g))g=p.g;});if(g!=null)gu.push(Math.abs(h.wg-g));}
 });
 const avg=a=>a.length>=3?Math.round(a.reduce((x,y)=>x+y,0)/a.length):null;
 const a=avg(sp),b=avg(gu);
 if(a==null&&b==null)return'';
 if(a!=null&&b!=null)return`Avg miss ${a} mph · gusts ${b} mph`;
 return a!=null?`Avg miss ${a} mph`:`Gusts avg miss ${b} mph`;
}
function windNotes(){
 const el=$('werr');if(!el)return;const parts=[];
 if(obsError)parts.push(obsError);
 if(fcPts&&fcPts.length&&!fcPts.some(p=>ok(p.g)))parts.push('Gust forecast unavailable; showing sustained speed only.');
 el.textContent=parts.join(' ');
}
function boxesOverlap(a,b){return a.x0<b.x0+b.w+4&&a.x0+a.w+4>b.x0&&a.top<b.top+b.h+3&&a.top+a.h+3>b.top;}
function clearWind(){
 const el=$('wchart');if(el)el.innerHTML='<div class="nod">No wind data available</div>';
 rows=[];renderTable(rows);if(window.LPScrub)LPScrub.hide();
}
function drawWind(){
 const el=$('wchart');if(!el)return;
 if(!obsPts&&!fcPts){if(obsError)clearWind();return;}
 const rg=windRange(),x=t=>xOf(t,rg),yb=H-B;
 const obs=(obsPts||[]).filter(p=>p.t>=rg.t0-HOUR&&p.t<=rg.now+6e4);
 const fc=(fcPts||[]).filter(p=>p.t>=rg.now-HOUR&&p.t<=rg.t1+HOUR);
 const fcDraw=forecastTrace(rg);
 const all=obs.concat(fcDraw);
 if(!all.some(p=>ok(p.s)||ok(p.g))){clearWind();windNotes();return;}
 const mxv=Math.max(0,...all.map(p=>Math.max(ok(p.s)?p.s:0,ok(p.g)?p.g:0)));
 const mx=Math.max(50,Math.ceil((mxv+4)/10)*10);
 const y=v=>T+(mx-v)*(yb-T)/mx;
 let s=back(rg);
 const step=mx>60?20:10;
 for(let v=0;v<=mx;v+=step)s+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="#ffffff22"/><text x="${L-4}" y="${y(v)+3}" fill="#ffffffaa" font-size="9" text-anchor="end">${v}</text><text x="${W-R+3}" y="${y(v)+3}" fill="#ffffff77" font-size="8">${Math.round(v*0.44704)}</text>`;
 s+=`<text x="${L-4}" y="11" fill="#ffffffaa" font-size="8" text-anchor="end">mph</text><text x="${W-R+3}" y="11" fill="#ffffff77" font-size="8">m/s</text>`;
 s+=grid(rg);
 let pkObs=null,pkFc=null;
 obs.forEach(p=>{if(p.t>=rg.t0&&p.t<=rg.now&&ok(p.g)&&(!pkObs||p.g>pkObs.g))pkObs=p;});
 fc.forEach(p=>{if(p.t>=rg.now&&p.t<=rg.t1&&ok(p.g)&&(!pkFc||p.g>pkFc.g))pkFc=p;});
 const xm=t=>x(Math.min(t,rg.now)),xf=t=>x(Math.max(t,rg.now));
 // band names stacked in the top-right corner, clear of the trace and of peak pills
 let bandN=0;
 BANDS.forEach(b=>{const top=Math.min(b.hi,mx);if(b.lo>=mx)return;
  s+=`<rect x="${L}" y="${y(top)}" width="${W-L-R}" height="${y(b.lo)-y(top)}" fill="${b.fill}"/>`;
  bandN++;
 });
 const bandZone={x0:W-R-138,top:T,w:138,h:12+bandN*11};
 const poly=(pts,xfn,key,attrs)=>{let seg=[],out='';const fl=()=>{if(seg.length>1)out+=`<polyline points="${seg.join(' ')}" fill="none" ${attrs}/>`;seg=[];};
  pts.forEach(p=>{if(!ok(p[key]))fl();else seg.push(`${xfn(p.t).toFixed(1)},${y(p[key]).toFixed(1)}`);});fl();return out;};
 // measured gust, solid, colored by speed
 for(let i=1;i<obs.length;i++){const p=obs[i-1],q=obs[i];if(!ok(p.g)||!ok(q.g))continue;
  s+=`<line x1="${xm(p.t).toFixed(1)}" y1="${y(p.g).toFixed(1)}" x2="${xm(q.t).toFixed(1)}" y2="${y(q.g).toFixed(1)}" stroke="${gcol(Math.max(p.g,q.g))}" stroke-width="1.5" stroke-linecap="round"/>`;}
 s+=poly(obs,xm,'s','stroke="#6ee7b7" stroke-width="2.05" stroke-linejoin="round" stroke-linecap="round"');
 // Forecast speed and gust, dashed, at the hour they were for — including hours now on the left.
 function strokes(pts,key,colorOf,attrs){
  let run=[],col=null,prev=null;
  const flush=()=>{if(run.length>1)s+=`<polyline points="${run.join(' ')}" fill="none" stroke="${col}" ${attrs}/>`;run=[];};
  pts.forEach(p=>{
   if(prev!=null&&p.t-prev>2*HOUR){flush();col=null;}
   prev=p.t;
   if(!ok(p[key])){flush();col=null;return;}
   const c=colorOf?colorOf(p[key]):'#6ee7b7',pt=`${x(p.t).toFixed(1)},${y(p[key]).toFixed(1)}`;
   if(c!==col){if(run.length){run.push(pt);flush();}col=c;run=[pt];}else run.push(pt);
  });
  flush();
 }
 strokes(fcDraw,'g',gcol,'stroke-width="1.55" stroke-opacity=".9" stroke-dasharray="5 3" stroke-linejoin="round" stroke-linecap="round"');
 strokes(fcDraw,'s',null,'stroke-width="1.8" stroke-opacity=".8" stroke-dasharray="5 3.5" stroke-linejoin="round" stroke-linecap="round"');
 const xn=x(rg.now);
 // band labels, then the shared axis, then peak pills on top
 let ly=T+11;
 for(let i=BANDS.length-1;i>=0;i--){const b=BANDS[i];if(b.lo>=mx)continue;
  s+=`<text x="${W-R-3}" y="${ly}" fill="${b.c}" font-size="8" font-weight="600" text-anchor="end">${b.name} ${b.lbl}</text>`;
  ly+=11;}
 s+=front(rg);
 const segs=[],placed=[];
 function pushRun(pts,xfn,key){let prev=null;pts.forEach(p=>{
  if(!ok(p[key])||(prev&&p.t-prev.t>2*HOUR)){prev=ok(p[key])?p:null;return;}
  if(prev)segs.push({x1:xfn(prev.t),y1:y(prev[key]),x2:xfn(p.t),y2:y(p[key])});
  prev=p;
 });}
 pushRun(obs,xm,'g');pushRun(obs,xm,'s');pushRun(fcDraw,x,'g');pushRun(fcDraw,x,'s');
 function addPeak(p,xfn,xMin,xMax){if(!p)return;
  const mph=Math.round(p.g),tm=shortWhen(p.t),fs=8,h=fs+6,span=xMax-xMin;
  const wide=text=>{const w=Math.ceil(text.length*fs*0.54+12);return {text,w};};
  const forms=[`${mph} mph · ${tm.wd} ${tm.clock}`,`${mph} mph · ${tm.clock}`,`${mph} mph`].map(wide).filter(l=>l.w<=span-2);
  const px=xfn(p.t),py=y(p.g),col=gcol(p.g);
  s+=`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.3" fill="#0b3d5c" stroke="${col}" stroke-width="1.6"/>`;
  if(!forms.length)return;
  const obstacles=placed.slice();
  if(bandN)obstacles.push(bandZone);
  obstacles.push({x0:px-8,top:py-8,w:16,h:16});
  // y range of a segment where it crosses [x0,x1]. Null when it misses that column.
  const spanYs=(seg,x0,x1)=>{
   const ax=seg.x1,ay=seg.y1,bx=seg.x2,by=seg.y2;
   if(Math.abs(bx-ax)<1e-3){if(ax<x0||ax>x1)return null;return [Math.min(ay,by),Math.max(ay,by)];}
   const lo=Math.min(ax,bx),hi=Math.max(ax,bx),a=Math.max(lo,x0),b=Math.min(hi,x1);
   if(b<a-0.01)return null;
   const yAt=x=>ay+(x-ax)/(bx-ax)*(by-ay);
   return [Math.min(yAt(a),yAt(b)),Math.max(yAt(a),yAt(b))];
  };
  // The pill has to sit in open sky: entirely above every line in its column, or entirely below.
  const clearSky=box=>{
   const pad=8;let above=1e9,below=-1e9,any=false;
   for(let i=0;i<segs.length;i++){
    const ys=spanYs(segs[i],box.x0-1,box.x0+box.w+1);if(!ys)continue;
    any=true;if(ys[0]<above)above=ys[0];if(ys[1]>below)below=ys[1];
   }
   if(!any)return true;
   return box.top+box.h+pad<above||box.top-pad>below;
  };
  let best=null;
  for(let fi=0;fi<forms.length&&!best;fi++){
   const lab=forms[fi],w=lab.w;let score=1e9,slot=null;
   for(let top=T+2;top<=yb-h-2;top+=4){
    for(let x0=xMin;x0<=xMax-w;x0+=4){
     const box={x0,top,w,h};
     if(obstacles.some(b=>boxesOverlap(b,box)))continue;
     if(!clearSky(box))continue;
     const dx=Math.abs(x0+w/2-px),dy=Math.abs(top-(py-8-h));
     let sc=dx*1.4+dy*0.45;
     if(top+h<py-3)sc-=24;
     if(sc<score){score=sc;slot={box,text:lab.text};}
    }
   }
   best=slot;
  }
  if(!best)return;
  placed.push(best.box);
  s+=`<rect x="${best.box.x0.toFixed(1)}" y="${best.box.top.toFixed(1)}" width="${best.box.w.toFixed(1)}" height="${h}" rx="3.5" fill="#0b3d5c" fill-opacity=".93"/>`;
  s+=`<text x="${(best.box.x0+best.box.w/2).toFixed(1)}" y="${(best.box.top+fs+1.5).toFixed(1)}" fill="${col}" font-size="${fs}" font-weight="700" text-anchor="middle">${best.text}</text>`;
 }
 addPeak(pkObs,xm,L+2,xn-4);
 addPeak(pkFc,xf,xn+4,W-R-2);
 const ribbon=dirRibbon(obs,fc,rg,x);
 const aria=(rg.mode==='48h'?'Wind from 24 hours ago through 24 hours ahead. ':'Wind on a shared clock from 24 hours ago to the end of the forecast. ')+'Solid lines are '+TAG+' measurements. Dashed lines are the NWS forecast, including earlier hours left of now. Arrows point downwind and the letter under each one is where the wind comes from.'
  +(pkObs?` Measured peak ${Math.round(pkObs.g)} mph.`:'')+(pkFc?` Forecast peak ${Math.round(pkFc.g)} mph.`:'');
 ensureChart();
 $('wsvg').innerHTML=`<svg class="axis" viewBox="0 0 ${W} ${H+(ribbon?DR:0)}" preserveAspectRatio="xMinYMin meet" role="img" aria-label="${aria}">${s}${ribbon}</svg>`;
 $('wlg').innerHTML='<span><i class="ws"></i>Speed</span><span><i class="wg"></i>Gust</span><span><i class="fd"></i>Dashed = forecast</span><span><i class="bw"></i>Watch 30+</span><span><i class="ba"></i>Advisory 45+</span><span><i class="bx"></i>Warning 58+</span><span>Arrow points downwind</span>';
 const wa=$('wacc');if(wa)wa.textContent=windMiss(rg);
 lastRg=rg;rows=buildRows(rg,obs,fc);renderTable(rows);
 if(window.LPScrub)LPScrub.restore();
 windNotes();
}
window.redrawWind=drawWind;

const MS=v=>v*2.23694;
async function measured(){
 try{
  const start=new Date(Date.now()-25*HOUR).toISOString().replace('Z','');
  const r=await fetch('https://api.nysmesonet.org/data/dynserv/timeseries2',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({dataset:'nysm',variables:['wspd_sonic','wmax_sonic','wdir_sonic','tair','precip'],start,end:'latest',stations:[STN]})});
  if(!r.ok)throw new Error('HTTP '+r.status);
  const j=(await r.json()).response,tm=j.coords.time.data,dv=j.data_vars;
  const get=(k,i)=>{const v=dv[k]?.data?.[0]?.[i];if(v==null)return null;const sc=dv[k].attrs?.scale_factor??1;return v*sc;};
  const stamp=t=>Date.UTC(+t.slice(0,4),+t.slice(4,6)-1,+t.slice(6,8),+t.slice(9,11),+t.slice(11,13));
  obsPts=tm.map((t,i)=>{const sp=get('wspd_sonic',i),g=get('wmax_sonic',i),d=get('wdir_sonic',i),c=get('tair',i);
   return {t:stamp(t),s:sp==null?null:MS(sp),g:g==null?null:MS(g),d,tf:c==null?null:c*9/5+32};});
  // same 2 m tair series the Next 12 chart already uses, over the 24 h this request covers
  window.LPTempObs=tm.map((t,i)=>{const c=get('tair',i);return {t:stamp(t),v:c==null?null:c*9/5+32};}).filter(o=>ok(o.v));
  window.LPPrecipObs=tm.map((t,i)=>({t:stamp(t),v:get('precip',i)})).filter(o=>ok(o.v));
  obsError='';
 }catch(e){obsError='Measured wind unavailable ('+e.message+')';}
 syncNow();drawWind();window.redrawForecastChart&&window.redrawForecastChart();
}
window.loadWindObs=measured;

function badge(pts){const el=$('wbadge');if(!el)return;const now=Date.now()-HOUR;let pk=null;
 pts.forEach(p=>{if(p.t>=now&&p.t<=now+7*DAY&&ok(p.g)&&(!pk||p.g>pk.g))pk=p;});
 if(!pk||pk.g<30){el.className='';el.textContent='';el.hidden=true;return;}
 const mph=Math.round(pk.g),ms=Math.round(pk.g*0.44704),wh=new Date(pk.t).toLocaleString('en-US',{timeZone:TZ,weekday:'short',hour:'numeric'});
 el.hidden=false;if(pk.g>=45){el.className='wb '+(pk.g>=58?'red':'orange');el.textContent=`Wind advisory-level gusts: up to ${mph} mph (${ms} m/s) ${wh}`;}
 else{el.className='wb yellow small';el.textContent=`Gusty: up to ${mph} mph ${wh}`;}}
window.renderWindFc=function(hr){
 fcPts=(hr||[]).map(h=>{const m=String(h.windSpeed||'').match(/\d+/g);const sp=m?Math.max(...m.map(Number)):null;
  return {t:Date.parse(h.startTime),s:sp,g:h.gust??null,d:DIRS[h.windDirection]??null,c:h.chill??null};}).filter(p=>isFinite(p.t));
 if(fcPts.length)setForecastEnd(fcPts[fcPts.length-1].t);
 badge(fcPts);drawWind();
};
document.addEventListener('click',e=>{
 const b=e.target.closest('#spant button, #wspant button');if(!b)return;
 const m=spanOf(b);if(m)setMode(m);
});
syncChrome();
setTimeout(measured,200);setInterval(measured,5*60*1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)measured();});
})();
