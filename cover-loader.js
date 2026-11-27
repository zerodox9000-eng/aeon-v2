/* Direct MangaBaka CDN cover selection for the private preview. */
(() => {
  const sessions=new Map();
  const detailSources=new Map();
  const knownTitles=new Map();
  const warmRequests=new Map();
  const standard=(width,height)=>width>=160&&height>=216;
  const sourceTimeout=2500;
  // Keep a failed source out of rotation long enough to try the next quality
  // and reach MangaBaka's own catalog cover. A shorter cooldown expires while
  // the next 2.5s request is still pending, causing the first broken URL to
  // jump back ahead of the fallback forever.
  const failedSourceCooldown=sourceTimeout*5;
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
  function sourceFor(value){return value||null;}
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
    load(title,image,density){
      if(!cdnMode()){
        const session=getSession(title,image,density),url=nextCandidate(session);
        return url?Promise.resolve(url):Promise.reject(Error('Cover load failed'));
      }
      const session=getSession(title,image,density),url=nextCandidate(session);
      return url?Promise.resolve(url):Promise.reject(Error('Cover load failed'));
    },
    warm(title,density=2,priority='low'){
      if(!title)return Promise.resolve(false);
      const session=getSession(title,null,density);
      return warmSession(title,session,priority);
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
