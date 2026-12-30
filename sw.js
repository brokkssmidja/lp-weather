const C='lpw-v39',FILES=['./','index.html','accuracy.html','app.js','forecast.js','wind.js','rose.js','next12.js','summary.js','accuracy.js','manifest.json','icon-192.png','icon-512.png','webcams/index.html'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)));self.skipWaiting();});
self.addEventListener('activate',e=>e.waitUntil(clients.claim()));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('lpw-')&&x!==C&&x!=='lpw-api').map(x=>caches.delete(x))))));
// /nyc/ has its own worker (nycw-*). Never read or write it from lpw-*.
function nycPath(p){
 const scope=new URL(self.registration.scope).pathname;
 let path=p;try{path=new URL(p,self.location.origin).pathname;}catch(err){return false;}
 if(!path.startsWith(scope))return false;
 const rel=path.slice(scope.length);return rel==='nyc'||rel.startsWith('nyc/');
}
function nycClient(e){
 if(!e.clientId)return Promise.resolve(false);
 return clients.get(e.clientId).then(c=>!!(c&&nycPath(c.url))).catch(()=>false);
}
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
 if(nycPath(u.pathname))return;
 if(u.hostname==='api.weather.gov'){e.respondWith(nycClient(e).then(skip=>skip?fetch(e.request):fetch(e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open('lpw-api').then(c=>c.put(e.request,cp));}return r;}).catch(()=>caches.match(e.request).then(m=>m||Response.error()))));return;}
 if(u.origin!==location.origin)return;
 const scope=new URL(self.registration.scope).pathname;if(!u.pathname.startsWith(scope))return; // never touch sibling apps' paths
 e.respondWith(nycClient(e).then(skip=>skip?fetch(e.request):fetch(e.request,{cache:'no-cache'}).then(r=>{const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp));return r;}).catch(()=>caches.match(e.request))));});
