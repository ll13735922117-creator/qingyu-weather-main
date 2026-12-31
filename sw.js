const name='qingyu-primary-ab2a7dbc98eb'
const root=new URL('./',self.registration.scope)
const core=['./','app.webmanifest','favicon-64.png','apple-touch-icon.png','icon-192.png','icon-512.png','engine.js','place-search.js']
const version='ab2a7dbc98eb'
const key=path=>new URL(path,root).href
async function prepare(){
 const bucket=await caches.open(name)
 const valid=async app=>app.ok&&app.headers.get('content-type')?.includes('text/html')&&(await app.clone().text()).includes('qingyu-primary-ab2a7dbc98eb')
 let app=await fetch(root.href,{cache:'default',redirect:'error'})
 if(!await valid(app)){
   if(app.status===403)throw Error('Page not accessible')
   app=await fetch(root.href,{cache:'no-cache',redirect:'error'})
   if(!await valid(app))throw Error('Unexpected application page')
 }
 const goText=(await app.clone().text()).replaceAll('"./','"../')
 const headers=new Headers(app.headers)
 for(const key of ['content-encoding','content-length','etag','content-md5','content-range','transfer-encoding','digest','content-digest'])headers.delete(key)
 await bucket.put(key('go/'),new Response(goText,{headers}))
 await bucket.put(root.href,app)
 await Promise.all(core.slice(1).map(async file=>{
   const url=key(file)+(file.endsWith('.js')?'?v='+version:'')
   const res=await fetch(url,{cache:file==='app.webmanifest'?'no-cache':'default'})
   if(!res.ok||res.headers.get('content-type')?.includes('text/html'))throw Error('Asset not available '+file)
   await bucket.put(key(file),res)
 }))
 await self.skipWaiting()
}
self.addEventListener('install',e=>e.waitUntil(prepare()))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 const list=await caches.keys()
 await Promise.all(list.filter(n=>(n.startsWith('qingyu-primary-')||(['qingyutianqi.com','www.qingyutianqi.com'].includes(root.hostname)&&n.startsWith('qingyu-globe-')))&&n!==name).map(n=>caches.delete(n)))
 await self.clients.claim()
})()))
const filename=url=>url.pathname.slice(root.pathname.length)
self.addEventListener('fetch',e=>{
 const r=e.request,url=new URL(r.url)
 if(r.method!=='GET'||url.origin!==root.origin||!url.pathname.startsWith(root.pathname))return
 const file=filename(url)
 if((file===''||file==='index.html'||file==='go/'||file==='go/index.html')&&r.mode==='navigate'){
   e.respondWith((async()=>{
      const bucket=await caches.open(name)
      const hit=await bucket.match(file.startsWith('go/')?key('go/'):root.href)
      try{
        const controller=new AbortController()
        const timer=hit?setTimeout(()=>controller.abort(),5500):null
        let res
        try{res=await fetch(r,{signal:controller.signal,cache:'no-cache'})}
        finally{if(timer)clearTimeout(timer)}
        if(res.ok||res.status<500||!hit)return res
      }catch(e){if(!hit)throw e}
      return hit
   })())
   return
 }
 if(url.searchParams.has('v')&&url.searchParams.get('v')!==version)return
 if(core.includes(file)||file==='world.bin'||/^atlas\/(?:bounds|0|[1-9]|1[0-6])\.bin$/.test(file)||/^art\/[a-z0-9-]+\.webp$/i.test(file)){
   // Return the stream immediately. Waiting for cache.put first stalls slow
   // connections and prevents the app from detecting network progress.
   let cached=Promise.resolve()
   const send=(async()=>{
     const bucket=await caches.open(name)
     const hit=await bucket.match(key(file))
     if(hit)return hit
     const response=await fetch(r)
     if(response.ok&&response.type!=='opaque'&&!response.redirected&&!response.headers.get('content-type')?.includes('text/html')){
       cached=bucket.put(key(file),response.clone()).catch(()=>{})
     }
     return response
   })()
   e.respondWith(send)
   e.waitUntil(send.then(()=>cached,()=>{}))
 }
})
