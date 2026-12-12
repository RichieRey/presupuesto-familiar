const CACHE='presupuesto-rgj-v11';
const ASSETS=[
  '/presupuesto-familiar/',
  '/presupuesto-familiar/index.html',
];

self.addEventListener('install',e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(keys=>
    Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))
  ));
  self.clients.claim();
});

self.addEventListener('fetch',e=>{
  // Network first para Firebase/Google APIs, cache first para el resto
  if(e.request.url.includes('googleapis.com')||e.request.url.includes('accounts.google.com')||e.request.url.includes('firebaseapp.com')||e.request.url.includes('firebaseio.com')){
    e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));
  } else {
    e.respondWith(
      fetch(e.request).then(res=>{
        const clone=res.clone();
        caches.open(CACHE).then(c=>c.put(e.request,clone));
        return res;
      }).catch(()=>caches.match(e.request,{ignoreSearch:true})) // ?gasto=1 sin conexión abre la página guardada
    );
  }
});
