/* Direct MangaBaka CDN cover selection for the private preview. */
(() => {
  const sessions=new Map();
  const detailSources=new Map();
  const knownTitles=new Map();
  const warmRequests=new Map();
  const standard=(width,height)=>width>=160&&height>=216;
  const sourceTimeout=12000;
  const hedgeDelay=1000, maxNetworkLoads=8, maxCachedCovers=600;
  // Hard failures cool down; transient failures get a short retry delay.
  const failedSourceCooldown=12500;
  const cdnMode=()=>window.AEON_CDN_COVERS_MODE===true;
  function original(value){
    try{
      const url=new URL(value,location.href);
      const encoded=url.hostname==='cdn.mangabaka.dev'&&url.pathname.match(/^\/imgproxy\/plain\/x\d+@\d+\/([^/]+)$/)?.[1];
      if(!encoded)return null;
      const base64=encoded.replace(/-/g,'+').replace(/_/g,'/');
      const raw=new URL(atob(base64+'='.repeat((4-base64.length%4)%4)));
      return raw.protocol==='https:'&&['images.mangabaka.dev','s4.anilist.co'].includes(raw.hostname)?raw.href:null;
    }catch{return null;}
  }
  function cdnResize(value,density){
    try{
      const url=new URL(value,location.href);
      if(url.protocol!=='https:')return null;
      if(url.hostname==='cdn.mangabaka.dev'&&/^\/imgproxy\/plain\/x\d+@\d+\//.test(url.pathname))
        return url.href.replace(/\/x\d+@\d+\//,'/x350@'+density+'/');
      if(['images.mangabaka.dev','s4.anilist.co'].includes(url.hostname))
        return 'https://cdn.mangabaka.dev/imgproxy/plain/x350@'+density+'/'+btoa(url.href).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
    }catch{}
    return null;
  }
  function largerSource(value){
    try{
      const url=new URL(original(value)||value,location.href);
      if(url.hostname==='s4.anilist.co'&&url.pathname.includes('/cover/medium/'))
        url.pathname=url.pathname.replace('/cover/medium/','/cover/large/');
      return url.href;
    }catch{return value;}
  }
  function quality(image,override){
    if(!cdnMode())return 0;
    return override===2||override===3?override:2;
  }
  function keyFor(id,density){return cdnMode()?String(id)+':x350@'+(density||2):String(id);}
  function getSession(title,image,densityOverride){
    knownTitles.set(title.id,title);
    const density=quality(image,densityOverride),key=keyFor(title.id,density),base=title.cover;
    let session=sessions.get(key);
    if(!session||session.base!==base){
      const verified=window.AEON_VERIFIED_COVERS?.[title.id];
      const sourceCandidates=[window.AEON_ENGLISH_COVERS?.get(title.id)?.full,verified?.full,detailSources.get(title.id),original(base),base].filter(Boolean);
      // AniList's /cover/large/ URL is not guaranteed to exist just because a
      // /cover/medium/ URL does. Some missing large files return a successful
      // placeholder image (sometimes even another series' art). Use the
      // larger endpoint only when our verified catalogue confirms a larger
      // asset or there is no such size record; otherwise keep the real medium
      // cover and let the MangaBaka default remain the fallback.
      const verifiedMediumOnly=Boolean(verified&&!verified.full&&Number(verified.width)>0&&Number(verified.width)<400);
      const rawCandidates=[];
      for(const source of sourceCandidates){
        const larger=largerSource(source);
        if(!verifiedMediumOnly&&larger!==source&&!rawCandidates.includes(larger))rawCandidates.push(larger);
        if(!rawCandidates.includes(source))rawCandidates.push(source);
      }
      const sizes=[density,density===3?2:3];let sources=[];
      // Try both CDN densities for the best source first. The same MangaBaka
      // catalog image can be reachable through several aliases, so walking
      // every alias before the catalog default can leave a card blank for too
      // long when an upstream variant is missing.
      for(const source of rawCandidates)for(const size of sizes){
        const resized=cdnResize(source,size);
        if(resized&&!sources.includes(resized))sources.push(resized);
      }
      for(const source of rawCandidates){
        if(!source)continue;
        try{
          const url=new URL(source,location.href);
          if(url.protocol==='https:'&&['images.mangabaka.dev','s4.anilist.co'].includes(url.hostname)&&!sources.includes(url.href))sources.push(url.href);
        }catch{}
      }
      if(!cdnMode()){
        const prepared=verified&&standard(verified.width,verified.height)?verified.preview:null;
        const choice=window.AEON_ENGLISH_COVERS?.get(title.id);
        sources.length=0;sources.push(prepared,choice?.url,detailSources.get(title.id),base,choice?.full||choice?.raw);
      }
      let defaultSource=null;
      if(cdnMode()){
        try{
          const url=new URL(base,location.href);
          if(url.protocol==='https:'&&(
            ['images.mangabaka.dev','ap-proxy.mangabaka.dev'].includes(url.hostname)||
            (url.hostname==='cdn.mangabaka.dev'&&/^\/imgproxy\/plain\/x\d+@\d+\//.test(url.pathname))
          ))defaultSource=url.href;
        }catch{}
      }
      if(cdnMode()&&defaultSource){
        const normalized=[...new Set(sources.filter(Boolean).map(value=>new URL(value,location.href).href))]
          .filter(source=>source!==defaultSource);
        // After checking x2 and x3 for the best available source, use the
        // exact MangaBaka catalog image. It is valid even when its source is
        // smaller than our preferred display size, and must not sit behind
        // several duplicate upstream aliases.
        sources=[...normalized.slice(0,2),defaultSource,...normalized.slice(2)];
      }
      session={id:title.id,density,base,defaultSource,good:null,bad:new Map(),retryAt:0,sources:[...new Set(sources.filter(Boolean).map(value=>new URL(value,location.href).href))]};
      sessions.set(key,session);
    }
    return session;
  }
  const coverAssets=new Map(), objectSources=new Map(), networkQueue=[];
  let networkActive=0, cachedWrites=0, cachePromise;
  const openCache=()=>cachePromise ||= Promise.resolve().then(()=>globalThis.caches?.open('aeon-v2-cover-images-v1')).catch(()=>null);
  function sourceFor(value){return objectSources.get(value)||value||null;}
  function selectAsset(source,blob,width,height){
    const existing=coverAssets.get(source);
    if(existing)return existing;
    const url=URL.createObjectURL(blob),asset={url,source,width,height};
    coverAssets.set(source,asset);objectSources.set(url,source);
    // The disk cache owns persistence; keep only a bounded working set of
    // decoded image URLs, and never revoke a URL still used by a DOM image.
    if(coverAssets.size>maxCachedCovers){
      const inUse=new Set([...document.images].map(image=>image.currentSrc||image.src));
      for(const [key,item] of coverAssets){
        if(coverAssets.size<=maxCachedCovers)break;
        if(item===asset||inUse.has(item.url))continue;
        coverAssets.delete(key);objectSources.delete(item.url);URL.revokeObjectURL(item.url);
      }
    }
    return asset;
  }
  async function decodeCover(source,blob){
    const bitmap=await createImageBitmap(blob);
    try{return selectAsset(source,blob,bitmap.width,bitmap.height);}
    finally{bitmap.close();}
  }
  const validAsset=(asset,session)=>standard(asset.width,asset.height)||asset.source===session.defaultSource;
  async function localAsset(source){
    const memory=coverAssets.get(source);
    if(memory)return memory;
    const cache=await openCache();if(!cache)return null;
    try{
      const response=await cache.match(source);if(!response)return null;
      return await decodeCover(source,await response.blob());
    }catch{void cache.delete(source).catch(()=>{});return null;}
  }
  async function persistAsset(source,blob){
    const cache=await openCache();if(!cache)return;
    try{
      await cache.put(source,new Response(blob,{headers:{'Content-Type':blob.type||'image/jpeg'}}));
      if(++cachedWrites%25===0){
        const keys=await cache.keys();
        await Promise.all(keys.slice(0,Math.max(0,keys.length-maxCachedCovers)).map(key=>cache.delete(key)));
      }
    }catch{} // A full/disabled browser cache must not block a good cover.
  }
  function pumpNetwork(){
    while(networkActive<maxNetworkLoads&&networkQueue.length){
      const high=networkQueue.findIndex(job=>job.session.priority==='high');
      // Reserve half the slots for newly visible images.
      if(high<0&&networkActive>=Math.ceil(maxNetworkLoads/2))return;
      const job=networkQueue.splice(high<0?0:high,1)[0];
      if(job.signal.aborted){job.reject(new DOMException('Cancelled','AbortError'));continue;}
      networkActive++;
      void job.run().then(job.resolve,job.reject).finally(()=>{networkActive--;pumpNetwork();});
    }
  }
  function queuedFetch(session,source,signal){
    return new Promise((resolve,reject)=>{
      const run=async()=>{
        const controller=new AbortController();
        const abort=()=>controller.abort();
        signal.addEventListener('abort',abort,{once:true});
        if(signal.aborted)controller.abort();
        const timer=setTimeout(()=>controller.abort(),sourceTimeout);
        try{
          const response=await fetch(source,{signal:controller.signal,mode:'cors',cache:'default',priority:session.priority});
          if(!response.ok)throw Object.assign(Error('Cover HTTP '+response.status),{permanent:[404,410].includes(response.status)});
          const blob=await response.blob(),asset=await decodeCover(source,blob);
          if(!validAsset(asset,session))throw Object.assign(Error('Invalid cover dimensions'),{permanent:true});
          if(!controller.signal.aborted)void persistAsset(source,blob);
          return asset;
        }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
      };
      networkQueue.push({session,run,signal,resolve,reject});pumpNetwork();
    });
  }
  async function resolveCDNCover(title,session){
    // Check the actual image cache before starting CDN work. A successful
    // lower-density fallback is also reused instead of downloading again.
    const ordered=session.good?[session.good,...session.sources.filter(source=>source!==session.good)]:session.sources;
    for(const source of ordered){
      const asset=await localAsset(source);
      if(asset&&validAsset(asset,session)){remember(title.id,source,session.density);return asset.url;}
    }
    if(!ordered.length)throw Object.assign(Error('No cover source'),{permanent:true});
    const candidates=ordered.filter(source=>!session.bad.has(source)||session.bad.get(source)<=Date.now());
    // A recent transient failure is not proof an image is unavailable.
    if(!candidates.length)throw Error('Cover retry pending');
    return new Promise((resolve,reject)=>{
      let cursor=0,active=0,settled=false,timer,transient=false;
      const controllers=new Set();
      function finish(error,asset){
        if(settled)return;settled=true;clearTimeout(timer);
        for(const controller of controllers)controller.abort();
        if(asset){remember(title.id,asset.source,session.density);resolve(asset.url);}
        else reject(error);
      }
      function start(){
        if(settled)return;
        if(cursor>=candidates.length){
          if(!active)finish(Object.assign(Error('Cover sources exhausted'),{permanent:!transient}));
          return;
        }
        if(active>=2)return;
        const source=candidates[cursor++],controller=new AbortController();
        controllers.add(controller);active++;
        queuedFetch(session,source,controller.signal).then(asset=>{
          if(!settled)finish(null,asset);
        },error=>{
          if(settled)return;
          transient ||= !error.permanent;
          session.bad.set(source,Date.now()+(error.permanent?failedSourceCooldown:1000));
          if(session.good===source)session.good=null;
        }).finally(()=>{
          controllers.delete(controller);active--;
          if(!settled){clearTimeout(timer);start();schedule();}
        });
        schedule();
      }
      function schedule(){
        clearTimeout(timer);
        if(!settled&&active<2&&cursor<candidates.length)timer=setTimeout(start,hedgeDelay);
      }
      start();
    });
  }
  function loadCDN(title,session,priority){
    if(priority==='high')session.priority='high';
    else session.priority ||= 'low';
    if(!session.pending)session.pending=resolveCDNCover(title,session).finally(()=>{session.pending=null;});
    return session.pending;
  }
  function nextCandidate(session){
    const now=Date.now();
    for(const [source,until] of session.bad)if(until<=now)session.bad.delete(source);
    let candidates=session.sources.filter(source=>!session.bad.has(source));
    if(!candidates.length&&now>=session.retryAt){session.bad.clear();candidates=session.sources;}
    if(session.good&&!session.bad.has(session.good))candidates=[session.good,...candidates.filter(source=>source!==session.good)];
    return candidates[0]||null;
  }
  function remember(id,value,density){
    if(!value)return;
    const source=sourceFor(value),chosen=density||Number(source.match(/\/x350@(\d+)\//)?.[1])||2,session=sessions.get(keyFor(id,chosen));
    if(!session){detailSources.set(id,source);return;}
    const rank=candidate=>{const index=session.sources.indexOf(candidate);return index<0?session.sources.length:index;};
    if(!session.good||rank(source)<=rank(session.good))session.good=source;
    session.bad.delete(source);
  }
  function reject(id,value,density){
    if(!value)return;
    const source=sourceFor(value),chosen=density||Number(source.match(/\/x350@(\d+)\//)?.[1])||2,session=sessions.get(keyFor(id,chosen));
    if(!session)return;
    session.bad.set(source,Date.now()+failedSourceCooldown);if(session.good===source)session.good=null;session.retryAt=Date.now()+failedSourceCooldown;
  }
  function warmUrl(title,session,url,priority){
    if(warmRequests.has(url))return warmRequests.get(url);
    const promise=new Promise(resolve=>{
      const probe=new Image();probe.decoding='async';probe.fetchPriority=priority==='high'?'high':'low';probe.crossOrigin='anonymous';
      let settled=false;
      const finish=valid=>{
        if(settled)return;settled=true;clearTimeout(timer);
        if(valid){remember(title.id,url,session.density);resolve(true);}
        else{reject(title.id,url,session.density);resolve(false);}
      };
      probe.onload=()=>finish(standard(probe.naturalWidth,probe.naturalHeight)||url===session.defaultSource);
      probe.onerror=()=>finish(false);
      const timer=setTimeout(()=>{probe.removeAttribute('src');finish(false);},sourceTimeout);
      probe.src=url;
    }).finally(()=>warmRequests.delete(url));
    warmRequests.set(url,promise);return promise;
  }
  async function warmSession(title,session,priority){
    let candidate=nextCandidate(session),attempts=0;
    while(candidate&&attempts++<session.sources.length){
      if(await warmUrl(title,session,candidate,priority))return true;
      candidate=nextCandidate(session);
    }
    return false;
  }
  window.AeonCoverStore={
    load(title,image,density,priority='low'){
      const session=getSession(title,image,density);
      if(cdnMode())return loadCDN(title,session,priority);
      const url=nextCandidate(session);
      return url?Promise.resolve(url):Promise.reject(Error('Cover load failed'));
    },
    warm(title,density=2,priority='low'){
      if(!title)return Promise.resolve(false);
      const session=getSession(title,null,density);
      return cdnMode()?loadCDN(title,session,priority).then(()=>true,()=>false):warmSession(title,session,priority);
    },
    register(title){knownTitles.set(title.id,title);},
    isDefaultFallback(id,value,density){
      const session=sessions.get(keyFor(id,density||2));
      return Boolean(session?.defaultSource&&sourceFor(value)===session.defaultSource);
    },
    cdnMode,quality,remember,source:sourceFor,standard,prepared(id){const cover=window.AEON_VERIFIED_COVERS?.[id];return cover&&standard(cover.width,cover.height)?cover.preview:null;},
    preferred(id,image){const title=knownTitles.get(Number(id))||knownTitles.get(id);if(!title)return null;const session=getSession(title,image);return session.good||nextCandidate(session);},
    reject
  };
})();
