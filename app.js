const URL_='https://api.nysmesonet.org/data/index.php/geojson/nysm/latest';
const WX=window.WX||{},STID=WX.stid||'LKPL';
const $=id=>document.getElementById(id);
const F=c=>c*9/5+32, MPH=m=>m*2.23694, IN=mm=>mm/25.4, INHG=h=>h*0.02953;
const r=(v,d=0)=>v==null||isNaN(v)?'--':(+v).toFixed(d);
const DIRS=['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
const SPOKEN={N:'north',NNE:'north-northeast',NE:'northeast',ENE:'east-northeast',E:'east',ESE:'east-southeast',SE:'southeast',SSE:'south-southeast',S:'south',SSW:'south-southwest',SW:'southwest',WSW:'west-southwest',W:'west',WNW:'west-northwest',NW:'northwest',NNW:'north-northwest'};
const card=d=>d==null||!isFinite(+d)?'':DIRS[Math.round(((+d)%360+360)%360/22.5)%16];
// Arrow points where the wind is blowing; the compass name is where it comes from.
function windNow(dir,mph,gust){
  const arrow=$('warrow'),lab=$('wdir'),cardEl=arrow&&arrow.closest('.windnow');
  $('wind').textContent=`${r(mph)} mph, gust ${r(gust)}`;
  const has=dir!=null&&isFinite(+dir);
  if(!has){if(arrow){arrow.hidden=true;arrow.innerHTML='';}if(lab)lab.textContent='';if(cardEl)cardEl.removeAttribute('aria-label');return;}
  const deg=Math.round(((+dir)%360+360)%360),name=card(deg),to=card((deg+180)%360),rot=(deg+180)%360;
  if(lab)lab.textContent=`${name} · ${deg}°`;
  if(arrow){arrow.hidden=false;arrow.title=`From ${name}, blowing toward ${to}. Arrow points downwind.`;
    arrow.innerHTML=`<svg viewBox="-12 -12 24 24" aria-hidden="true"><g transform="rotate(${rot})"><path d="M0,-9 L5.2,4.4 L0,1.25 L-5.2,4.4 Z" fill="#f4f8ff"/></g></svg>`;}
  if(cardEl)cardEl.setAttribute('aria-label',`Wind from the ${SPOKEN[name]||name} at ${deg} degrees, ${r(mph)} miles per hour, gusting ${r(gust)}. The arrow points downwind, toward the ${SPOKEN[to]||to}.`);
}
function dewC(t,rh){const a=17.625,b=243.04,g=Math.log(rh/100)+a*t/(b+t);return b*g/(a-g);}
function feelsF(tf,rh,mph){
  if(tf<=50&&mph>3)return 35.74+0.6215*tf-35.75*mph**0.16+0.4275*tf*mph**0.16;
  if(tf>=80)return -42.379+2.04901523*tf+10.14333127*rh-.22475541*tf*rh-.00683783*tf*tf-.05481717*rh*rh+.00122874*tf*tf*rh+.00085282*tf*rh*rh-.00000199*tf*tf*rh*rh;
  return tf;}
function slp(p,elev,tc){return p*Math.pow(1-0.0065*elev/(tc+0.0065*elev+273.15),-5.257);}
const ok=v=>v!=null&&v!==''&&!isNaN(v);
const FC=c=>ok(c)?`${r(F(+c))}°F / ${r(c,1)}°C`:'--';
const DFC=d=>ok(d)?`${d*9/5>=0?'+':''}${r(d*9/5,1)}°F / ${d>=0?'+':''}${r(d,1)}°C`:'--';
function sky(w){return w<5?'Dark':w<200?'Overcast':w<600?'Partly sunny':'Sunny';}
function groundSky(p,tf,mph){
  for(const d of ['05','25','50']){
    const ts=$('ts'+d);if(!ts)continue;
    ts.textContent=FC(p['TS'+d]);
    const z=p['FZ'+d],fz=$('fz'+d);if(fz)fz.textContent=ok(z)?(+z===1?'Frozen':'Not frozen'):'--';
    const sm=$('sm'+d);if(sm)sm.textContent=ok(p['SM'+d])?r(p['SM'+d]*100)+'%':'--';}
  if($('srad'))$('srad').textContent=ok(p.SRAD)?`${r(p.SRAD)} W/m² · ${sky(+p.SRAD)}`:'--';
  const dc=ok(p.TAIR)&&ok(p.RELH)&&p.RELH>0?dewC(+p.TAIR,+p.RELH):null;if($('gdew'))$('gdew').textContent=FC(dc);
  let show=false;if($('gfeels')&&ok(p.TAIR)&&ok(p.RELH)&&ok(p.WSPD)){const fl=feelsF(tf,+p.RELH,mph);
    if(Math.abs(fl-tf)>=2){show=true;$('gfeels').textContent=`${r(fl)}°F / ${r((fl-32)*5/9,1)}°C`;}}
  if($('gfeelsc'))$('gfeelsc').hidden=!show;
  const dd=ok(p.TA9M)&&ok(p.TAIR)?p.TA9M-p.TAIR:null;if($('inv'))$('inv').textContent=DFC(dd);
  if($('invn'))$('invn').textContent=dd!=null&&dd>1?'Warmer air above, frost risk in low spots':'';}
async function load(){
  $('err').textContent='';$('time').textContent='Loading…';
  try{
    const res=await fetch(URL_,{cache:'no-store'});if(!res.ok)throw new Error('HTTP '+res.status);
    const j=await res.json();const f=j.features.find(x=>x.properties.STID===STID);if(!f)throw new Error('Station not found');
    window.LKPL={lat:f.geometry.coordinates[1],lon:f.geometry.coordinates[0]};
    const p=f.properties,tf=F(p.TAIR),mph=MPH(p.WSPD||0);
    $('temp').textContent=r(tf)+'°F';$('tempc').textContent=r(p.TAIR)+'°C';
    const fl=feelsF(tf,p.RELH,mph);$('feels').textContent=Math.round(fl)!==Math.round(tf)?'Feels like '+r(fl)+'°F':'\u00a0';
    windNow(p.WDIR,mph,MPH(p.WMAX));
    $('rh').textContent=r(p.RELH)+'%';
    $('dew').textContent=r(F(dewC(p.TAIR,p.RELH)))+'°F';
    $('pres').textContent=`${r(INHG(p.PRES),2)} / ${r(INHG(slp(p.PRES,p.ELEV,p.TAIR)),2)} in`;
    $('p1').textContent=`${r(IN(p.PRECIP6H),2)} / ${r(IN(p.PRECIP1D),2)} in`;
    $('p2').textContent=`${r(IN(p.PRECIP3D),2)} / ${r(IN(p.PRECIP7D),2)} in`;
    // GeoJSON SNOW_DEPTH is meters (0.49 m = 19.3 in). NYC has no snow card and a null reading.
    const snowIn=p.SNOW_DEPTH==null||p.SNOW_DEPTH===''||!isFinite(+p.SNOW_DEPTH)||+p.SNOW_DEPTH<0?null:+p.SNOW_DEPTH/0.0254;
    if($('snow'))$('snow').textContent=snowIn==null?'n/a':r(snowIn,1)+' in';
    window.LPSnowNow=snowIn==null?null:{t:Date.parse(p.TIME)||Date.now(),m:+p.SNOW_DEPTH,inches:snowIn};
    $('elev').textContent=r(p.ELEV*3.28084)+' ft';
    groundSky(p,tf,mph);
    $('time').textContent='Observed '+new Date(p.TIME).toLocaleString('en-US',{timeZone:'America/New_York',weekday:'short',hour:'numeric',minute:'2-digit',month:'short',day:'numeric'})+' ET';
    if(window.redrawForecastChart)window.redrawForecastChart();
  }catch(e){$('err').textContent='Could not load: '+e.message;$('time').textContent='';}
}
$('refresh').onclick=()=>{load();window.loadForecast&&loadForecast(true);window.loadSnowDepth&&loadSnowDepth();window.loadWindObs&&loadWindObs();window.loadWindRose&&loadWindRose();};load();setInterval(load,5*60*1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load();});
if('serviceWorker'in navigator)navigator.serviceWorker.register((window.WX&&window.WX.sw)||'sw.js');
