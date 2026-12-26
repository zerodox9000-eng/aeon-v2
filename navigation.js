(() => {
  const DETAIL_EASING = 'cubic-bezier(.32,0,.2,1)';
  // Sampled from the same publisher favicons shown on the buttons.
  const readingServiceColors = {
    'lezhinus.com':'#ee9191', 'tapas.io':'#eed791', 'webtoons.com':'#91eebf',
    'manta.net':'#9191ee', 'tappytoon.com':'#91eed7', 'toomics.com':'#ee9191',
    'daycomics.com':'#ee9191', 'lalatoon.com':'#ee9191', 'lezhinx.com':'#c6cbd5',
    'inkr.com':'#eed791', 'toptoon.com':'#ee9191', 'comikey.com':'#eeee91',
    'webnovel.com':'#91d7ee', 'mangatoon.mobi':'#ee9191', 'webcomicsapp.com':'#eed791',
    'ebookrenta.com':'#ee91bf', 'mangaplaza.com':'#eed791', 'coolmic.me':'#9191ee',
    'honeytoon.com':'#eed791', 'namicomi.com':'#91d7ee'
  };
  const ownedMotions = new Map();
  let ownedFrame = 0;
  function requestMotionFrame() {
    if (!ownedFrame && ownedMotions.size) ownedFrame=requestAnimationFrame(stepOwnedMotions);
  }
  function stepOwnedMotions(now) {
    ownedFrame=0;
    const advanced=new Set();
    for (const [animation,state] of [...ownedMotions]) {
      const clock=state.clock;
      if(!advanced.has(clock)){
        advanced.add(clock);
        if(clock.held){clock.last=now;clock.time=0;}
        else if(clock.start===null){clock.start=now;clock.last=now;clock.time=0;}
        else {clock.time+=Math.min(32,Math.max(0,now-clock.last));clock.last=now;}
      }
      // A slow first paint must hold a pose, never skip most of the entrance.
      const elapsed=clock.time+state.offset;
      animation.currentTime=Math.min(state.end,elapsed);
      if (elapsed>=state.end) {
        ownedMotions.delete(animation);
        animation.playbackRate=1;
        state.finish();
      }
    }
    // Restore receiving slots on our clock, even if a browser drops an
    // Animation.finished notification after pausing or switching documents.
    for(const clock of advanced)if(clock.onComplete && clock.time>=clock.completeAt){
      const complete=clock.onComplete;clock.onComplete=null;complete();
    }
    requestMotionFrame();
  }
  function animateOwned(element,frames,options,clock={start:null}) {
    const animation=element.animate(frames,options);
    const nativePause=animation.pause.bind(animation),nativeCancel=animation.cancel.bind(animation),nativeFinish=animation.finish.bind(animation);
    animation.effect.updateTiming(options);
    animation.playbackRate=1;nativePause();animation.currentTime=0;
    animation.id='aeon-app-clock';
    const state={clock,offset:0,end:Number(animation.effect.getComputedTiming().endTime),finish:nativeFinish};
    animation.pause=()=>{ownedMotions.delete(animation);nativePause();};
    animation.play=()=>{
      state.offset=Number(animation.currentTime)||0;state.clock={start:null};nativePause();ownedMotions.set(animation,state);requestMotionFrame();
    };
    animation.cancel=()=>{ownedMotions.delete(animation);nativeCancel();};
    animation.finish=()=>{ownedMotions.delete(animation);animation.playbackRate=1;nativeFinish();};
    ownedMotions.set(animation,state);requestMotionFrame();
    return animation;
  }
  const nextPaint = () => new Promise(resolve=>requestAnimationFrame(resolve));
  function primedMotionClock() {
    const clock={start:null,time:0,held:true};
    // New text must paint at its source pose before any shared element moves.
    // The cover already has a painted image; the flight's text layer is new.
    void (async()=>{await nextPaint();await nextPaint();clock.held=false;clock.start=null;})();
    return clock;
  }
  const motionVisibility=new Map();
  function hideMotionElement(owner,element,allowFeed=false) {
    if(!element || (!allowFeed && element.closest('.surface')) || owner.hidden.includes(element))return;
    const doc=element.ownerDocument;
    if(doc!==document && !doc.getElementById('aeon-motion-visibility')){
      const style=doc.createElement('style');style.id='aeon-motion-visibility';
      style.textContent='[data-aeon-motion-hidden]{opacity:0!important;will-change:opacity}';doc.head.append(style);
    }
    let entry=motionVisibility.get(element);
    if(!entry){entry={owners:new Set()};motionVisibility.set(element,entry);}
    entry.owners.add(owner);owner.hidden.push(element);element.setAttribute('data-aeon-motion-hidden','');
  }
  function restoreMotionElements(owner) {
    for(const element of owner.hidden){
      const entry=motionVisibility.get(element);if(!entry)continue;
      entry.owners.delete(owner);
      if(!entry.owners.size){element.removeAttribute('data-aeon-motion-hidden');motionVisibility.delete(element);}
    }
    owner.hidden.length=0;
  }
  function restoreOrphanedMotionElements() {
    for(const element of motionVisibility.keys())element.removeAttribute('data-aeon-motion-hidden');
    motionVisibility.clear();
  }
  const data = window.AEON_NAV_DATA;
  const groups = new Map(data.groups.map(group => [group.id, group]));
  const feeds = data.feeds;
  const titles = data.titles;
  const allTitles = Object.values(titles);
  // The image proxy can return a decodable fallback with a 404 status.
  const confirmedPlaceholderCovers = new Set(window.AEON_LISTING_PLACEHOLDERS);
  function hasListingCover(title) {
    const cover = title?.cover?.trim();
    if (!cover) return false;
    const original = originalCoverUrl(cover) || cover;
    try {
      const url = new URL(original, location.href);
      if (confirmedPlaceholderCovers.has(url.href)) return false;
      return !/(?:^|\/)(?:no[-_]?cover|no[-_]?image|cover[-_]?placeholder|default[-_]?cover)(?:[-_.\/]|$)/i.test(url.pathname);
    } catch {
      return false;
    }
  }
  function eligibleFeedIds(feedId, ids) {
    const definition=window.AEON_NAV_RULES?.feeds[feedId];
    // A stale derived feed can predate a verified source redirect or tag
    // correction. Apply only those known corrections at the display boundary.
    const filters=definition?.filters||{};
    const sourceModes=filters.sourceModes?.length?filters.sourceModes:[filters.sourceMode];
    const nonAniListOnly=sourceModes.length===1&&sourceModes[0]==='non-anilist';
    const idsPresent=new Set(ids.map(Number));
    const safeIds=ids.filter(value=>{
      const id=Number(value);
      if(id===613266&&filters.excludeTagIds?.includes(4))return false;
      if(id===613425||id===613910||id===613913){
        if(nonAniListOnly)return false;
        if(id!==613425&&idsPresent.has(613425))return false;
      }
      return true;
    });
    if (definition?.kind !== "logic" || !definition.sort.some(rule => rule.metric === "mangabakaLatestRank")) return safeIds;
    return safeIds.filter(id => hasListingCover(titles[id]));
  }
  function originalCoverUrl(value) {
    try {
      const url=new URL(value,location.href);
      const encoded=url.hostname==='cdn.mangabaka.dev'&&url.pathname.match(/^\/imgproxy\/plain\/x\d+@\d+\/([^/]+)$/)?.[1];
      if(encoded){const raw=new URL(atob(encoded.replace(/-/g,'+').replace(/_/g,'/')));if(raw.protocol==='https:')return raw.href;}
      return url.protocol==='https:'?url.href:null;
    }catch{return null;}
  }
  const previewTitle=t=>({id:t.id,name:t.display_title,cover:t.cover,fr:t.analytics?.fanFavouriteDiscoveryPercentile??null,pop:t.analytics?.popularityPercentile??null,year:t.published?.start_date?.slice(0,4)||t.year,status:t.status,chapters:t.total_chapters,creator:t.authors?.[0]||'',description:(t.description||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').slice(0,360)});
  const navigationKey = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  const findGroup = name => data.groups.find(group => group.name === name);
  const discover = findGroup('DISCOVER');
  const trending = findGroup('TRENDING');
  const pretty = name => name.toLowerCase().replace(/(^|\s)\S/g, letter => letter.toUpperCase());
  const icon = name => {
    const span = document.createElement('span');
    span.innerHTML = window.AEON_ICONS[name] || '';
    return span;
  };
  function el(tag, className, children = []) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    for (const child of [children].flat()) {
      if (child !== null && child !== undefined) element.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return element;
  }
  function button(label, action, className = '', iconName) {
    const element = el('button', className, [iconName && icon(iconName), label]);
    element.type = 'button';
    element.onclick = action;
    return element;
  }
  function updateDateLabel(value, now = new Date()) {
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!(value instanceof Date) && !match) return String(value);
    const [year, month, day] = value instanceof Date
      ? [value.getFullYear(),value.getMonth(),value.getDate()]
      : [Number(match[1]),Number(match[2])-1,Number(match[3])];
    const date = Date.UTC(year, month, day);
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((today-date)/86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days === 2 || days === 3) return days+' days ago';
    if (days < 0) return 'Upcoming';
    const monday = today - ((now.getDay()+6)%7)*86400000;
    if (date >= monday) return 'This week';
    if (date >= monday-7*86400000) return 'Last week';
    if (year === now.getFullYear() && month === now.getMonth()) return 'Earlier this month';
    const months = (now.getFullYear()-year)*12 + now.getMonth()-month;
    if (months === 1) return 'Last month';
    if (months < 12) return months+' months ago';
    const years = Math.max(1,Math.floor(months/12));
    return years === 1 ? 'Last year' : years+' years ago';
  }
  function navigationModelCache(value) {
    return new Promise(resolve => {
      const request = indexedDB.open('aeon-v2-navigation', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('models');
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('models', value ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('models');
        const operation = value ? store.put(value, 'current') : store.get('current');
        let result = null;
        operation.onsuccess = () => { result = value || operation.result || null; };
        transaction.oncomplete = () => { db.close(); resolve(result); };
        transaction.onerror = transaction.onabort = () => { db.close(); resolve(null); };
      };
    });
  }
  function navigationModelKey(runtime, rules) {
    let hash = 2166136261;
    for (const character of JSON.stringify(rules)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
    return '3:frontend-catalog-overrides:' + runtime.syncMeta?.versionHash + ':' + (hash >>> 0);
  }
  function compatibleNavigationSnapshot(model,rules) {
    if(!model?.titles||!model?.ids||!rules)return false;
    const match=String(model.key||'').match(/^(?:1:|[23]:frontend-catalog-overrides:)(.*):([0-9]+)$/);
    if(!match)return false;
    // Earlier app releases used the same snapshot shape. Their results can
    // stay on screen during an upgrade, but never satisfy the new cache key.
    return navigationModelKey({syncMeta:{versionHash:match[1]}},rules).endsWith(':'+match[2]);
  }
  const coverLoads = new Map();
  const coverOwners = new WeakMap();
  const surfaceCoverObservers = new Map();
  const surfaceVisibleCoverObservers = new Map();
  const startupCoverBudget=new WeakMap();
  function coverInLoadBand(img,surface=img.closest('.surface')) {
    const image=img.getBoundingClientRect();
    if(!image.width||!image.height)return false;
    const root=surface?.getBoundingClientRect();
    const top=Math.max(0,root?.top??0),bottom=Math.min(window.innerHeight,root?.bottom??window.innerHeight);
    const left=Math.max(0,root?.left??0),right=Math.min(window.innerWidth,root?.right??window.innerWidth);
    return image.bottom>=top-1100&&image.top<=bottom+1100&&image.right>=left-700&&image.left<=right+700;
  }
  function coverIsVisible(img) {
    const image=img.getBoundingClientRect(),surface=img.closest('.surface'),root=surface?.getBoundingClientRect();
    const top=Math.max(0,root?.top??0),bottom=Math.min(window.innerHeight,root?.bottom??window.innerHeight);
    const left=Math.max(0,root?.left??0),right=Math.min(window.innerWidth,root?.right??window.innerWidth);
    return image.bottom>top&&image.top<bottom&&image.right>left&&image.left<right;
  }
  const coverWarmers=new Map();
  function warmCover(id,density=2,priority='low'){
    if(!window.AeonCoverStore.cdnMode?.())return;
    const title=titles[id];if(!title||coverWarmers.has(id+':'+density)||coverWarmers.size>=(priority==='background'?12:32))return;
    const key=id+':'+density,marker={};coverWarmers.set(key,marker);
    const finish=()=>{if(coverWarmers.get(key)===marker)coverWarmers.delete(key);};
    void window.AeonCoverStore.warm(title,density,'low').then(finish,finish);
  }
  function startupCover(img,title,phone) {
    const remaining=startupCoverBudget.get(phone)??4;
    if(remaining<=0)return null;
    const bounds=img.getBoundingClientRect(),viewport=phone.getBoundingClientRect();
    if(!bounds.width||!bounds.height||bounds.top>=viewport.bottom||bounds.bottom<=viewport.top||
      bounds.left>=viewport.right||bounds.right<=viewport.left)return null;
    const path=window.AEON_ENGLISH_COVERS?.get(title.id)?.url||window.AeonCoverStore.prepared(title.id);
    if(!path)return null;
    const url=new URL(path,location.href);
    if(url.origin!==location.origin)return null;
    startupCoverBudget.set(phone,remaining-1);
    return url.href;
  }

  const coverIntersection = entries => {
    for (const observed of entries) {
      const img=observed.target,load=coverLoads.get(img);
      if (!load) continue;
      const wasNear=load.near,entering=observed.isIntersecting&&!wasNear;
      load.near=observed.isIntersecting;
      if(!load.near&&wasNear&&window.AeonCoverStore.cdnMode?.()){
        load.visible=false;
        load.suspend();
      }else if(load.near&&(load.state==='waiting'||(entering&&load.state==='failed'))){
        if(entering)load.round=0;
        load.start();
      }
    }
  };
  // A second, exact viewport observer is independent of the prefetch band.
  // It promotes an already-pending thumbnail as soon as the user sees it.
  const coverVisibility = entries => {
    for(const observed of entries){
      const img=observed.target,load=coverLoads.get(img);
      if(!load)continue;
      const entering=observed.isIntersecting&&!load.visible;
      load.visible=observed.isIntersecting;
      if(!window.AeonCoverStore.cdnMode?.()||load.state==='loaded')continue;
      if(load.visible){
        load.near=true;
        if(load.state==='loading'){
          img.fetchPriority='high';
          window.AeonCoverStore.setPriority?.(load.titleId,img,load.quality,'high');
        }else if(load.state==='waiting'||(entering&&load.state==='failed')){
          load.round=0;load.start();
        }
      }else if(load.state==='loading'){
        img.fetchPriority='low';
        window.AeonCoverStore.setPriority?.(load.titleId,img,load.quality,'low');
      }
    }
  };
  const coverObserver = new IntersectionObserver(coverIntersection, {rootMargin:'1100px 700px'});
  const coverVisibleObserver = new IntersectionObserver(coverVisibility);
  function observeCover(img) {
    const load=coverOwners.get(img);
    if(!load||!img.isConnected)return;
    coverLoads.set(img,load);
    const surface=img.closest('.surface');
    let observer=coverObserver,visibleObserver=coverVisibleObserver;
    if(surface){
      if(!surfaceCoverObservers.has(surface))surfaceCoverObservers.set(surface,new IntersectionObserver(coverIntersection,{root:surface,rootMargin:'1100px 700px'}));
      if(!surfaceVisibleCoverObservers.has(surface))surfaceVisibleCoverObservers.set(surface,new IntersectionObserver(coverVisibility,{root:surface}));
      observer=surfaceCoverObservers.get(surface);visibleObserver=surfaceVisibleCoverObservers.get(surface);
    }
    if(load.observer!==observer)load.observer?.unobserve(img);
    if(load.visibleObserver!==visibleObserver)load.visibleObserver?.unobserve(img);
    load.observer=observer;load.visibleObserver=visibleObserver;
    load.near=coverInLoadBand(img,surface);load.visible=coverIsVisible(img);
    observer.observe(img);visibleObserver.observe(img);
    if(load.state==='loading'&&window.AeonCoverStore.cdnMode?.())
      window.AeonCoverStore.setPriority?.(load.titleId,img,load.quality,load.visible?'high':'low');
    if(img.complete&&img.naturalWidth)img.onload();
    else if(load.near&&['waiting','failed'].includes(load.state))load.start();
  }
  function pruneCoverLoads() {
    for (const [img, load] of coverLoads) {
      if (!img.isConnected) {
        load.suspend();load.observer?.unobserve(img);load.visibleObserver?.unobserve(img);coverLoads.delete(img);
      }
    }
    for (const [surface, observer] of surfaceCoverObservers) if (!surface.isConnected) {observer.disconnect();surfaceCoverObservers.delete(surface);}
    for (const [surface, observer] of surfaceVisibleCoverObservers) if (!surface.isConnected) {observer.disconnect();surfaceVisibleCoverObservers.delete(surface);}
  }
  let lastCoverRecovery = -Infinity;
  function recoverCovers() {
    if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (performance.now() - lastCoverRecovery < 500) return;
    lastCoverRecovery = performance.now();
    pruneCoverLoads();
    for (const load of coverLoads.values()) {
      if (!load.near) continue;
      if (['failed', 'fallback', 'waiting'].includes(load.state) ||
          (load.state === 'loading' && performance.now() - load.started > 30000)) {
        if(load.state==='loading')load.suspend();
        load.round = 0; load.start();
      }
    }
  }
  window.addEventListener('online', recoverCovers);
  window.addEventListener('pageshow', recoverCovers);
  window.addEventListener('focus', recoverCovers);
  document.addEventListener('visibilitychange', recoverCovers);
  const coverAccents = new Map();
  const coverAccentRequests = new Map();
  const accentQueue = new Map();
  let activeCoverAccents = 0;

  function sampleCoverAccent(img) {
    try{
      const canvas=document.createElement('canvas');
      canvas.width=16;canvas.height=20;
      const context=canvas.getContext('2d');
      context.drawImage(img,0,0,16,20);
      const pixels=context.getImageData(0,0,16,20).data;
      return window.AeonPickCoverAccent(pixels);
    }catch{return null;}
  }

  function pumpCoverAccents() {
    while(activeCoverAccents<3&&accentQueue.size){
      const first=accentQueue.entries().next().value;
      const priority=[...accentQueue].find(([,job])=>job.priority);
      if(!priority&&activeCoverAccents>=2)return;
      const [url,job]=priority||first;
      accentQueue.delete(url);
      if(!job.priority&&!job.img.isConnected){job.resolve(null);continue;}
      activeCoverAccents++;
      const sample=window.AeonAndroid||window.AEON_STATIC_HOSTING
        ? fetch(window.AeonAndroid?'/aeon-cover-image?src='+encodeURIComponent(url):url,{signal:AbortSignal.timeout(9000)})
          .then(async response=>{
            if(!response.ok)return null;
            const image=await createImageBitmap(await response.blob());
            try{return sampleCoverAccent(image);}finally{image.close();}
          })
        : fetch('/aeon-cover-accent/'+encodeURIComponent(job.id)+'?palette=8&src='+encodeURIComponent(url),{signal:AbortSignal.timeout(9000)})
          .then(response=>response.ok?response.json():null)
          .then(result=>result?.color||null);
      void sample.then(job.resolve)
        .catch(()=>job.resolve(null))
        .finally(()=>{activeCoverAccents--;pumpCoverAccents();});
    }
  }

  function prepareCoverAccent(img,id,priority=false) {
    const url=img?.currentSrc;
    if(!url||!img.complete||!img.naturalWidth)return Promise.resolve(null);
    const cached=coverAccents.get(url);
    if(cached)return Promise.resolve(cached);
    if(coverAccentRequests.has(url)){
      const queued=accentQueue.get(url);
      if(priority&&queued){
        queued.priority=true;
        accentQueue.delete(url);
        const waiting=[...accentQueue];
        accentQueue.clear();accentQueue.set(url,queued);
        for(const entry of waiting)accentQueue.set(...entry);
        pumpCoverAccents();
      }
      return coverAccentRequests.get(url);
    }
    const color=sampleCoverAccent(img);
    if(color){
      coverAccents.set(url,color);
      return Promise.resolve(color);
    }
    const pending=new Promise(resolve=>accentQueue.set(url,{img,id,priority,resolve})).then(result=>{
      coverAccentRequests.delete(url);
      if(result)coverAccents.set(url,result);
      return result;
    });
    coverAccentRequests.set(url,pending);
    pumpCoverAccents();
    return pending;
  }

  const accentObserver = new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(!entry.isIntersecting)continue;
      const img=entry.target;
      accentObserver.unobserve(img);
      const poster=img.closest(':is(.local-feed-results,.updates-grid,.live-zone-grid,.live-zone-rec-target) .poster');
      if(!poster)continue;
      const source=img.currentSrc;
      void prepareCoverAccent(img,img.dataset.accentTitleId).then(color=>{
        if(color&&poster.contains(img)&&img.currentSrc===source){
          poster.style.setProperty('--feed-cover-accent',color);
        }
      });
    }
  });
  function cardHeading(card) {
    return card?.querySelector('.book-title')||card?.closest('.feed-showcase-slide')?.querySelector('.feed-showcase-title')
      ||(card?.dataset.spotlightSlot==='0'?card.closest('.cover-spotlight')?.querySelector('.cover-spotlight-caption'):null);
  }
  function image(title, className = '') {
    const img = document.createElement('img');
    img.alt = title.name;
    img.className = ('cover-image '+className).trim();
    img.loading = 'lazy';
    img.decoding = 'async';
    if(window.AeonCoverStore.cdnMode?.())img.crossOrigin='anonymous';
    img.style.opacity='0';
    if(window.AeonCoverStore.cdnMode?.())window.AeonCoverStore.register(title);
    const load = {
      titleId:title.id,state:'waiting',near:false,visible:false,round:0,timer:null,started:0,ticket:0,
      stop(){clearTimeout(this.timer);this.timer=null;},
      release(){window.AeonCoverStore.release?.(title.id,img,this.quality);},
      suspend(){
        this.stop();this.ticket++;this.release();
        if(this.state!=='loaded'){this.state='waiting';img.dataset.coverState='waiting';}
      },
      start(knownUrl){
        this.stop();
        if(!img.isConnected||(!this.near&&!knownUrl)){this.state='waiting';return;}
        if(img.dataset.coverPaint==='ready')return;
        const starting=img.closest('.runtime-starting');
        const cdnMode=window.AeonCoverStore.cdnMode?.()===true;
        this.quality=window.AeonCoverStore.quality?.(img)||0;
        if(cdnMode)img.dataset.coverQuality=String(this.quality);
        const warm=!cdnMode&&starting&&startupCover(img,title,starting);
        if(starting&&!warm&&!cdnMode){this.state='waiting';return;}
        this.visible=coverIsVisible(img);
        const priority=cdnMode?(this.visible?'high':'low'):'auto';
        if(warm){knownUrl=warm;img.fetchPriority='low';}
        else img.fetchPriority=priority;
        const ticket=++this.ticket;this.state='loading';this.started=performance.now();img.dataset.coverState='loading';
        void (knownUrl?Promise.resolve(knownUrl):window.AeonCoverStore.load(title,img,this.quality,priority)).then(url=>{
          if(ticket!==this.ticket||!img.isConnected)return;
          img.loading='eager';
          if(window.AeonCoverStore.cdnMode?.()){
            const source=window.AeonCoverStore.source?.(url)||url;
            img.dataset.coverSourceUrl=source;
            try{const parsed=new URL(source,location.href);if(parsed.hostname==='cdn.mangabaka.dev')img.dataset.coverSourceKey=parsed.pathname.split('/').at(-1)||'';}catch{}
          }
          if(knownUrl&&img.src===url)img.removeAttribute('src');
          img.src=url;
          if(img.complete&&img.naturalWidth){img.onload();return;}
          if(cdnMode&&!url.startsWith('blob:'))this.timer=setTimeout(()=>{
            if(ticket!==this.ticket||!img.isConnected||img.dataset.coverState!=='loading'||(img.complete&&img.naturalWidth))return;
            window.AeonCoverStore.reject(title.id,img.dataset.coverSourceUrl||url,this.quality);
            img.removeAttribute('src');delete img.dataset.coverSourceUrl;this.state='waiting';img.dataset.coverState='waiting';
            this.start();
          },2500);
        }).catch(error=>{if(ticket===this.ticket&&img.isConnected)this.failed(error);});
      },
      failed(error){
        this.stop();this.release();this.state='failed';img.dataset.coverState='failed';
        img.parentElement?.classList.remove('cover-source-unavailable');
        if(!error?.permanent&&this.near&&(this.visible||this.round<2)&&document.visibilityState!=='hidden'&&navigator.onLine!==false){
          const delays=[1100,2000];
          this.timer=setTimeout(()=>{
            if(this.near&&(coverIsVisible(img)||this.round<=2))this.start();
          },delays[Math.min(this.round++,delays.length-1)]);
        }
      }
    };
    img.onload=()=>{
      if(!img.naturalWidth)return;
      const source=img.dataset.coverSourceUrl||img.currentSrc||img.src;
      const mangaBakaDefault=window.AeonCoverStore.isDefaultFallback?.(title.id,source,load.quality)===true;
      if(!mangaBakaDefault&&!window.AeonCoverStore.standard(img.naturalWidth,img.naturalHeight)){img.onerror();return;}
      img.parentElement?.classList.remove('cover-source-unavailable');
      window.AeonCoverStore.remember(title.id,source,load.quality);
      load.stop();load.release();load.state='loaded';img.dataset.coverState='loaded';img.dataset.coverPaint='ready';img.style.opacity='1';
      if(img.closest('.poster')){img.dataset.accentTitleId=String(title.id);accentObserver.observe(img);}
    };
    img.onerror=()=>{
      const failed=img.dataset.coverSourceUrl||img.currentSrc||img.src;img.style.opacity='0';delete img.dataset.coverPaint;delete img.dataset.coverSourceUrl;
      window.AeonCoverStore.reject(title.id,failed,load.quality);load.state='waiting';load.start();
    };
    coverLoads.set(img, load);
    coverOwners.set(img,load);
    queueMicrotask(() => observeCover(img));
    return img;
  }
  const hubs = [
    { name: 'Trending', caption: 'Audience growth this week', names: ['TRENDING'] },
    { name: 'Rankings', caption: 'Fan Rank and audience tiers', names: ['DISCOVER', 'RANKINGS', 'UNDERRATED'] },
    { name: 'Hidden gems', caption: 'Under-discovered and underrated', names: ['UNDERRATED'] },
    { name: 'Stories & tropes', caption: 'Characters, themes and settings', names: ['CHARACTER TYPES', 'NARRATIVE TROPES', 'SETTINGS', 'LOCATION', 'GENRE COMBOS', 'OCCUPATIONS', 'RELATIONSHIP', 'THEME', 'SPECIES & CREATURES', 'CUSTOM TAG FEEDS'] },
    { name: 'New & finished', caption: 'Release years, completions and listings', names: ['UPDATES', 'Release years'] },
    { name: 'Rising', caption: 'Audience, favourites and rank gains', names: ['RISING', 'GROWTH'] },
    { name: 'Audiences', caption: 'Demographics, OEL and adaptations', names: ['DEMOGRAPHICS TRENDS', 'OEL', 'NOVEL BASED'] },
    { name: 'All feeds', caption: 'Every family and saved discovery rule', names: [] }
  ].map(hub => ({ ...hub, groups: data.groups.filter(group => hub.names.includes(group.name)).map(group => {
    if (group.name !== 'UNDERRATED') return group;
    const overhyped = id => /OVERHYPED|OVERRATED/i.test(feeds[id].name);
    return { ...group, name: hub.name === 'Rankings' ? 'Audience vs Fan Rank' : group.name,
      feeds: group.feeds.filter(id => hub.name === 'Rankings' ? overhyped(id) : !overhyped(id)) };
  }).filter(group => group.feeds.length) }));

  class Preview {
    constructor(index, title, description, start) {
      this.index = index;
      this.stack = [{ ...start, query: '', y: 0, rails: {}, limit: 60 }];
      this.feedColumns = localStorage.getItem('aeon-cover-columns')==='3'?3:2;
      this.seedDiscoveryLayout();
      try{this.feedOverrides=JSON.parse(localStorage.getItem('aeon-preview-feed-overrides')||'{}');}catch{this.feedOverrides={};}
      for(const [id,source] of Object.entries(window.AEON_NAV_RULES.feeds))if(id.startsWith('release-')&&!this.feedOverrides[id]){
        const definition=structuredClone(source),year=Number(id.slice(-4));
        definition.name=feeds[id].name;definition.description=feeds[id].description;
        definition.filters.metricRanges=[...(definition.filters.metricRanges||[]).filter(range=>range.metric!=='year'),{id:'preset:release-year:'+year,metric:'year',min:year,max:year}];
        definition.filters.dateField='none';definition.filters.rolling={mode:'none',amount:7,unit:'days'};
        window.AEON_NAV_RULES.feeds[id]=definition;
      }
      for(const definition of Object.values(this.feedOverrides))if(window.AEON_NAV_RULES.feeds[definition.id]){
        window.AEON_NAV_RULES.feeds[definition.id]=definition;this.feedMetadata(definition);
      }
      for (const [id, feed] of Object.entries(feeds)) feed.ids = eligibleFeedIds(id, feed.ids);
      this.initLayouts();
      data.collections=[];
      window.aeonLoadingFeedOptions=()=>this.loadingFeeds();
      window.aeonLoadingFeedPicks=id=>this.loadingFeedPicks(id);
      window.aeonLoadingCoverAccent=(image,id)=>prepareCoverAccent(image,id,true);
      this.pins = [];
      this.saved = new Set();
      this.recents = [];
      this.englishOnly = localStorage.getItem('aeon-preview-official-english-only') === 'true';
      this.officialTitleIds = new Set();
      this.selection = null;
      this.collectionVersion = 0;
      window.AeonActivityApi.isCatalogueManhwa=id=>this.activityTitles().get(id)?.type==='manhwa';
      this.activityFeed = new window.AeonActivityFeed();
      this.activityUsers = new Map();this.activityFavouriteFeeds=new Map();this.activityFollowingFeeds=new Map();this.activityFollowVersion=0;
      try{this.activityFollows=JSON.parse(localStorage.getItem('aeon-activity-follows-v1')||'null');}catch{}
      try{this.activityFollowingDirty=JSON.parse(localStorage.getItem('aeon-activity-following-dirty')||'{}');}catch{this.activityFollowingDirty={};}
      this.activityFollows={users:Array.isArray(this.activityFollows?.users)?this.activityFollows.users:[],titles:Array.isArray(this.activityFollows?.titles)?this.activityFollows.titles:[]};
      try{this.activitySelf=JSON.parse(localStorage.getItem('aeon-activity-self')||'null');}catch{}
      this.pages = new Map();
      this.layoutPages = new Map();
      this.historyEntries = new Map();
      const restored = history.state?.aeonNavigation;
      this.resumeFromHistory=Boolean(restored?.stack?.length);
      window.aeonResumeFromHistory=this.resumeFromHistory;
      if (restored?.stack?.length) {
        const stack=restored.stack.filter(route=>!['activity','reading'].includes(route.type));
        if(stack.length)this.stack=structuredClone(stack);
      }
      this.historyKey = restored?.key || navigationKey();
      history.scrollRestoration = 'manual';
      window.addEventListener('popstate', event => {
        const destination = event.state?.aeonNavigation;
        if(this.dismissSearchKeyboardOnBack(destination))return;
        if(this.coverViewer&&!event.state?.aeonCoverViewer){this.closeCoverViewer();if(destination?.key===this.historyKey)return;}
        if(this.activityFollowPicker&&destination?.key===this.historyKey&&!event.state?.aeonActivityFollowPicker){
          const picker=this.activityFollowPicker;if(!picker.closing&&picker.input?.value){picker.clearSearch();history.pushState({...event.state,aeonActivityFollowPicker:true},'',location.href);return;}
          this.closeActivityTitlePicker();return;
        }
        const canReturn=destination?.key!==this.historyKey && this.route.type==='title' && destination?.stack?.at(-1)?.type!=='title' && !this.detailPreparation;
        const returnClockKey=canReturn?this.route.sharedOrigin?.rotationClockKey:null;
        const returnView=canReturn ? this.captureDetailReturn() : null;
        const liveZoneReturnId=this.route.type==='title'&&destination?.stack?.at(-1)?.type==='live-zone'
          ? this.route.title : null;
        const liveZoneReturnKey=this.route.sharedOrigin?.sourceCardKey;
        this.cancelSharedTransition();
        if (destination?.key===this.historyKey && this.closingRuntimeModal) {this.closingRuntimeModal=false;const after=this.afterRuntimeModal;this.afterRuntimeModal=null;after?.();return;}
        if (destination?.key===this.historyKey && this.nativeModalHistoryActive && !event.state?.aeonRuntimeModal) {
          this.nativeModalHistoryActive=false;
          this.runtimeFrame.contentDocument?.querySelector('.aeon-loading-preview-close')?.click();
          this.runtimeFrame.contentDocument?.querySelector('.drawer-content .drawer-header [aria-label="Close"]')?.click();
          return;
        }
        const selected = event.state?.aeonCoverSelection;
        if (selected && destination?.key === this.historyKey) {
          this.selection = {...selected, ids:new Set(selected.ids)};
          this.destinationAction = event.state.aeonDestination || null;
          this.renderSelection(); return;
        }
        if (this.selection && destination?.key === this.historyKey) {
          this.selection = null; this.destinationAction = null; this.selectionClosing = false;
          this.renderSelection();
          if (['library','collection'].includes(this.route.type)) this.renderBody();
          const after = this.afterSelection; this.afterSelection = null; after?.(); return;
        }
        if (!destination?.stack?.length) return;
        this.capture();
        this.historyEntries.set(this.historyKey, structuredClone(this.stack));
        this.nextMotion = destination.stack.length < this.stack.length ? "back" : "forward";
        this.historyKey = destination.key;
        this.stack = structuredClone(this.historyEntries.get(destination.key) || destination.stack);
        this.render(!returnView);
        if(returnView)this.startDetailReturn(returnView);
        else {
          if(canReturn)this.resumeLayoutClockAfterDetail?.(returnClockKey);
          if(liveZoneReturnId!=null) {
            const cards=[...this.body.querySelectorAll('.cover-card[data-title-id="'+liveZoneReturnId+'"]')];
            const card=cards.find(entry=>liveZoneReturnKey&&entry.dataset.returnKey===liveZoneReturnKey)||cards[0];
            this.fadeLiveZoneHistoryLabel(card?.querySelector('.poster'));
          }
        }
      });
      window.addEventListener('pagehide', () => { if(!this.resumeFromHistory||this.hasAppliedNavigationModel)this.capture(); this.writeHistory(); });
      window.addEventListener('resize', () => {
        const width=this.phone?.clientWidth;
        if(this.transitionWidth && Math.abs(width-this.transitionWidth)>1){this.scrollMotion?.cancel();this.finishNavigationTransition();}
        if(this.transitionWidth && Math.abs(width-this.transitionWidth)>1 && (this.sharedFlight || this.detailPreparation || this.detailUnderlay)){
          this.cancelSharedTransition();this.pendingDetailMotion=null;this.pageAnimation?.cancel();
        }
        this.transitionWidth=width;
      });
      document.addEventListener('visibilitychange', () => {
        if(document.visibilityState==='visible')this.updateHomeSelfActivity();
        this.resumeLiveZoneCommunityDisplay();
        if(document.visibilityState==='hidden'){if(!this.resumeFromHistory||this.hasAppliedNavigationModel)this.capture();this.writeHistory();this.startupFinish?.();this.scrollMotion?.cancel();this.finishNavigationTransition();this.cancelSharedTransition();this.pendingDetailMotion=null;this.pageAnimation?.cancel();}
      });
      window.addEventListener('online',()=>this.updateHomeSelfActivity());
      this.article = el('article', 'study' + (index === 0 ? ' selected' : ''));

      this.phone = el('section', 'phone');
      if(this.resumeFromHistory)this.phone.classList.add('restoring-navigation');
      this.phone.addEventListener('wheel',()=>this.interruptCoverReturn(),{passive:true,capture:true});
      this.phone.addEventListener('touchmove',()=>this.interruptCoverReturn(),{passive:true,capture:true});
      this.phone.addEventListener('scroll',()=>this.checkCoverReturnPosition(),{passive:true,capture:true});
      this.phone.setAttribute('aria-label', title + ' mobile preview');
      this.phone.append(el('div','app-ambient',image(titles[feeds[trending.feeds[0]].ids[0]],'app-art')));
      this.article.append(this.phone);
      this.header = el('header', 'bar');
      this.backButton = button('', () => this.back(), 'back', 'ArrowLeft');
      this.backButton.setAttribute('aria-label', 'Back');
      const search = el('label', 'bar-search', icon('Search'));
      this.searchField = search;
      this.input = document.createElement('input');
      this.input.type = 'search';
      this.input.enterKeyHint = 'done';
      this.input.setAttribute('aria-label', 'Search titles, feeds, families…');
      const focusSearch = focused => {
        const from=getComputedStyle(search).borderColor;
        this.searchFocusMotion?.cancel();
        search.classList.toggle('is-focused',focused);
        const motion=this.searchFocusMotion=animateOwned(search,[{borderColor:from},{borderColor:getComputedStyle(search).borderColor}],{duration:200,easing:DETAIL_EASING});
        motion.onfinish=()=>motion.cancel();
      };
      this.input.onfocus=()=>focusSearch(true);
      this.input.onblur=()=>focusSearch(false);
      this.input.oninput = () => {
        if (this.route.type !== 'search' && this.input.value) {
          this.go({ type: 'search', query: this.input.value });
          return;
        }
        if (this.route.type === 'search' && !this.input.value) {
          this.back();
          return;
        }
        this.route.query = this.input.value;
        this.route.y = 0;
        this.writeHistory();
        clearTimeout(this.searchRenderTimer);
        const key=this.historyKey,query=this.route.query;
        this.searchRenderTimer=setTimeout(()=>{
          if(this.historyKey!==key||this.route.query!==query)return;
          const signature=this.searchMatches().signature;
          if(this.body.querySelector('.search-results')?.dataset.resultsSignature===signature)return;
          const before=this.resultPoses(this.body.querySelector('.search-results'));this.renderBody();
          const results=this.body.querySelector('.search-results');
          if(results)this.animateResultChanges(before,results);
        },90);
      };
      this.input.addEventListener('keydown',event=>{
        if(event.isComposing || !['Enter','Escape'].includes(event.key))return;
        event.preventDefault();this.dismissSearchKeyboard();
      });
      search.append(this.input,this.clearSearchButton(this.input));
      // On Android, the keyboard may resize the visual viewport without
      // changing window.innerHeight. Blur when native keyboard dismissal
      // restores that viewport, so focus cannot survive into another Back.
      this.searchKeyboardMobile=(window.matchMedia?.('(pointer: coarse)').matches||navigator.maxTouchPoints>0);
      const searchViewport=window.visualViewport;
      let baselineHeight=searchViewport?.height||window.innerHeight;
      let baselineWidth=searchViewport?.width||window.innerWidth;
      const trackKeyboard=()=>{
        const height=searchViewport?.height||window.innerHeight,width=searchViewport?.width||window.innerWidth;
        if(Math.abs(width-baselineWidth)>40){baselineWidth=width;baselineHeight=height;this.searchKeyboardOpen=false;return;}
        if(!this.searchKeyboardMobile)return;
        if(document.activeElement===this.input&&baselineHeight-height>100){this.searchKeyboardOpen=true;return;}
        if(this.searchKeyboardOpen&&baselineHeight-height<65){
          this.searchKeyboardOpen=false;
          this.searchKeyboardClosedAt=Date.now();
          if(document.activeElement===this.input)this.input.blur();
        }
        if(!this.searchKeyboardOpen&&document.activeElement!==this.input)baselineHeight=Math.max(baselineHeight,height);
      };
      searchViewport?.addEventListener('resize',trackKeyboard,{passive:true});
      window.addEventListener('resize',trackKeyboard,{passive:true});
      this.input.addEventListener('focus',()=>{this.searchKeyboardClosedAt=0;trackKeyboard();});
      this.input.addEventListener('blur',()=>{
        if(this.searchKeyboardOpen)this.searchKeyboardClosedAt=Date.now();
        this.searchKeyboardOpen=false;
      });
      this.englishToggle = button('EN', () => this.toggleEnglish(), 'all english-toggle');
      this.englishToggle.replaceChildren(el('span','english-label',[el('span','','Official'),el('span','','EN only')]),el('span','english-switch-track',el('i','english-switch-thumb')));
      this.englishToggle.setAttribute('role', 'switch');
      this.englishToggle.setAttribute('aria-label', 'Official English releases only');
      this.englishToggle.title = 'Official English releases only';
      this.header.append(this.backButton, search, this.englishToggle);
      this.appSettingsButton=button('',()=>{if(['settings','learn'].includes(this.route.type)){if(this.stack.length>1)this.back();else this.go({type:'home'});}else this.go({type:'settings'});},'app-settings-button','Settings');
      this.appSettingsButton.setAttribute('aria-label','App settings');this.appSettingsButton.title='App settings';this.header.append(this.appSettingsButton);
      this.body = el('main', 'surface');
      // A real vertical swipe over search results dismisses the Android/iOS
      // keyboard without leaving Search, clearing the query or intercepting taps.
      let searchTouchY=null;
      this.phone.addEventListener('touchstart',event=>{
        searchTouchY=this.route.type==='search'&&this.body.contains(event.target)&&document.activeElement===this.input&&event.touches.length===1?event.touches[0].clientY:null;
      },{passive:true,capture:true});
      this.phone.addEventListener('touchmove',event=>{
        if(searchTouchY===null||event.touches.length!==1)return;
        if(Math.abs(event.touches[0].clientY-searchTouchY)<12)return;
        searchTouchY=null;this.dismissSearchKeyboard();this.searchKeyboardClosedAt=0;
      },{passive:true,capture:true});
      this.phone.addEventListener('scroll',event=>{
        if(searchTouchY!==null && this.route.type==='search' && event.target===this.body&&document.activeElement===this.input){
          searchTouchY=null;this.dismissSearchKeyboard();this.searchKeyboardClosedAt=0;
        }
      },{passive:true,capture:true});
      for(const name of ['touchend','touchcancel'])this.phone.addEventListener(name,()=>{searchTouchY=null;},{passive:true,capture:true});
      this.phone.append(this.header);
      if(window.AEON_DAILY_UPDATE_PREVIEW)this.installDailyUpdatePreview();
      this.phone.append(this.body);
      this.nav = el('nav', 'nav');
      this.nav.setAttribute('aria-label', 'Main navigation');
      this.phone.append(this.nav);
      this.sharedHost=el('div','shared-flight-host');this.phone.append(this.sharedHost);
      document.getElementById('phones').append(this.article);
      this.transitionWidth=this.phone.clientWidth;
      this.mountRuntime();
      this.render(false);
      if(this.resumeFromHistory)void this.restoreCachedNavigation();
    }
    get route() { return this.stack[this.stack.length - 1]; }
    installDailyUpdatePreview() {
      this.dailyPreviewStatus=el('span','daily-update-preview-status','Waiting for the library');
      this.dailyPreviewStatus.setAttribute('role','status');
      this.dailyPreviewButton=button('Test daily update',async()=>{
        if(!this.runtime?.ready||this.runtime.syncInFlight||this.dailyPreviewRunning)return;
        this.dailyPreviewRunning=true;
        this.dailyPreviewButton.disabled=true;
        this.dailyPreviewStatus.textContent='Starting background refresh…';
        try {
          const ok=await this.runtime.refreshData({force:true});
          this.dailyPreviewStatus.textContent=ok?'Refresh finished · Keep browsing':'Refresh failed · Your current library is still open';
        } finally {
          this.dailyPreviewRunning=false;
          this.updateDailyUpdatePreview();
        }
      },'small-btn');
      this.dailyPreviewButton.disabled=true;
      this.phone.append(el('div','daily-update-preview',[this.dailyPreviewButton,this.dailyPreviewStatus]));
    }
    updateDailyUpdatePreview() {
      if(!this.dailyPreviewButton)return;
      this.dailyPreviewButton.disabled=!this.runtime?.ready||this.runtime.syncInFlight||this.dailyPreviewRunning;
      if(this.dailyPreviewRunning&&this.runtime?.syncInFlight){
        const progress=this.runtime.syncProgress;
        this.dailyPreviewStatus.textContent=this.runtime.syncStatus+(Number.isFinite(progress)&&progress<1?' · '+Math.round(progress*100)+'%':'');
      }else if(this.dailyPreviewStatus.textContent==='Waiting for the library'&&this.runtime?.ready){
        this.dailyPreviewStatus.textContent='Ready';
      }
    }
    clearSearchButton(input) {
      const clear=button('',event=>{
        event.preventDefault();
        input.value='';
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.focus({preventScroll:true});
      },'clear-search-button','X');
      clear.setAttribute('aria-label','Clear search');
      return clear;
    }
    capture() {
      this.route.y = this.body.scrollTop;
      if(this.runtime?.ready&&(this.route.type==='settings'||this.route.type==='title'&&this.runtimeFrame?.contentDocument?.querySelector('.detail-page')?.dataset.titleId===String(this.route.title)))this.route.runtimeY=this.runtimeFrame?.contentWindow?.scrollY||0;
      if(this.route.type==='live-zone')this.route.liveView=this.liveZoneState().view;
      this.route.rails = Object.fromEntries([...this.body.querySelectorAll('[data-rail]')].map(node => [node.dataset.rail, node.scrollLeft]));
    }
    writeHistory(push = false) {
      this.historyEntries.set(this.historyKey, structuredClone(this.stack));
      const state = { aeonNavigation: { key: this.historyKey, stack: this.stack } };
      if(this.nativeModalHistoryActive)state.aeonRuntimeModal=true;
      const route = this.route;
      const suffix = route.feed || route.family || route.title || route.collection || (route.hub !== undefined ? route.hub : '');
      const url = '#/' + route.type + (suffix !== '' ? '/' + encodeURIComponent(suffix) : '');
      history[push ? 'pushState' : 'replaceState'](state, '', url);
    }
    go(route, underlay = null) {
      if(this.nativeModalHistoryActive||this.closingRuntimeModal){this.afterRuntimeModal=()=>this.go(route,underlay);this.runtimeFrame?.contentDocument?.querySelector('.drawer-header [aria-label="Close"]')?.click();return;}
      const detailClockKey=this.route.type==='title'&&route.type!=='title'?this.route.sharedOrigin?.rotationClockKey:null;
      this.finishNavigationTransition();
      this.cancelSharedTransition();
      if (this.selection && !this.selectionClosing) { this.finishSelection(() => this.go(route)); return; }
      this.pendingDetailUnderlay = underlay;
      this.waitingForDetailMotion=route.type==='title';
      if(this.waitingForDetailMotion)this.phone.classList.add('detail-pending');
      this.nextMotion = "forward";
      this.capture();
      this.writeHistory();
      if(route.type==='title' && underlay)this.mountDetailUnderlay(underlay);
      const layoutY=['home','explore','library'].includes(route.type)&&!route.query?this.layoutPages.get(route.type)?.body.scrollTop:undefined;
      if (route.type==='live-zone') this.liveZoneState().view = route.liveView || 'history';
      this.stack.push({ query: '', y: route.y??layoutY??0, rails: {}, limit: 60, ...route });
      if (route.feed) this.recents = [route.feed, ...this.recents.filter(id => id !== route.feed)].slice(0, 8);
      this.historyKey = navigationKey();
      if(route.type==='title'){
        const visit=this.coverThemeVisit={key:this.historyKey};
        const source=underlay?.source?.querySelector('.poster img');
        if(source)void prepareCoverAccent(source,route.title,true).then(color=>{
          if(!color||this.coverThemeVisit!==visit)return;
          const doc=this.runtimeFrame.contentDocument;
          if(!doc?.defaultView)return;
          const page=doc.querySelector('.detail-page');
          if(this.route.type==='title'&&Number(page?.dataset.titleId)===Number(route.title)){
            this.applyDetailAccent(page,color);
          }else{
            doc.defaultView.aeonLatestCoverTheme=color;
            this.syncAppAccent(doc);
          }
        });
      }
      this.writeHistory(true);
      this.render();
      if(detailClockKey)this.resumeLayoutClockAfterDetail?.(detailClockKey);
    }
    dismissSearchKeyboard() {
      try{navigator.virtualKeyboard?.hide?.();}catch{}
      this.input?.blur();
      this.searchKeyboardOpen=false;
    }
    dismissSearchKeyboardOnBack(destination) {
      const explicit=this.searchBackExplicit;this.searchBackExplicit=false;
      if(explicit||!this.searchKeyboardMobile||this.route.type!=='search'||!this.input?.value||this.selection||this.coverViewer||this.activityFollowPicker||this.nativeModalHistoryActive)return false;
      if(!destination?.stack?.length||destination.key===this.historyKey||destination.stack.length>=this.stack.length)return false;
      // A native Back can be delivered as history navigation while the IME
      // is still open (or just closed). Consume only that first Back and
      // restore the current entry. A second Back and the app arrow navigate.
      if(document.activeElement!==this.input&&!this.searchKeyboardOpen&&Date.now()-(this.searchKeyboardClosedAt||0)>250)return false;
      this.dismissSearchKeyboard();this.searchKeyboardClosedAt=0;
      this.capture();this.writeHistory(true);
      return true;
    }
    back() {
      if(this.stack.length>1){
        if(this.route.type==='search'){this.searchBackExplicit=true;this.dismissSearchKeyboard();this.searchKeyboardClosedAt=0;}
        history.back();
      }
    }
    scrollWithinPage(top) {
      this.scrollMotion?.cancel();
      const body=this.body,from=body.scrollTop,to=Math.max(0,Math.min(top,body.scrollHeight-body.clientHeight));
      if(Math.abs(to-from)<1)return;
      const motion=this.scrollMotion={elapsed:0,last:null,cancelled:false};
      const cancel=()=>{
        motion.cancelled=true;
        body.removeEventListener('pointerdown',cancel);body.removeEventListener('wheel',cancel);body.removeEventListener('keydown',cancel);
        if(this.scrollMotion===motion)this.scrollMotion=null;
      };
      motion.cancel=cancel;
      body.addEventListener('pointerdown',cancel,{passive:true});body.addEventListener('wheel',cancel,{passive:true});body.addEventListener('keydown',cancel);
      const step=now=>{
        if(motion.cancelled)return;
        if(this.body!==body || document.visibilityState==='hidden'){cancel();return;}
        if(motion.last!==null)motion.elapsed+=Math.min(32,now-motion.last);
        motion.last=now;
        const progress=Math.min(1,motion.elapsed/320),eased=progress*progress*(3-2*progress);
        body.scrollTop=from+(to-from)*eased;
        if(progress<1)requestAnimationFrame(step);
        else {cancel();this.capture();this.writeHistory();}
      };
      requestAnimationFrame(step);
    }
    async toggleEnglish() {
      this.scrollMotion?.cancel();
      if (this.selection) {this.finishSelection(()=>this.toggleEnglish());return;}
      if (this.filterChanging) return;
      this.filterChanging = true;
      this.englishToggle.disabled = true;
      this.capture();
      const surface = this.body;
      const bounds = surface.getBoundingClientRect();
      const visible = [...surface.querySelectorAll('.cover-card')].map(card => ({
        id: card.dataset.titleId, feed: card.closest('[data-feed]')?.dataset.feed || '', rect: card.getBoundingClientRect()
      })).filter(item => item.rect.bottom > bounds.top && item.rect.top < bounds.bottom);
      const previous = new Map(visible.map(item => [item.feed + ':' + item.id, item.rect]));
      const nextOnly = !this.englishOnly;
      const anchor = visible.find(item => !nextOnly || this.officialTitleIds.has(Number(item.id)));
      try {
        // Fade only the result surface. The header and navigation never remount.
        const out = animateOwned(surface,[{opacity:1},{opacity:.25}], {duration:100,fill:'forwards',easing:'ease-out'});
        await out.finished;
        if (this.body !== surface) { out.cancel(); return; }
        this.englishOnly = nextOnly;
        this.refreshLoadingFeed();
        localStorage.setItem('aeon-preview-official-english-only', String(nextOnly));
        this.englishToggle.setAttribute('aria-checked', String(nextOnly));
        const thumb=this.englishToggle.querySelector('.english-switch-thumb'),from=getComputedStyle(thumb).transform;
        this.englishToggle.classList.toggle('active', nextOnly);
        const thumbMotion=animateOwned(thumb,[{transform:from},{transform:getComputedStyle(thumb).transform}],{duration:180,easing:DETAIL_EASING,fill:'both'});thumbMotion.onfinish=()=>thumbMotion.cancel();
        this.renderBody();
        const cards = [...this.body.querySelectorAll('.cover-card')];
        if (anchor) {
          const retained = cards.find(card => card.dataset.titleId === anchor.id && (card.closest('[data-feed]')?.dataset.feed || '') === anchor.feed);
          if (retained) this.body.scrollTop += retained.getBoundingClientRect().top - anchor.rect.top;
        }
        out.cancel();
        const animations = [];
        for (const card of cards) {
          const rect = card.getBoundingClientRect();
          if (rect.bottom < bounds.top || rect.top > bounds.bottom) continue;
          const old = previous.get((card.closest('[data-feed]')?.dataset.feed || '') + ':' + card.dataset.titleId);
          const x = old ? old.left - rect.left : 0;
          const y = old ? Math.max(-80, Math.min(80, old.top - rect.top)) : 8;
          const animation = animateOwned(card,[{opacity:old?1:0,transform:`translate(${x}px,${y}px)`},{opacity:1,transform:'translate(0,0)'}], {duration:240,easing:'cubic-bezier(.2,.75,.2,1)'});
          animations.push(animation.finished.catch(()=>{}));
          animation.onfinish = () => animation.cancel();
        }
        const fade = animateOwned(this.body,[{opacity:.4},{opacity:1}],{duration:160,easing:'ease-out'});
        animations.push(fade.finished.catch(()=>{}));
        fade.onfinish = () => fade.cancel();
        this.capture(); this.writeHistory();
        await Promise.all(animations);
      } finally {
        this.filterChanging = false; this.englishToggle.disabled = false;
      }
    }
    columnsControl(selected=this.feedColumns,onChange=columns=>this.changeColumns(columns)) {
      const group=el('div','columns-control');group.setAttribute('role','group');group.setAttribute('aria-label','Cover columns');
      const indicator=el('span','columns-indicator');indicator.setAttribute('aria-hidden','true');indicator.style.transform=`translateX(${selected===3?48:0}px)`;group.append(indicator);
      for(const columns of [2,3]){
        const active=selected===columns;
        const choice=button('',()=>{
          if(choice.getAttribute('aria-pressed')==='true')return;
          onChange(columns);
        },'columns-choice'+(active?' is-active':''));
        choice.setAttribute('aria-label',columns+' columns');choice.setAttribute('aria-pressed',String(active));
        const glyph=el('span','columns-glyph');glyph.setAttribute('aria-hidden','true');
        for(let i=0;i<columns;i++)glyph.append(el('i',''));
        choice.append(glyph,el('span','',String(columns)));group.append(choice);
      }
      return group;
    }
    feedMetadata(definition) {
      const feed=feeds[definition.id];if(!feed)return;
      Object.assign(feed,{name:definition.name,description:definition.description,sort:definition.sort?.[0]?.metric,
        showRank:definition.view.visible.rank});
    }
    feedSettingsButton(id) {
      const control=button('',()=>this.openFeedSettings(id),'feed-settings-button','Settings');
      control.setAttribute('aria-label','Feed settings');control.title='Feed settings';return control;
    }
    openFeedSettings(id) {
      const savedFeed=this.runtime?.feeds.find(feed=>feed.id===id);
      const source=this.pendingLayoutFeed?.id===id?this.pendingLayoutFeed.definition:
        savedFeed?.kind==='custom'?savedFeed:this.feedOverrides[id] || window.AEON_NAV_RULES.feeds[id] || savedFeed;
      if(!source || !this.runtime?.openFeedSettings)return;
      this.finishNavigationTransition();this.scrollMotion?.cancel();this.capture();
      const definition=structuredClone(source),metadata=feeds[id] || data.collections.find(list=>list.id===id);
      definition.name=metadata?.name||source.name;definition.description=metadata?.description??source.description;
      definition.view.gridColumns=this.feedColumns;
      definition.view.visible.rank=metadata?.showRank??definition.kind!=='custom';
      this.editingFeedId=id;this.feedSettingsDialogSeen=false;
      this.runtimeFrame.contentDocument.documentElement.classList.add('aeon-feed-settings-preview');
      this.runtime.openFeedSettings(definition);
    }
    saveFeedSettings(definition) {
      this.feedOverrides[definition.id]=definition;
      localStorage.setItem('aeon-preview-feed-overrides',JSON.stringify(this.feedOverrides));
      const rules=window.AEON_NAV_RULES;
      if(rules.feeds[definition.id])rules.feeds[definition.id]=definition;
      this.feedMetadata(definition);
      const result=this.runtime.queryFeed(definition,rules.settings);
      for(const title of result.items)if(!titles[title.id]){titles[title.id]=previewTitle(title);allTitles.push(titles[title.id]);}
      if(feeds[definition.id])feeds[definition.id].ids=eligibleFeedIds(definition.id,result.items.map(title=>title.id));
      else {
        let list=data.collections.find(list=>list.id===definition.id);
        if(!list&&definition.kind==='custom'){list={id:definition.id};data.collections.push(list);}
        if(list)Object.assign(list,{name:definition.name,ids:result.items.map(title=>title.id),showRank:definition.view.visible.rank});
        this.collectionVersion++;
      }
      this.finishLayoutFeedCreation(definition);
      this.refreshLoadingFeed();
      for(const cached of this.pages.values())cached.signature=null;
      for(const cached of this.layoutPages.values())cached.signature=null;
      this.renderBody();
      void navigationModelCache({key:navigationModelKey(this.runtime,rules),titles,ids:Object.fromEntries(Object.entries(feeds).map(([id,feed])=>[id,feed.ids])),officialIds:[...this.officialTitleIds],date:data.date,updates:data.updates});
    }
    changeColumns(columns) {
      const live=this.route.type==='live-zone'?this.liveZoneState():null;
      const readingNow=live?.view==='list';
      if((live?.columns??this.feedColumns)===columns)return;
      const scrollTop=this.body.scrollTop;
      const grids=live?[...this.body.querySelectorAll('.live-zone-grid')]:[...this.body.querySelectorAll('.title-grid')];
      const cards=grids.flatMap(grid=>[...grid.querySelectorAll('.cover-card')]);
      const datePoses=live?new Map([...this.body.querySelectorAll('.updates-day-label')].map(node=>[node,{rect:node.getBoundingClientRect(),fontSize:getComputedStyle(node).fontSize}])):new Map();
      const indicatorPoses=new Map([...this.body.querySelectorAll('.columns-indicator')].map(node=>[node,getComputedStyle(node).transform]));
      const measure=card=>live?{card:card.getBoundingClientRect()}:({card:card.getBoundingClientRect(),poster:card.querySelector('.poster')?.getBoundingClientRect(),title:card.querySelector('.book-title')?.getBoundingClientRect(),overlays:new Map([...card.querySelectorAll('.reading-details,.insight-details,.activity-cover-external')].map(node=>[node,{...node.getBoundingClientRect().toJSON(),radius:getComputedStyle(node).borderRadius,icon:node.querySelector('svg')?.getBoundingClientRect().width}])),fonts:new Map([...card.querySelectorAll('.rank,.metric-label,.metric strong,.insight-count,.insight-stat-label,.insight-previous,.reading-chapter,.reading-readers,.reading-reader-count,.reading-reader-label,.self-activity-label,.self-activity-value,.self-activity-time,.activity-grid-reader,.live-zone-history-line,.live-zone-chapter,.live-zone-readers')].map(node=>[node,getComputedStyle(node).fontSize]))});
      // Read the current painted poses before cancelling a rapid previous tap.
      const before=new Map(cards.map(card=>[card,measure(card)]));
      if(live)this.cancelLiveZoneSort();
      const arrivalContainer=grids[0]?.closest('.reading-content,.activity-results');if(arrivalContainer)this.finishReadingArrival(arrivalContainer);
      if(this.columnMotion){
        this.columnMotion.clock.onComplete=null;
        clearTimeout(this.columnMotion.nativeDoneTimer);
        for(const animation of this.columnMotion.animations)animation.cancel();
        for(const [card,height] of this.columnMotion.heights||[])card.style.height=height;
        this.columnMotion.restoreAnchor?.();
      }
      const scroller=this.body,anchorStyle=scroller.style.overflowAnchor;
      const restoreAnchor=live?()=>{scroller.style.overflowAnchor=anchorStyle;}:null;
      if(live)scroller.style.overflowAnchor='none';
      const bounds=this.body.getBoundingClientRect();
      const anchor=live?null:(cards.find(card=>before.get(card).card.top>=bounds.top) || cards.find(card=>before.get(card).card.bottom>bounds.top));
      for(const grid of grids)grid.style.setProperty('--columns',columns);
      if(live){
        live.columns=columns;
        for(const grid of grids)grid.dataset.columns=columns;
        this.body.querySelector('.live-zone-history-results')?.setAttribute('data-columns',columns);
        this.saveLiveZone();
        this.measureLiveZoneHistory?.(true);
      } else {
        this.feedColumns=columns;
        localStorage.setItem('aeon-cover-columns',String(columns));
      }
      if(live)scroller.scrollTop=scrollTop;
      else if(anchor)scroller.scrollTop+=anchor.getBoundingClientRect().top-before.get(anchor).card.top;
      const after=new Map(cards.map(card=>[card,measure(card)]));
      this.body.querySelectorAll('.columns-choice').forEach(choice=>{
        const selected=choice.getAttribute('aria-label')===columns+' columns';
        choice.classList.toggle('is-active',selected);choice.setAttribute('aria-pressed',String(selected));
      });
      const motion=this.columnMotion={clock:readingNow?{start:null}:primedMotionClock(),animations:[],heights:live?[]:cards.map(card=>[card,card.style.height]),restoreAnchor,readingNow};
      const animateColumn=(element,first,last)=>{const timing={duration:320,easing:DETAIL_EASING,fill:'both'};motion.animations.push(readingNow?element.animate([first,last],timing):animateOwned(element,[first,last],timing,motion.clock));};
      for(const [indicator,from] of indicatorPoses){const to=`translateX(${columns===3?48:0}px)`;indicator.style.transform=to;animateColumn(indicator,{transform:from},{transform:to});}
      if(!live)for(const card of cards)card.style.height=after.get(card).card.height+'px';
      const animate=animateColumn;
      for(const [node,from] of datePoses){
        const to=node.getBoundingClientRect(),y=from.rect.top-to.top,toSize=getComputedStyle(node).fontSize;
        if((y||from.fontSize!==toSize)&&Math.max(from.rect.bottom,to.bottom)>=bounds.top-100&&Math.min(from.rect.top,to.top)<=bounds.bottom+100){
          const scale=parseFloat(from.fontSize)/parseFloat(toSize);
          animate(node,{transform:`translateY(${y}px) scale(${scale})`,transformOrigin:'top left'},{transform:'none',transformOrigin:'top left'});
        }
      }
      for(const card of cards){
        const from=before.get(card),to=after.get(card),x=from.card.left-to.card.left,y=from.card.top-to.card.top;
        if(Math.max(from.card.bottom,to.card.bottom)<bounds.top-100 || Math.min(from.card.top,to.card.top)>bounds.bottom+100)continue;
        if(live){
          if(to.card.width&&to.card.height){
            const sx=from.card.width/to.card.width,sy=from.card.height/to.card.height;
            animate(card,{transform:`translate3d(${x}px,${y}px,0) scale(${sx},${sy})`,transformOrigin:'top left'},{transform:'none',transformOrigin:'top left'});
          }
          continue;
        }
        animate(card,{transform:`translate3d(${x}px,${y}px,0)`,width:from.card.width+'px'},{transform:'translate3d(0,0,0)',width:to.card.width+'px'});
        if(from.poster)animate(card.querySelector('.poster'),{width:from.poster.width+'px',height:from.poster.height+'px'},{width:to.poster.width+'px',height:to.poster.height+'px'});
        if(from.title)animate(card.querySelector('.book-title'),{width:from.title.width+'px'},{width:to.title.width+'px'});
        for(const [node,rect] of from.overlays){
          const target=to.overlays.get(node),dx=(rect.right-from.card.left)-(target.right-to.card.left),dy=(rect.top-from.card.top)-(target.top-to.card.top);
          animate(node,{transform:`translate3d(${dx}px,${dy}px,0)`,width:rect.width+'px',height:rect.height+'px',borderRadius:rect.radius},{transform:'translate3d(0,0,0)',width:target.width+'px',height:target.height+'px',borderRadius:target.radius});
          if(rect.icon&&target.icon)animate(node.querySelector('svg'),{width:rect.icon+'px',height:rect.icon+'px'},{width:target.icon+'px',height:target.icon+'px'});
        }
        for(const [node,size] of from.fonts)animate(node,{fontSize:size},{fontSize:to.fonts.get(node)});
      }
      motion.clock.completeAt=320;motion.clock.onComplete=()=>{
        motion.clock.onComplete=null;clearTimeout(motion.nativeDoneTimer);
        for(const animation of motion.animations)animation.cancel();
        for(const [card,height] of motion.heights)card.style.height=height;
        motion.restoreAnchor?.();
        if(this.columnMotion===motion)this.columnMotion=null;this.flushReadingArrival();this.flushActivityGrid();
        if(readingNow){
          if(this.readingNowNeedsSync&&this.isLiveZoneCommunityVisible('list'))this.syncLiveZoneCommunityDisplay('list');
          else if(this.readingNowOrder&&this.readingNowStepTimer==null)this.stepReadingNowOrder();
        }
      };
      if(!motion.animations.length)motion.clock.onComplete();
      else if(readingNow){
        const complete=()=>{if(this.columnMotion===motion)motion.clock.onComplete?.();};
        Promise.allSettled(motion.animations.map(animation=>animation.finished)).then(complete);
        motion.nativeDoneTimer=setTimeout(complete,450);
      }
      this.capture();this.writeHistory();
      const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();
    }
    titleSearchCatalog() {
      const catalog=this.runtime?.catalog;
      if(this.titleSearchCatalogRef!==catalog || !this.titleSearchById){
        this.titleSearchCatalogRef=catalog;
        this.titleSearchById=new Map((catalog||[]).map(row=>[row.id,row]));
      }
      return this.titleSearchById;
    }
    searchTitleIds(ids,query) {
      if(!query.trim())return ids;
      const byId=this.titleSearchCatalog();
      const rows=ids.map(id=>byId.get(id)||titles[id]).filter(Boolean);
      return window.AeonTitleSearch.search(rows,query,{preserveOrder:true}).map(row=>row.id);
    }
    matched(ids) {
      const scoped=ids.filter(id=>titles[id]&&(!this.englishOnly||this.officialTitleIds.has(id)));
      return this.searchTitleIds(scoped,this.route.query||'');
    }
    appendMoreButton(container,grid,total,renderCard,label='Show more titles') {
      if(total<=grid.children.length)return;
      const more=button(label,()=>{
        if(!this.body.contains(grid))return;
        const scroll=this.body.scrollTop,start=grid.children.length,end=Math.min(total,start+60),fragment=document.createDocumentFragment();
        for(let index=start;index<end;index++){const card=renderCard(index);if(card)fragment.append(card);}
        grid.append(fragment);this.route.limit=end;
        if(end>=total)more.remove();
        this.body.scrollTop=scroll;this.capture();this.writeHistory();
        const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();
      },'more show-more-button','ChevronDown');
      more.style.overflowAnchor='none';container.append(more);return more;
    }
    card(id, rank) {
      const title = titles[id];
      if (!title) return null;
      const poster = el('span', 'poster', image(title));
      if (rank) poster.append(el('span', 'rank', rank));
      const card = button('', () => this.openCard(id, card), 'cover-card');
      card.setAttribute('aria-label', title.name);
      card.dataset.titleId = id;
      card.append(poster, el('span', 'book-title', title.name));
      this.bindCoverHold(card, id);
      if(this.selection?.ids.has(id)){
        card.classList.add('selected');
        poster.append(el('span','cover-selection-mark',icon('Check')));
      }
      return card;
    }
    customCollections() { return this.runtime?.feeds.filter(feed => feed.kind === 'custom') || []; }
    syncCollections() {
      if (!this.runtime?.ready || !this.runtime.createCustomFeed) return;
      if (this.collectionFeeds === this.runtime.feeds) return;
      const previousIds = this.collectionFeeds && new Set(data.collections.map(list=>list.id));
      this.collectionFeeds = this.runtime.feeds;
      const custom = this.customCollections().filter(feed=>!this.layouts.deletedFeeds.includes(feed.id));
      data.collections = custom.map(feed => ({id:feed.id,name:feed.name,
        ids:this.runtime.queryFeed(feed,window.AEON_NAV_RULES.settings).items.map(title=>title.id).filter(id=>titles[id]),
        showRank:this.feedOverrides[feed.id]?feed.view.visible.rank:false}));
      if(previousIds)for(const list of data.collections){
        if(!previousIds.has(list.id)&&this.pendingLayoutFeed?.id!==list.id)this.addListToLibrary(list);
      }
      this.collectionVersion++;
      this.refreshLoadingFeed();
      for (const entry of this.pages.values()) if (['collection','library','reorder'].includes(entry.type)) entry.signature = null;
      if (['collection','library'].includes(this.route.type) && !this.selection) {this.capture();this.renderBody();}
    }
    openCard(id, card) {
      if (this.selection) {
        const source=card?.closest('[data-collection]')?.dataset.collection || (this.route.type==='collection'?this.route.collection:null);
        if(this.selection.source!==source && (this.selection.source||source))return;
        this.toggleSelected(id);return;
      }
      this.finishNavigationTransition();
      const rotationClockKey=this.pauseLayoutClockForDetail?.(card)||null;
      const image=card?.querySelector('.poster img');
      const loadedCover=image?.naturalWidth ? image.currentSrc||image.src : window.AeonCoverStore.preferred(id,image);
      if(card&&!card.dataset.returnKey)card.dataset.returnKey=navigationKey();
      const origin=card ? {
        showcase:Boolean(card.closest('.feed-showcase-slide')),
        sourceCardKey:card.dataset.returnKey,
        sourceActivityId:card.closest('[data-activity-id]')?.dataset.activityId||'',
        sourceOccurrence:[...this.body.querySelectorAll('.cover-card[data-title-id="'+id+'"],.single-title-identity[data-title-id="'+id+'"]')].indexOf(card),
        viewport:this.phone.clientWidth,
        sourceRail:card.closest('[data-rail]')?.dataset.rail || '',
        rotationClockKey,
        cover:this.sharedBox(card.querySelector('.poster')),
        title:this.sharedBox(cardHeading(card)),
        rank:this.sharedBox(card.querySelector('.metric')),
        rankValue:this.sharedBox(card.querySelector('.metric strong')),
        rankLabel:this.sharedBox(card.querySelector('.metric-label'))
      } : null;
      this.go({type:'title',title:id,coverSource:loadedCover,sharedOrigin:origin},this.captureDetailUnderlay(card));
    }
    bindCoverHold(card, id) {
      let timer, origin, held = false;
      const cancel = () => {clearTimeout(timer);timer=null;};
      card.onpointerdown = event => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        cancel(); held = false; origin = {x:event.clientX,y:event.clientY};
        timer = setTimeout(() => {held=true;this.beginSelection(id,card.closest('[data-collection]')?.dataset.collection);},320);
      };
      card.onpointermove = event => {if(origin&&Math.hypot(event.clientX-origin.x,event.clientY-origin.y)>12)cancel();};
      card.onpointerup = card.onpointercancel = cancel;
      card.oncontextmenu = event => {event.preventDefault();cancel();if(!held)this.beginSelection(id,card.closest('[data-collection]')?.dataset.collection);held=true;};
      card.onselectstart = event => event.preventDefault();
      card.ondragstart = event => event.preventDefault();
      card.addEventListener('click', event => {if(held){held=false;event.preventDefault();event.stopImmediatePropagation();}},true);
      card.querySelectorAll('img').forEach(img=>img.draggable=false);
    }
    selectionState() { return {...this.selection,ids:[...this.selection.ids]}; }
    beginSelection(id, source = this.route.type==='collection' ? this.route.collection : null) {
      if (!this.runtime?.ready) return;
      if (this.selection) {
        if(this.selection.source!==source && (this.selection.source||source)){this.finishSelection(()=>this.beginSelection(id,source));return;}
        this.toggleSelected(id);return;
      }
      document.getSelection()?.removeAllRanges();
      this.capture(); this.writeHistory();
      this.selection = {source,ids:new Set([id])};
      this.destinationAction = null;
      history.pushState({...history.state,aeonCoverSelection:this.selectionState()},'',location.href);
      this.renderSelection();
      navigator.vibrate?.(20);
    }
    toggleSelected(id) {
      if (!this.selection) return;
      if (this.selection.ids.has(id)) this.selection.ids.delete(id); else this.selection.ids.add(id);
      if (!this.selection.ids.size) {this.finishSelection();return;}
      history.replaceState({...history.state,aeonCoverSelection:this.selectionState()},'',location.href);
      this.renderSelection();
    }
    finishSelection(after) {
      if (!this.selection) {after?.();return;}
      if(this.selectionClosing)return;
      this.selectionClosing = true; this.afterSelection = after;
      history.go(this.selection.detailOnly || !this.destinationAction ? -1 : -2);
    }
    openDetailDestinations(id) {
      if (!this.runtime?.ready || !Number.isFinite(id) || this.coverViewer) return;
      if (this.selection) {
        if (!this.selectionClosing) this.finishSelection(() => this.openDetailDestinations(id));
        return;
      }
      this.capture(); this.writeHistory();
      this.selection = { source: null, ids: new Set([id]), detailOnly: true };
      this.destinationAction = 'add';
      this.destinationIds = new Set();
      history.pushState({ ...history.state, aeonDestination: 'add', aeonCoverSelection: this.selectionState() }, '', location.href);
      this.renderSelection();
    }
    openDestinations(action) {
      this.destinationAction = action; this.destinationIds = new Set();
      history.pushState({...history.state,aeonDestination:action,aeonCoverSelection:this.selectionState()},'',location.href);
      this.renderSelection();
    }
    toast(message) {
      this.toastNode?.remove(); clearTimeout(this.toastTimer);
      this.toastNode = el('div','app-toast',message);this.toastNode.setAttribute('role','status');this.phone.append(this.toastNode);
      this.toastTimer=setTimeout(()=>this.toastNode?.remove(),2600);
    }
    recommendationTargetForLocal(id) {
      if (!this.liveZoneState?.().enabled) return null;
      this.activityTitles();
      const local = this.activityByLocal?.get(id);
      const mediaId = Number(local?.source?.anilist?.id);
      if (!local || !window.AeonLiveZone?.validId(mediaId)) return null;
      return {
        mediaId,
        localId: id,
        name: titles[id]?.name || local.display_title || 'AniList #' + mediaId,
        year: titles[id]?.year || ''
      };
    }
    openRecommendationsForLocal(target) {
      if (!target || !this.liveZoneState?.().enabled) return;
      if (this.route.type !== 'live-zone') {
        this.go({ type: 'live-zone', liveView: 'recommendations' });
      } else {
        this.liveZoneState().view = 'recommendations';
        this.route.y = 0;
        this.route.query = '';
      }
      void this.selectRecommendationTarget(target);
    }
    renderSelection() {
      const next = this.selection?.detailOnly ? new Set() : (this.selection?.ids || new Set());
      const previous = this.previousSelected || new Set();
      const changed = new Set([...previous,...next]);
      for (const id of changed) {
        if (previous.has(id) === next.has(id)) continue;
        for (const card of this.phone.querySelectorAll('.cover-card[data-title-id="'+id+'"]')) {
          const selected = next.has(id);
          card.classList.toggle('selected',selected);
          const mark=card.querySelector('.cover-selection-mark');
          if(selected&&!mark)card.querySelector('.poster').append(el('span','cover-selection-mark',icon('Check')));
          if(!selected)mark?.remove();
        }
      }
      this.previousSelected = new Set(next);
      if (!this.selection) {
        this.selectionDock?.remove(); this.selectionDock = null;
        this.closeDestinationOverlay();
        return;
      }
      if (this.destinationAction) {
        if(this.selectionDock)this.selectionDock.hidden=true;
        this.renderDestinations();return;
      }
      this.closeDestinationOverlay();
      const recTarget = this.selection.ids.size === 1 ? this.recommendationTargetForLocal([...this.selection.ids][0]) : null;
      if (this.selectionDock?.isConnected) {
        this.selectionDock.hidden=false;
        this.selectionDock.querySelector('.selection-count').textContent=this.selection.ids.size;
        const recButton = this.selectionDock.querySelector('[data-selection-rec]');
        if (recButton) recButton.hidden = !recTarget;
        return;
      }
      const dock=this.selectionDock=el('div','cover-selection-dock');dock.setAttribute('role','toolbar');dock.setAttribute('aria-label','Selected titles');
      const cancel=button('',()=>this.finishSelection(),'selection-close','X');cancel.setAttribute('aria-label','Cancel selection');
      dock.append(cancel,el('strong','selection-count',this.selection.ids.size));
      if (this.selection.source) {
        dock.append(button('Drag',()=>{const id=this.selection.source;this.finishSelection(()=>this.go({type:'reorder',collection:id}));}),button('Copy',()=>this.openDestinations('copy')),button('Move',()=>this.openDestinations('move')),button('Remove',()=>{
          this.runtime.removeTitlesFromCustomFeed(this.selection.source,[...this.selection.ids]);this.toast('Removed from list');this.finishSelection();
        },'remove-selected'));
      } else dock.append(button('Add to list',()=>this.openDestinations('add'),'selection-add','Plus'));
      if (this.liveZoneState?.().enabled) {
        const rec = button('Get rec',()=>{
          const onlyId = this.selection?.ids.size === 1 ? [...this.selection.ids][0] : null;
          const current = onlyId != null ? this.recommendationTargetForLocal(onlyId) : null;
          if (!current) return;
          this.finishSelection(()=>this.openRecommendationsForLocal(current));
        },this.selection.source ? 'selection-rec' : 'selection-rec selection-add',this.selection.source ? '' : 'Activity');
        rec.dataset.selectionRec = '';
        rec.hidden = !recTarget;
        dock.append(rec);
      }
      this.phone.append(dock);
      animateOwned(dock,[{opacity:0,transform:'translate(-50%,10px)'},{opacity:1,transform:'translate(-50%,0)'}],{duration:180,easing:'ease-out'});
    }
    closeDestinationOverlay() {
      const overlay=this.destinationOverlay;
      if(!overlay)return;
      this.destinationOverlay=null;
      overlay.inert=true;overlay.style.pointerEvents='none';
      const sheet=overlay.querySelector('.collection-sheet');
      if(sheet){
        const transform=getComputedStyle(sheet).transform;
        for(const animation of sheet.getAnimations())animation.cancel();
        animateOwned(sheet,[{transform},{transform:'translateY(28px)'}],{duration:200,easing:'ease-in',fill:'both'});
      }
      const fade=animateOwned(overlay,[{opacity:1},{opacity:0}],{duration:200,easing:'ease-in',fill:'both'});
      fade.onfinish=()=>overlay.remove();
    }
    renderDestinations() {
      const action=this.destinationAction;
      if(this.destinationOverlay?.isConnected && this.destinationOverlay.dataset.action===action){
        const byId=new Map(this.customCollections().map(feed=>[feed.id,feed]));
        for(const row of this.destinationOverlay.querySelectorAll('.destination-row')){
          const feed=byId.get(row.dataset.feedId);if(!feed)continue;
          const covered=[...this.selection.ids].every(id=>feed.titleIds.includes(id));
          const checked=action!=='move'&&covered||this.destinationIds?.has(feed.id);
          row.classList.toggle('checked',Boolean(checked));
          row.disabled=action!=='move'&&(covered||feed.titleIds.length>=500);
          row.lastElementChild.replaceWith(icon(checked?'Check':'Plus'));
        }
        this.destinationOverlay.querySelector('.apply-destinations').disabled=!this.destinationIds?.size;
        return;
      }
      this.destinationOverlay?.remove();
      const overlay=this.destinationOverlay=el('div','collection-overlay');overlay.dataset.action=action;
      const sheet=el('section','collection-sheet');sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-label',pretty(action)+' to list');
      const close=button('',()=>history.back(),'selection-close','X');close.setAttribute('aria-label','Close list picker');
      sheet.append(el('div','sheet-head',[el('h3','',pretty(action)+' to list'),close]),el('p','summary',this.selection.ids.size+' selected'));
      const list=el('div','destination-list');
      for(const feed of this.orderMyLists(this.customCollections()).filter(f=>f.id!==this.selection.source)){
        const count=[...this.selection.ids].filter(id=>feed.titleIds.includes(id)).length;
        const covered=count===this.selection.ids.size;
        const unavailable=action!=='move'&&(covered||feed.titleIds.length>=500);
        const checked=covered&&action!=='move'||this.destinationIds?.has(feed.id);
        const row=button('',()=>{
          if(action==='move')this.destinationIds=new Set([feed.id]);
          else if(this.destinationIds.has(feed.id))this.destinationIds.delete(feed.id);else this.destinationIds.add(feed.id);
          this.renderSelection();
        },'destination-row'+(checked?' checked':''));row.disabled=unavailable;row.dataset.feedId=feed.id;
        row.append(el('span','',[feed.name,el('small','',covered?'Already added':count?count+' already added':feed.titleIds.length+' / 500')]),icon(checked?'Check':'Plus'));list.append(row);
      }
      sheet.append(list);
      const name=document.createElement('input');name.placeholder='New list name';name.setAttribute('aria-label','New list name');name.autocomplete='off';
      const create=button('Create',()=>{
        if(!name.value.trim())return;
        const feed=this.runtime.createCustomFeed(name.value.trim());feed.titleIds=[...this.selection.ids].slice(0,500);this.runtime.upsertFeed(feed);
        this.addListToLibrary(feed);
        if(action==='move')this.runtime.removeTitlesFromCustomFeed(this.selection.source,feed.titleIds);
        this.toast(feed.name+' created');this.finishSelection();
      },'small-btn');
      sheet.append(el('div','new-list-row',[name,create]));
      const apply=button(pretty(action),()=>{
        const ids=[...this.selection.ids];let result;
        if(action==='move')result=this.runtime.moveTitlesToCustomFeed(this.selection.source,[...this.destinationIds][0],ids);
        else result=this.runtime.addTitlesToCustomFeeds([...this.destinationIds],ids);
        this.toast((result.moved??result.added)+' '+(action==='move'?'moved':action==='copy'?'copied':'added')+(result.full?' · '+result.full+' could not fit':''));
        this.finishSelection();
      },'apply-destinations');apply.disabled=!this.destinationIds?.size;
      sheet.append(apply);overlay.append(sheet);overlay.onclick=event=>{if(event.target===overlay)history.back();};
      overlay.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();history.back();}};
      this.phone.append(overlay);
      animateOwned(sheet,[{opacity:0,transform:'translateY(28px)'},{opacity:1,transform:'translateY(0)'}],{duration:220,easing:'cubic-bezier(.2,.75,.2,1)'});
      close.focus();
    }
    reorderCollection() {
      const collection=data.collections.find(c=>c.id===this.route.collection);
      if (!collection) {this.heading('List unavailable');this.body.append(button('Open Library',()=>this.go({type:'library'}),'more'));return;}
      this.heading('Reorder '+collection.name,button('Done',()=>this.back(),'small-btn'));
      this.body.append(el('p','summary','Drag a title or edit its position number.'));
      const list=el('div','reorder-list');
      const ids=this.matched(collection.ids);
      const visibleIds=new Set(ids);
      const commit=order=>{
        const reordered=order.map(Number);
        let index=0;
        this.runtime.reorderCustomFeedTitles(collection.id,collection.ids.map(id=>visibleIds.has(id)?reordered[index++]:id));
      };
      for(const id of ids){
        const row=el('div','reorder-row',[image(titles[id],'thumb'),el('span','reorder-title',titles[id].name)]);
        row.dataset.orderId=id;
        list.append(row);
        this.reorderControls(row,list,commit,titles[id].name,{numbered:true});
      }
      this.body.append(list);
    }
    rail(ids, key, rankingIds = ids, limit = 10) {
      const rail = el('div', 'rail');
      rail.dataset.rail = key;
      const previewColumns = 2;
      rail.style.setProperty('--columns', previewColumns);
      const amount = previewColumns;
      const shown = ids.slice(0, limit);
      for (let offset = 0; offset < shown.length; offset += amount) {
        const page = el('div', 'rail-page');
        for (const id of shown.slice(offset, offset + amount)) page.append(this.card(id, rankingIds.indexOf(id) + 1));
        rail.append(page);
      }
      return rail;
    }
    linkedSectionTitle(name,action) {
      const link=button('',action,'feed-heading-link');
      const chevron=icon('ChevronRight');
      chevron.setAttribute('aria-hidden','true');
      link.append(el('span','',name),chevron);
      link.setAttribute('aria-label','Open '+name);
      return el('h4','',link);
    }
    feedBlock(id, heading) {
      const feed = feeds[id];
      const matches = this.matched(feed.ids);
      if (this.route.query && !matches.length) return null;
      const section = el('section', 'feed-block');
      section.dataset.feed = id;
      const rail = this.rail(matches, id, feed.showRank===false?[]:this.englishOnly ? matches : feed.ids);
      const showAll = button('Show all', () => this.go({type:'feed',feed:id}), 'text-link show-all');
      showAll.setAttribute('aria-label', 'Show all ' + pretty(feed.name));
      section.append(el('div', 'section-title', [this.linkedSectionTitle(heading||pretty(feed.name),()=>this.go({type:'feed',feed:id})), showAll]));
      section.append(el('p', 'subline', (heading ? pretty(feed.name) + ' · ' : '') + matches.length.toLocaleString() + ' titles · ' + this.sortLabel(feed)), rail);
      if (!matches.length) section.append(el('p', 'small empty-feed', this.feedSnapshotPending(feed.id)?'Restoring feed…':this.englishOnly ? 'No official English releases in this feed.' : 'No titles in this feed.'));
      return section;
    }
    sortLabel(feed) {
      return { fanFavouriteDiscoveryPercentile: 'Fan Rank', fanResponse: 'Fan response', popularityGrowthPercent: 'Weekly audience growth %', popularityGrowth: 'Weekly audience gained', favouritesGrowth: 'Weekly favourites gained', discoveryPercentileDelta: 'Weekly Fan Rank change', releaseDate: 'Release date', endDate: 'Completion date', mangabakaLatestRank: 'Catalogue listing order', underratedScore: 'Fan Rank − popularity' }[feed.sort] || 'Saved feed order';
    }
    heading(name, right, container=this.body) {
      container.append(el('div', 'panel-head', [el('h3', '', name), right]));
    }
    openFamily(group) { this.go({ type: 'family', family: group.id }); }
    familyRow(group) {
      const row = button('', () => this.openFamily(group), 'directory-row');
      row.append(el('span', '', [pretty(group.name === 'SETTINGS' ? 'Story settings' : group.name), el('small', '', group.feeds.length + ' feeds')]), icon('ChevronRight'));
      return row;
    }
    home() { this.layoutPage('home'); }
    selfActivityFeed() {
      const user=this.activitySelf;if(!Number.isSafeInteger(user?.id)||user.id<=0)return null;
      const key=user.id+':all';let feed=this.activityUsers.get(key);
      if(!feed){feed=new window.AeonActivityFeed(user);this.activityUsers.set(key,feed);
        if(!feed.loaded)try{const cache=JSON.parse(localStorage.getItem('aeon-home-self-activity-v1:'+user.id));if(cache?.userId===user.id&&Array.isArray(cache.items)&&Number.isFinite(cache.updatedAt)){Object.assign(feed,{items:cache.items.filter(item=>item.user?.id===user.id&&item.media?.type==='MANGA'),loaded:true,updatedAt:cache.updatedAt,refreshedAt:cache.refreshedAt||cache.updatedAt,page:cache.page||1,before:cache.before||feed.before,hasMore:Boolean(cache.hasMore)});}}catch{}
      }
      return feed;
    }
    rememberSelfActivity(feed) {
      if(!feed?.user||feed.title||feed.user.id!==this.activitySelf?.id||!feed.loaded||feed.error)return;
      try{localStorage.setItem('aeon-home-self-activity-v1:'+feed.user.id,JSON.stringify({userId:feed.user.id,updatedAt:feed.updatedAt||Date.now(),refreshedAt:feed.refreshedAt||feed.updatedAt,items:feed.items.slice(0,100),page:feed.items.length>100?1:feed.page,before:feed.before,hasMore:feed.items.length>100||feed.hasMore}));}catch{}
    }
    ownActivityLabel(item) {
      const status=String(item.status||'').toLowerCase(),progress=String(item.progress||'').trim();
      if(status.includes('chapter')&&/^\d[\d,.]*(?:\s*[-\u2010-\u2015\u2212]\s*\d[\d,.]*)?$/.test(progress)){
        const range=progress.replace(/\s*[-\u2010-\u2015\u2212]\s*/g,'–');
        return {label:/^re-?read/.test(status)?'Reread':'Read',value:'Ch. '+range,range,kind:'reading'};
      }
      if(status.includes('plan'))return {label:'Plan to read',kind:'planning'};
      if(status.includes('completed'))return {label:'Completed',kind:'completed'};
      if(status.includes('dropped'))return {label:'Dropped',kind:'dropped'};
      if(status.includes('paused'))return {label:'Paused',kind:'paused'};
      if(status.includes('reread'))return {label:'Reread',kind:'reading'};
      if(status.includes('read')||status.includes('reading'))return {label:'Reading',kind:'reading'};
      return {label:'List updated',kind:'updated'};
    }
    activityCoverCard(item,local,existing,showReader=false) {
      if(!titles[local.id])titles[local.id]=previewTitle(local);
      const tile=existing||el('article','cover-card reading-tile self-activity-tile activity-cover-tile');
      tile.dataset.activityId=item.id;tile.dataset.titleId=local.id;tile.dataset.country=item.media.countryOfOrigin;tile.dataset.anilistId=item.media.id;tile.dataset.contentRating=local.content_rating;
      if(!existing){
        const open=button('',()=>this.openCard(local.id,tile),'reading-open');open.append(el('span','poster',image(titles[local.id])),el('span','book-title',titles[local.id].name));this.bindCoverHold(open,local.id);tile.append(open);
        const link=el('a','activity-anilist-link activity-cover-external',icon('ExternalLink'));link.target='_blank';link.rel='noopener noreferrer';link.title='Open activity on AniList';link.onclick=event=>{if(this.selection){event.preventDefault();this.openCard(local.id,tile);return;}this.capture();this.writeHistory();};tile.append(link);
      }
      const info=this.ownActivityLabel(item),stats=[item.id,info.label,info.value].join(':');
      let badge=tile.querySelector('.self-activity-badge');if(!badge){badge=el('span','reading-badge self-activity-badge');tile.querySelector('.poster').append(badge);}if(tile.dataset.readingStats!==stats){badge.dataset.kind=info.kind;badge.replaceChildren(el('span','self-activity-label',info.label));if(info.value)badge.append(el('strong','self-activity-value',info.value));tile.dataset.readingStats=stats;}
      const open=tile.querySelector('.reading-open');open.setAttribute('aria-label',titles[local.id].name+', '+info.label+(info.value?' '+info.value:''));
      let time=tile.querySelector('time');if(!time){time=el('time','self-activity-time');tile.querySelector('.poster').append(time);}const date=new Date(item.createdAt*1000),age=Math.max(0,Date.now()/1000-item.createdAt);time.dateTime=date.toISOString();time.title=date.toLocaleString();time.textContent=age<60?'Just now':age<3600?Math.floor(age/60)+'m ago':age<86400?Math.floor(age/3600)+'h ago':updateDateLabel(date.toISOString());
      const external=tile.querySelector('.activity-cover-external');external.href='https://anilist.co/activity/'+Number(item.id);external.setAttribute('aria-label','Open '+(item.user?.name||'reader')+' activity on AniList');if(item.siteUrl)try{const url=new URL(item.siteUrl);if(url.protocol==='https:'&&url.hostname==='anilist.co'&&/^\/activity\/\d+\/?$/.test(url.pathname))external.href=url.href;}catch{}
      let reader=tile.querySelector('.activity-grid-reader');if(showReader){if(!reader){reader=button('',()=>this.selection?this.openCard(local.id,tile):this.openActivityUser(item.user),'activity-reader activity-grid-reader');reader.append(el('span','activity-reader-name',item.user?.name||'AniList reader'),icon('ChevronRight'));tile.append(reader);}reader.setAttribute('aria-label','Activity by '+(item.user?.name||'AniList reader'));}else reader?.remove();
      tile.classList.toggle('selected',Boolean(this.selection?.ids.has(local.id)));return tile;
    }
    homeSelfActivityBlock() {
      const section=el('section','feed-block home-self-activity');
      const refresh=button('',()=>this.refreshHomeSelfActivity(true),'small-btn self-activity-refresh','RefreshCw');refresh.setAttribute('aria-label','Refresh your recent activity');refresh.title='Refresh your recent activity';
      section.append(el('div','section-title',[this.linkedSectionTitle('Your recent activity',()=>this.go({type:'activity',activitySection:'you',activityView:'activity'})),el('div','reading-actions',[refresh,button('Show all',()=>this.go({type:'activity',activitySection:'you',activityView:'activity'}),'text-link show-all')])]));
      const content=el('div','reading-content self-activity-content');section.append(content);this.renderHomeSelfActivity(content);return section;
    }
    updateHomeSelfActivity() {
      if(this.deferMotionWork('self-activity',()=>this.updateHomeSelfActivity()))return;
      if(this.route.type==='home'){const content=this.body.querySelector('.self-activity-content');if(content)this.renderHomeSelfActivity(content);return;}
      if(this.showingSelfActivity()){
        const feed=this.selfActivityFeed();
        if(feed&&this.runtime?.ready&&(!feed.loaded||Date.now()-(feed.refreshFinishedAt||feed.refreshedAt||feed.updatedAt||0)>=3600000))void this.refreshHomeSelfActivity();
        if(feed)this.scheduleHomeSelfActivity(feed);
      }
    }
    showingSelfActivity() {
      return this.route.type==='home'||(this.route.type==='activity'&&this.activitySelf?.id===this.activityUser()?.id&&!this.route.activityTitle&&(this.route.activityView||'activity')==='activity');
    }
    homeSelfActivityNextAt(feed) {
      return Math.max(feed.refreshAt||0,feed.retryAt||0,window.AeonActivityApi.blockedUntil||0,window.AeonActivityApi.nextAt||0);
    }
    scheduleHomeSelfActivity(feed) {
      clearTimeout(this.homeSelfActivityTimer);
      const refresh=this.body.querySelector('.self-activity-refresh'),now=Date.now(),next=this.homeSelfActivityNextAt(feed);
      if(refresh){refresh.disabled=feed.loading||now<next;refresh.setAttribute('aria-busy',String(feed.loading));}
      if(!this.showingSelfActivity()||feed.loading||document.visibilityState==='hidden'||navigator.onLine===false)return;
      const due=(feed.refreshFinishedAt||feed.refreshedAt||feed.updatedAt||0)+3600000;
      const wake=Math.min(next>now?next:Infinity,Math.max(due,feed.homeAutoRetryAt||0,next));
      this.homeSelfActivityTimer=setTimeout(()=>this.updateHomeSelfActivity(),Math.max(1000,wake-now));
    }
    async refreshHomeSelfActivity(manual=false) {
      const feed=this.selfActivityFeed(),now=Date.now();
      if(!feed||!this.runtime?.ready||feed.loading||now<this.homeSelfActivityNextAt(feed))return;
      if(!manual&&(document.visibilityState==='hidden'||navigator.onLine===false||now<(feed.refreshFinishedAt||feed.refreshedAt||feed.updatedAt||0)+3600000))return;
      const pending=feed.load(feed.loaded);
      this.scheduleHomeSelfActivity(feed);
      await pending;
      feed.homeAutoRetryAt=0;
      this.rememberSelfActivity(feed);this.updateHomeSelfActivity();this.updateActivityResults();
    }
    renderHomeSelfActivity(container) {
      const feed=this.selfActivityFeed();if(!feed)return;
      if(this.runtime?.ready&&(!feed.loaded||Date.now()-(feed.refreshFinishedAt||feed.refreshedAt||feed.updatedAt||0)>=3600000))void this.refreshHomeSelfActivity();
      this.scheduleHomeSelfActivity(feed);
      const stamp=[this.activitySelf.id,feed.version,this.englishOnly,this.runtime?.settings.searchAdultTags,this.runtime?.settings.searchRelationshipTags,this.runtime?.ready].join(':');if(container.dataset.selfStamp===stamp)return;container.dataset.selfStamp=stamp;
      const arrival=container.isConnected&&!this.navigationTransition?this.captureReadingArrival(container,false):null;
      const byId=this.activityTitles(),seen=new Set(),rows=feed.items.filter(item=>{const local=byId.get(item.media?.id);if(seen.has(item.id)||item.user?.id!==this.activitySelf.id||!local||!this.runtime.isActivityVisible(local)||(!this.runtime.settings.searchAdultTags&&(item.media.isAdult!==false||!['safe','suggestive'].includes(local.content_rating)))||(this.englishOnly&&!this.officialTitleIds.has(local.id)))return false;seen.add(item.id);return true;}).sort((a,b)=>b.createdAt-a.createdAt||b.id-a.id).slice(0,10);
      let caption=container.querySelector('.self-activity-caption');if(!caption){caption=el('p','subline self-activity-caption');container.append(caption);}caption.textContent=rows.length?'@'+this.activitySelf.name:feed.loaded?'No recent manhwa activity matches your filters.':'Your recent AniList updates';
      let rail=container.querySelector('.rail');if(!rail){rail=el('div','rail reading-items');rail.dataset.rail='home-self-activity';container.append(rail);}
      const existing=new Map([...rail.querySelectorAll('.self-activity-tile')].map(card=>[Number(card.dataset.activityId),card])),pages=[];
      for(let offset=0;offset<rows.length;offset+=2){const page=el('div','rail-page');page.style.setProperty('--columns',2);for(const item of rows.slice(offset,offset+2)){
        const local=byId.get(item.media.id),card=this.activityCoverCard(item,local,existing.get(item.id));page.append(card);
      }pages.push(page);}
      const scroll=rail.scrollLeft;rail.replaceChildren(...pages);rail.scrollLeft=scroll;if(arrival)this.animateReadingArrival(container,arrival);
    }
    readingCandidates({perFeedLimit} = {}) {
      if(!this.runtime?.ready)return [];
      if(!perFeedLimit&&!this.navigationModelReady&&this.startupReadingCatalog===this.runtime.catalog)return this.startupReadingPool;
      const sources=(findGroup('TRENDING')?.feeds||[]).map(id=>feeds[id]?.ids),settings=this.runtime.settings;
      const cache=this.readingCandidateCache;
      if(!perFeedLimit&&this.navigationModelReady&&cache&&cache.catalog===this.runtime.catalog&&cache.adult===settings.searchAdultTags&&cache.relationship===settings.searchRelationshipTags&&cache.ratings===JSON.stringify(settings.contentRatings)&&cache.tags===this.runtime.tags&&sources.every((ids,i)=>ids===cache.sources[i])&&sources.length===cache.sources.length)return cache.rows;
      const byId=new Map(this.runtime.catalog.map(t=>[t.id,t])),seen=new Set(),result=[];
      const bands=findGroup('TRENDING')?.feeds||[];
      for(const [index,feedId] of bands.entries()){
        const sourceIds=this.navigationModelReady?feeds[feedId]?.ids||[]:this.runtime.queryFeed(window.AEON_NAV_RULES.feeds[feedId],window.AEON_NAV_RULES.settings).items.map(t=>t.id);
        const limit=index<3?150:100;
        const feedSeen=perFeedLimit ? new Set() : seen;
        for(const id of (perFeedLimit ? sourceIds : sourceIds.slice(0,limit))){
          if(perFeedLimit&&feedSeen.size===perFeedLimit)break;
          const local=byId.get(id),mediaId=Number(local?.source?.anilist?.id);
          if(!mediaId||local?.type!=='manhwa'||feedSeen.has(mediaId)||!this.runtime.isActivityVisible(local))continue;
          feedSeen.add(mediaId);result.push({local,mediaId,band:feedId});
        }
      }
      if(perFeedLimit)return result;
      if(!this.navigationModelReady){this.startupReadingCatalog=this.runtime.catalog;this.startupReadingPool=result;}
      else this.readingCandidateCache={catalog:this.runtime.catalog,adult:settings.searchAdultTags,relationship:settings.searchRelationshipTags,ratings:JSON.stringify(settings.contentRatings),tags:this.runtime.tags,sources,rows:result};return result;
    }
    currentReadingFeed() {
      const candidates=this.readingCandidates(),ids=candidates.map(t=>t.mediaId),key=ids.join(',');this.readingFeeds ||=new Map();
      if(!this.readingFeeds.has(key)){
        const feed=new window.AeonReadingFeed(ids,Object.fromEntries(candidates.map(row=>[row.mediaId,window.AeonFinalChapter(row.local)])),(findGroup('TRENDING')?.feeds||[]).map(id=>({id,ids:candidates.filter(row=>row.band===id).map(row=>row.mediaId)})));this.readingFeeds.set(key,feed);
        feed.ready.then(()=>{if(feed!==this.currentReadingFeed())return;this.readingChanged(feed);this.autoRefreshReading(feed);});
      }
      const selected=this.readingFeeds.get(key);if(ids.length&&this.activeReadingFeed!==selected){this.activeReadingFeed?.cancel();this.activeReadingFeed=selected;}return selected;
    }
    seedReadingActivities(feed) {
      const stamp=feed.key+':'+feed.dataVersion;if(!feed.loaded||this.readingSeededAt===stamp)return;
      this.readingSeededAt=stamp;this.sharedReadingSnapshot=feed;
      for(const entry of feed.activities){
        const key='global:'+entry.mediaId;let activity=this.activityUsers.get(key);
        if(!activity){activity=new window.AeonActivityFeed(null,{mediaId:entry.mediaId});this.activityUsers.set(key,activity);}
        if(activity.loading||(activity.updatedAt||0)>=(entry.receivedAt||feed.updatedAt||feed.savedAt))continue;
        Object.assign(activity,{continuousFromHead:false,items:entry.items,page:entry.nextPage||2,before:Math.floor(feed.savedAt/1000)+1,hasMore:entry.hasMore??(entry.items.length>0),loaded:true,loading:false,error:'',refreshAt:0,updatedAt:entry.receivedAt||feed.updatedAt||feed.savedAt});activity.version++;
        try{sessionStorage.setItem(activity.cacheKey,JSON.stringify({items:entry.items,page:entry.nextPage||2,before:activity.before,hasMore:activity.hasMore,refreshAt:0,savedAt:entry.receivedAt||feed.updatedAt||feed.savedAt}));}catch{}
      }
    }
    readingChanged(feed) {
      if(this.deferMotionWork('reading-data',()=>this.readingChanged(feed)))return;
      if(feed!==this.currentReadingFeed())return;if(feed.loaded)this.seedReadingActivities(feed);
      if(this.route.type==='title')this.syncDetailInsights(this.runtimeFrame?.contentDocument);
      if(this.route.type==='activity'&&this.isActivityInsights())this.updateActivityResults();
      if(this.route.type==='activity'&&this.route.activityTitle&&!this.activityUser()){const active=this.currentActivityFeed();active.samplePending=feed.topups.some(job=>job.inFlight&&job.refs.some(ref=>ref.mediaId===this.route.activityTitle.mediaId));this.updateActivityResults();}
      this.updateReadingViews();
    }
    async loadLocalActivity() {
      if(this.localActivityPending)return this.localActivityPending;
      const pending=(async()=>{
        try{
          const response=await fetch('/aeon-data/snapshots',{cache:'no-store'});
          if(!response.ok)return;
          this.localActivitySnapshots=await response.json();
          this.updateReadingViews();
          if(this.route.type==='title')this.syncDetailInsights(this.runtimeFrame?.contentDocument);
        }catch{}finally{this.localActivityPending=null;}
      })();
      this.localActivityPending=pending;
      return pending;
    }
    autoRefreshReading(feed) {
      if(window.AeonLocalActivityEnabled)return;
      if(!feed.restored||!feed.ids.length||feed!==this.currentReadingFeed()||feed.loading||feed.retryTimer)return;
      feed.stopped=false;feed.onChange=()=>this.readingChanged(feed);
      if(!feed.attempted){void feed.load(false,feed.onChange);return;}
      if(feed.incomplete||feed.stale){void feed.resume(feed.onChange);return;}
      feed.schedule();
    }
    async loadReading(reset=true) {
      if(window.AeonLocalActivityEnabled)return this.loadLocalActivity();
      const feed=this.currentReadingFeed();await feed.ready;
      feed.onChange=()=>this.readingChanged(feed);
      const categories=this.route.readingBand?[this.route.readingBand]:(findGroup('TRENDING')?.feeds||[]);
      await feed.refreshScope(categories,{force:reset});this.readingChanged(feed);
    }
    readingRows() {
      const feed=this.currentReadingFeed(),candidates=new Map(this.readingCandidates().map(t=>[t.mediaId,t]));
      if(Date.now()>=feed.insightExpiresAt)feed.rebuild();
      const items=window.AeonLocalActivityEnabled?(this.localActivitySnapshots?.reading?.items||[]).filter(item=>item.firstSeen>Date.now()/1000-86400):feed.items;
      return items.map(item=>({...item,...candidates.get(item.mediaId)})).filter(row=>row.local&&this.runtime.isActivityVisible(row.local)&&(!this.englishOnly||this.officialTitleIds.has(row.local.id))&&(!this.route.readingBand||row.band===this.route.readingBand)).filter(row=>window.AeonTitleSearch.matches(row.local,this.route.type==='reading'?this.route.readingQuery||'':''));
    }
    readingRefreshButton() {
      const refresh=button('',()=>this.loadReading(true),'small-btn reading-refresh','RefreshCw');refresh.setAttribute('aria-label','Refresh reading insights');refresh.title='Refresh Reading now';return refresh;
    }
    readingHomeBlock() {
      const section=el('section','feed-block reading-home');section.dataset.readingSection='home';
      section.append(el('div','section-title',[this.linkedSectionTitle('Reading now',()=>this.go({type:'reading'})),el('div','reading-actions',[button('Show all',()=>this.go({type:'reading'}),'text-link show-all')])]));
      const content=el('div','reading-content');section.append(content);this.renderReadingContent(content,false);const feed=this.currentReadingFeed();if(feed.restored)this.autoRefreshReading(feed);return section;
    }
    readingPage() {
      this.heading('Reading now',this.readingRefreshButton());
      const picker=el('details','insight-custom reading-category-picker');picker.setAttribute('aria-label','Reading now category');picker.open=Boolean(this.route.readingCategoriesOpen);const pickerKey=this.historyKey;picker.ontoggle=()=>{if(this.historyKey===pickerKey){this.route.readingCategoriesOpen=picker.open;this.writeHistory();}};
      const choices=[{id:'',name:'All'},...(findGroup('TRENDING')?.feeds||[]).map(id=>({id,name:pretty(feeds[id].name.replace(/trending/ig,'').trim())}))];
      const summary=el('summary','',choices.find(item=>item.id===(this.route.readingBand||''))?.name||'All');picker.append(summary);
      const options=el('div','insight-custom-choices');
      for(const item of choices){
        const choice=button(item.name,()=>{
          if((this.route.readingBand||'')===item.id)return;
          this.route.readingBand=item.id;this.route.limit=60;summary.textContent=item.name;
          for(const option of options.children){const active=option.dataset.band===item.id;option.classList.toggle('active',active);option.setAttribute('aria-pressed',String(active));}
          this.updateReadingViews();this.capture();this.writeHistory();const content=this.body.querySelector('.reading-content');this.readingMotion?.cancel();this.readingMotion=animateOwned(content,[{opacity:0,transform:'translateX(16px)'},{opacity:1,transform:'translateX(0)'}],{duration:240,easing:DETAIL_EASING});
        },(this.route.readingBand||'')===item.id?'active':'');choice.dataset.band=item.id;choice.setAttribute('aria-pressed',String((this.route.readingBand||'')===item.id));options.append(choice);
      }
      picker.append(options);this.body.append(picker);
      const search=el('label','reading-local-search'),input=el('input');input.type='search';input.placeholder='Search loaded titles';input.setAttribute('aria-label','Search Reading now');input.value=this.route.readingQuery||'';
      const clear=button('',()=>{input.value='';change();input.focus({preventScroll:true});},'reading-search-clear','X');clear.setAttribute('aria-label','Clear Reading now search');clear.hidden=!input.value;
      const change=()=>{
        this.route.readingQuery=input.value;this.route.limit=60;clear.hidden=!input.value;this.writeHistory();clearTimeout(this.readingSearchTimer);
        const key=this.historyKey;
        const apply=()=>{
          if(this.historyKey!==key||this.route.type!=='reading')return;
          if(this.columnMotion){this.readingSearchTimer=setTimeout(apply,80);return;}
          const content=this.body.querySelector('.reading-content'),ids=this.readingRows().map(row=>row.local.id).join(',');
          if(!content)return;
          const cached=this.pages.get(key);
          if(content.dataset.readingResults===ids&&(ids||Boolean(content.querySelector('.reading-search-empty'))===Boolean(this.route.readingQuery.trim()))){if(cached)cached.signature=this.pageSignature();return;}
          this.readingSearchMotion?.cancel();this.renderReadingContent(content,true);this.body.scrollTop=0;this.capture();this.writeHistory();
          if(cached)cached.signature=this.pageSignature();
          const list=content.querySelector('.reading-items');if(list){const motion=this.readingSearchMotion=animateOwned(list,[{opacity:.4,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:DETAIL_EASING});motion.onfinish=()=>motion.cancel();}
        };
        this.readingSearchTimer=setTimeout(apply,80);
      };
      input.oninput=change;search.append(icon('Search'),input,clear);this.body.append(search);
      this.body.append(el('div','tool-line',[el('span','small reading-result-count'),this.columnsControl()]));
      const content=el('div','reading-content');this.body.append(content);this.renderReadingContent(content,true);const feed=this.currentReadingFeed();if(feed.restored)this.autoRefreshReading(feed);
    }
    readingCard(row,existing) {
      const id=row.local.id;if(!titles[id])titles[id]=previewTitle(row.local);
      const tile=existing||el('article','cover-card reading-tile');tile.dataset.titleId=id;
      if(!existing){
        const poster=el('span','poster',image(titles[id])),open=button('',()=>this.openCard(id,tile),'reading-open');
        open.setAttribute('aria-label','Details for '+titles[id].name);open.append(poster,el('span','book-title',titles[id].name));this.bindCoverHold(open,id);
        const details=button('',()=>this.selection?this.openCard(id,tile):this.openActivityTitle(row.local),'reading-details','Info');details.setAttribute('aria-label','Readers of '+titles[id].name);tile.append(open,details);poster.append(el('span','reading-badge'));
      }
      const badge=tile.querySelector('.reading-badge'),stats=row.chapter+':'+row.readers;
      if(tile.dataset.readingStats!==stats){for(const old of badge.querySelectorAll('.reading-pulse')){old.readingMotion?.cancel();this.readingPulseObserver?.unobserve(old);}badge.replaceChildren(el('strong','reading-chapter','Ch. '+row.chapter),el('span','reading-readers',[el('strong','reading-reader-count',String(row.readers)),el('span','reading-reader-label',' readers')]));tile.dataset.readingStats=stats;
      const dot=el('span','reading-pulse');dot.setAttribute('aria-hidden','true');badge.querySelector('.reading-readers').prepend(dot);
      if(!this.readingPulseObserver)this.readingPulseObserver=new IntersectionObserver(entries=>{for(const entry of entries){const node=entry.target;if(entry.isIntersecting&&!node.readingMotion)node.readingMotion=animateOwned(node,[{opacity:.55,transform:'scale(.85)'},{opacity:1,transform:'scale(1.12)'},{opacity:.55,transform:'scale(.85)'}],{duration:1800,iterations:Infinity,easing:'ease-in-out'});else if(!entry.isIntersecting){node.readingMotion?.cancel();node.readingMotion=null;if(!node.isConnected)this.readingPulseObserver.unobserve(node);}}});
      this.readingPulseObserver.observe(dot);
      }
      badge.title=row.readers+' unique readers in '+row.sampleSize+' loaded activities, using each person’s latest reading or completion update';
      tile.classList.toggle('selected',Boolean(this.selection?.ids.has(id)));return tile;
    }
    finishReadingArrival(container) {
      const motion=container.readingArrival;if(!motion)return;
      motion.clock.onComplete=null;for(const animation of motion.animations)animation.cancel();
      container.style.height=motion.height;container.style.overflow=motion.overflow;motion.body.style.overflowAnchor=motion.anchorStyle;container.readingArrival=null;
    }
    captureReadingArrival(container,full) {
      const body=this.body,view=body.getBoundingClientRect(),list=container.querySelector('.reading-items'),cards=[...container.querySelectorAll('.reading-tile')];
      const before=new Map(cards.map(card=>[card.dataset.activityId?'activity:'+card.dataset.activityId:card.dataset.titleId,{node:card,rect:card.getBoundingClientRect(),stats:card.dataset.readingStats,opacity:container.readingArrival?Number(getComputedStyle(card).opacity):1,badgeOpacity:container.readingArrival?Number(getComputedStyle(card.querySelector('.reading-badge')).opacity):1}]));
      const box=container.getBoundingClientRect(),scroll=body.scrollTop,railScroll=list?.scrollLeft||0;
      this.finishReadingArrival(container);
      const anchor=cards.find(card=>{const r=before.get(card.dataset.activityId?'activity:'+card.dataset.activityId:card.dataset.titleId).rect;return r.bottom>view.top&&r.top<view.bottom&&r.right>view.left&&r.left<view.right;});
      const state={before,box,body,view,scroll,railScroll,anchor:anchor?.dataset.activityId?'activity:'+anchor.dataset.activityId:anchor?.dataset.titleId,full,holdFull:full&&scroll>20&&list?.getBoundingClientRect().top<view.top+32,above:!full&&box.bottom<=view.top&&scroll>0,anchorStyle:body.style.overflowAnchor};
      body.style.overflowAnchor='none';return state;
    }
    animateReadingArrival(container,state) {
      const list=container.querySelector('.reading-items'),cards=[...container.querySelectorAll('.reading-tile')],byId=new Map(cards.map(card=>[card.dataset.activityId?'activity:'+card.dataset.activityId:card.dataset.titleId,card])),anchor=byId.get(state.anchor);
      const targetHeight=container.getBoundingClientRect().height;
      if(state.above)state.body.scrollTop=state.scroll+targetHeight-state.box.height;
      else if(state.holdFull&&anchor)state.body.scrollTop=state.scroll+anchor.getBoundingClientRect().top-state.before.get(state.anchor).rect.top;
      else if(!state.full&&state.railScroll>8&&anchor)list.scrollLeft+=anchor.getBoundingClientRect().left-state.before.get(state.anchor).rect.left;
      const motion={clock:primedMotionClock(),animations:[],body:state.body,height:container.style.height,overflow:container.style.overflow,anchorStyle:state.anchorStyle};container.readingArrival=motion;
      let completeAt=0;
      const animate=(node,frames,duration=300,delay=0)=>{motion.animations.push(animateOwned(node,frames,{duration,delay,easing:DETAIL_EASING,fill:'both'},motion.clock));completeAt=Math.max(completeAt,duration+delay);};
      const opening=!state.full&&!state.above&&Math.abs(targetHeight-state.box.height)>2;
      if(opening){container.style.overflow='hidden';animate(container,[{height:Math.max(0,state.box.height)+'px'},{height:targetHeight+'px'}],360);}
      let arrivals=0;
      for(const card of cards){
        const rect=card.getBoundingClientRect(),old=state.before.get(card.dataset.activityId?'activity:'+card.dataset.activityId:card.dataset.titleId),from=old?.rect;
        if(rect.right<state.view.left-40||rect.left>state.view.right+40||Math.max(rect.bottom,from?.bottom||rect.bottom)<state.view.top-40||Math.min(rect.top,from?.top||rect.top)>state.view.bottom+40)continue;
        if(old){const x=from.left-rect.left,y=from.top-rect.top;if(Math.abs(x)>.5||Math.abs(y)>.5)animate(card,[{transform:`translate3d(${x}px,${y}px,0)`},{transform:'translate3d(0,0,0)'}]);if(old.opacity<.999)animate(card,[{opacity:old.opacity},{opacity:1}]);if(old.stats!==card.dataset.readingStats||old.badgeOpacity<.999)animate(card.querySelector('.reading-badge'),[{opacity:old.stats!==card.dataset.readingStats?Math.min(.35,old.badgeOpacity):old.badgeOpacity},{opacity:1}],240);}
        else animate(card,[{opacity:0,transform:'translate3d(0,10px,0)'},{opacity:1,transform:'translate3d(0,0,0)'}],300,(opening?60:0)+Math.min(arrivals++,4)*30);
      }
      if(!motion.animations.length){this.finishReadingArrival(container);return;}
      motion.clock.completeAt=completeAt;motion.clock.onComplete=()=>{if(container.readingArrival!==motion)return;this.finishReadingArrival(container);if(this.body===state.body&&['home','reading'].includes(this.route.type)){this.capture();this.writeHistory();}};
    }
    flushReadingArrival() {
      const pending=this.readingArrivalDeferred;this.readingArrivalDeferred=null;
      if(pending?.container.isConnected&&pending.container.closest('.surface')===this.body){this.renderReadingContent(pending.container,pending.full);const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();}
    }
    renderReadingContent(container,full) {
      const feed=this.currentReadingFeed(),rows=this.readingRows(),stamp=window.AeonLocalActivityEnabled?JSON.stringify(rows.map(row=>[row.mediaId,row.chapter,row.readers,row.hourlyActivity])):feed.key+':'+feed.dataVersion,scope=(full?'full':'home')+':'+(this.route.readingBand||'')+':'+this.englishOnly+':'+(full?this.route.readingQuery||'':'');
      if(this.columnMotion?.heights?.some(([card])=>container.contains(card))){this.readingArrivalDeferred={container,full};return;}
      if(container.dataset.readingStamp===stamp&&container.dataset.readingScope===scope){this.updateReadingControls();return;}
      const arrival=container.isConnected&&container.dataset.readingScope===scope&&!this.navigationTransition?this.captureReadingArrival(container,full):null;
      if(!arrival)this.finishReadingArrival(container);container.dataset.readingStamp=stamp;container.dataset.readingScope=scope;container.dataset.readingResults=rows.map(row=>row.local.id).join(',');
      let caption=container.querySelector('.reading-caption');if(!caption){caption=el('p','subline reading-caption');container.append(caption);}
      const localReading=this.localActivitySnapshots?.reading;
      caption.hidden=window.AeonLocalActivityEnabled?!full&&!rows.length:!feed.loaded||(!full&&!rows.length);
      caption.textContent=window.AeonLocalActivityEnabled&&!rows.length
        ? (localReading?'No newly observed chapters match this view.':'Waiting for the first hourly snapshot.')
        : 'Sorted by hourly activity';
      caption.title='AniList activity in the past hour at the last refresh.';
      let list=container.querySelector('.reading-items');if(!list){list=el('div','reading-items');container.append(list);}
      container.readingCards ||=new Map();
      const present=new Map([...container.readingCards,...[...list.querySelectorAll('.cover-card')].map(card=>[Number(card.dataset.titleId),card])]);
      const cardFor=row=>{const card=this.readingCard(row,present.get(row.local.id));container.readingCards.set(row.local.id,card);return card;};
      if(full){list.className='reading-items title-grid reading-grid';list.style.setProperty('--columns',this.feedColumns);const cards=rows.slice(0,Math.max(60,this.route.limit||60)).map(cardFor);list.replaceChildren(...cards);list.querySelectorAll('img').forEach(observeCover);container.querySelector('.reading-more')?.remove();this.appendMoreButton(container,list,rows.length,index=>cardFor(rows[index]))?.classList.add('reading-more');}
      else{list.className='reading-items rail';list.dataset.rail='home-reading';const pages=[];for(let offset=0;offset<Math.min(rows.length,10);offset+=2){const page=el('div','rail-page');page.style.setProperty('--columns',2);for(const row of rows.slice(offset,offset+2))page.append(this.readingCard(row,present.get(row.local.id)));pages.push(page);}const scroll=list.scrollLeft;list.replaceChildren(...pages);list.scrollLeft=scroll;}
      const status=container.querySelector('.reading-status');if(status){for(const spinner of status.querySelectorAll('.activity-spinner'))for(const animation of spinner.getAnimations())animation.cancel();status.remove();}
      const counter=this.body.querySelector('.reading-result-count');if(counter)counter.textContent=rows.length+' titles';
      let empty=container.querySelector('.reading-search-empty');if(full&&!rows.length&&this.route.readingQuery?.trim()){if(!empty){empty=el('p','empty reading-search-empty','No loaded titles match your search.');container.append(empty);}}else empty?.remove();
      if(arrival)this.animateReadingArrival(container,arrival);this.updateReadingControls();
    }
    updateReadingControls() {
      clearTimeout(this.readingControlTimer);if(!['home','reading'].includes(this.route.type)||!this.body.querySelector('.reading-refresh'))return;
      const feed=this.currentReadingFeed(),until=Math.max(feed.refreshAt,window.AeonActivityApi.nextAt,window.AeonActivityApi.blockedUntil),seconds=Math.max(0,Math.ceil((until-Date.now())/1000));
      for(const refresh of this.body.querySelectorAll('.reading-refresh')){refresh.disabled=feed.loading||!feed.restored||!feed.ids.length||seconds>0;refresh.setAttribute('aria-busy',String(feed.loading));refresh.title='Refresh Reading now';}
      if(seconds)this.readingControlTimer=setTimeout(()=>this.updateReadingControls(),1000);
    }
    updateReadingViews() {
      if(!['home','reading'].includes(this.route.type))return;
      const content=this.body.querySelector('.reading-content');if(content)this.renderReadingContent(content,this.route.type==='reading');
      const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.readingArrivalDeferred?.container===content?null:this.pageSignature();
    }
    explore() { this.layoutPage('explore'); }
    hub() {
      const hub = hubs[this.route.hub];
      this.heading(hub.name);
      if (hub.name === 'Trending') {
        this.body.append(button('Browse by method and audience', () => this.go({ type: 'feed', feed: trending.feeds[0], method: 'TRENDING', tier: 0 }), 'more', 'SlidersHorizontal'));
      }
      for (const group of hub.groups) {
        this.body.append(el('div', 'section-title', el('h4', '', pretty(group.name))));
        for (const id of group.feeds) {
          const preview = this.feedBlock(id);
          if (preview) this.body.append(preview);
        }
      }
    }
    family() {
      const group = groups.get(this.route.family);
      this.heading(pretty(group.name));
      const index = el('div', 'chips');
      group.feeds.forEach(id => index.append(button(pretty(feeds[id].name.replace(new RegExp(group.name, 'ig'), '').trim() || feeds[id].name), () => {
        const target = [...this.body.querySelectorAll('[data-feed]')].find(node => node.dataset.feed === id);
        if (target) this.scrollWithinPage(this.body.scrollTop + target.getBoundingClientRect().top - this.body.getBoundingClientRect().top);
      })));
      this.body.append(index);
      group.feeds.forEach(id => { const block = this.feedBlock(id); if (block) this.body.append(block); });
    }
    feed() {
      const feed = feeds[this.route.feed];
      const group = groups.get(feed.family);
      const methods = ['TRENDING', 'DISCOVER', 'RISING'];
      const related = methods.includes(group.name);
      if (related) {
        const tier = this.route.tier ?? group.feeds.indexOf(feed.id);
        const methodTabs = el('div', 'chips method-tabs');
        methodTabs.setAttribute('role','group');methodTabs.setAttribute('aria-label','Feed method');
        const tiers = el('div', 'chips');tiers.setAttribute('role','group');tiers.setAttribute('aria-label','Feed tier');
        const switchFeed = (method, nextTier) => {
          const target = findGroup(method)?.feeds[nextTier];
          if (!target || !feeds[target] || target===this.route.feed) return;
          this.finishNavigationTransition();this.scrollMotion?.cancel();
          this.capture();
          this.stack[this.stack.length - 1] = { type: 'feed', feed: target, method, tier: nextTier, query: '', y: this.body.scrollTop, rails: {}, limit: 60 };
          const targetGroup=findGroup(method);
          [...methodTabs.children].forEach((control,index)=>{const active=methods[index]===method;control.classList.toggle('active',active);control.setAttribute('aria-pressed',String(active));});
          [...tiers.children].forEach((control,index)=>{const active=index===nextTier;control.classList.toggle('active',active);control.setAttribute('aria-pressed',String(active));control.disabled=!feeds[targetGroup.feeds[index]];});
          const results=this.body.querySelector('.feed-results');
          this.feedResults(results);
          this.body.scrollTop=this.route.y;
          this.animatePage(results,'forward');
          this.capture();this.writeHistory();
          const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();
        };
        methods.forEach(method => {
          const control=button(pretty(method),()=>switchFeed(method,this.route.tier??groups.get(feeds[this.route.feed].family).feeds.indexOf(this.route.feed)),method===group.name?'active':'');
          control.setAttribute('aria-pressed',String(method===group.name));methodTabs.append(control);
        });
        ['Top 1%', 'Mainstream', 'Upcoming', 'Underground', 'Deep Cut'].forEach((name, index) => {
          const control = button(name, () => switchFeed(groups.get(feeds[this.route.feed].family).name, index), index === tier ? 'active' : '');
          control.setAttribute('aria-pressed',String(index===tier));
          control.disabled = !feeds[group.feeds[index]];
          tiers.append(control);
        });
        this.body.append(methodTabs, tiers);
      }
      const results=el('section','feed-results');this.body.append(results);this.feedResults(results);
    }
    feedResults(container) {
      const feed=feeds[this.route.feed];
      container.replaceChildren();
      container.append(el('header','feed-page-heading',el('h3','',pretty(feed.name))));
      if(feed.description)container.append(el('p','summary feed-page-description',feed.description));
      if(this.route.manageFeed)container.append(this.layoutFeedActions(feed));
      this.localFeedResults(container,feed);return;
    }
    directory() {
      this.heading('All feeds');
      this.body.append(el('p', 'summary', data.groups.length + ' families · ' + Object.keys(feeds).length + ' feeds'));
      for (const group of data.groups) {
        const matching = group.feeds.filter(id => (group.name + ' ' + feeds[id].name).toLowerCase().includes(this.route.query.toLowerCase()));
        if (!matching.length) continue;
        this.body.append(this.familyRow(group));
        for (const id of matching) {
          const row = button('', () => this.go({ type: 'feed', feed: id }), 'directory-row');
          row.append(el('span', '', [pretty(feeds[id].name), el('small', '', this.matched(feeds[id].ids).length.toLocaleString() + ' titles · ' + this.sortLabel(feeds[id]))]), icon('ChevronRight'));
          this.body.append(row);
        }
      }
    }
    searchMatches() {
      const q=this.route.query.toLowerCase();
      const groupMatches=data.groups.filter(group=>group.name.toLowerCase().includes(q));
      const feedMatches=Object.values(feeds).filter(feed=>feed.name.toLowerCase().includes(q)).slice(0,15);
      const collectionMatches=(data.collections||[]).filter(list=>list.name.toLowerCase().includes(q));
      const runtime=this.runtime;
      const catalog=runtime?.ready&&runtime.catalog?.length
        ? runtime.catalog.filter(title=>runtime.isActivityVisible(title))
        : allTitles;
      const scoped=catalog.filter(title=>!this.englishOnly||this.officialTitleIds.has(title.id));
      const matches=window.AeonTitleSearch.search(scoped,q,{limit:40}).map(title=>titles[title.id]||(titles[title.id]=previewTitle(title)));
      return {groupMatches,feedMatches,collectionMatches,matches,signature:JSON.stringify([groupMatches.map(x=>x.id),feedMatches.map(x=>x.id),collectionMatches.map(x=>x.id),matches.map(x=>x.id)])};
    }
    searchEverything() {
      const results=el('div','search-results');this.body.append(results);
      const {groupMatches,feedMatches,collectionMatches,matches,signature}=this.searchMatches();results.dataset.resultsSignature=signature;
      if(this.searchCardsPage!==this.historyKey){this.searchCardsPage=this.historyKey;this.searchCards=new Map();}
      groupMatches.forEach(group => {const row=this.familyRow(group);row.dataset.resultKey='family:'+group.id;results.append(row);});
      feedMatches.slice(0, 15).forEach(feed => {
        const row = button('', () => this.go({ type: 'feed', feed: feed.id }), 'directory-row');
        row.append(el('span', '', [pretty(feed.name), el('small', '', 'Feed · ' + pretty(groups.get(feed.family).name))]), icon('ChevronRight'));
        row.dataset.resultKey='feed:'+feed.id;results.append(row);
      });
      collectionMatches.forEach(list => {const row=button(list.name+' · Collection',()=>this.go({type:'collection',collection:list.id}),'directory-row');row.dataset.resultKey='collection:'+list.id;results.append(row);});
      if (matches.length) {
        results.append(el('div','tool-line',[el('div','dir-title eyeline','Titles'),this.columnsControl()]));
        const grid = el('div', 'title-grid'); grid.style.setProperty('--columns', this.feedColumns);
        matches.forEach(title => {let card=this.searchCards.get(title.id);if(!card){card=this.card(title.id);this.searchCards.set(title.id,card);}card.classList.toggle('selected',Boolean(this.selection?.ids.has(title.id)));grid.append(card);});
        for(const [id,card] of this.searchCards)if(this.searchCards.size>120&&!card.isConnected)this.searchCards.delete(id);
        results.append(grid);
        grid.querySelectorAll('img').forEach(observeCover);
      }
      if (!matches.length && !feedMatches.length && !groupMatches.length && !collectionMatches.length) results.append(el('p', 'empty', 'No matches. Try another title or feed name.'));
    }
    mountRuntime() {
      window.addEventListener('aeon-preview-loading-complete',event=>{
        if(typeof event.detail?.finish!=='function')return;
        event.preventDefault();this.revealStartup(event.detail.finish,event.detail.coverAccent);
      });
      this.runtimeFrame = el('iframe', 'original-detail-frame runtime-frame');
      this.runtimeFrame.title = 'Aeon library';
      this.runtimeFrame.src = './runtime/?previewRuntime=1&loadingMotion=5#/search';
      this.phone.classList.add(this.resumeFromHistory?'runtime-resuming':'runtime-starting');
      this.phone.append(this.runtimeFrame);
      this.phone.addEventListener('pointerdown',()=>this.closeReleaseDate());
      window.addEventListener('message', event => {
        if(event.origin!==location.origin || event.source!==this.runtimeFrame.contentWindow)return;
        if(event.data?.type==='aeon-preview-feed-cancelled'){if(this.pendingLayoutFeed?.id===event.data.feedId)this.discardPendingLayoutFeed();return;}
        if(event.data?.type==='aeon-preview-feed-saved'){this.saveFeedSettings(event.data.feed);return;}
        if(event.data?.type!=='aeon-preview-runtime')return;
        this.runtime = this.runtimeFrame.contentWindow.aeonPreviewRuntime;
        this.updateRuntime();
      });
      this.runtimeFrame.onload = () => {
        const doc = this.runtimeFrame.contentDocument;
        if(!doc?.documentElement)return;
        if(this.runtimeDocument&&this.runtimeDocument!==doc){this.startupFinish?.();this.runtime=null;this.preparedCatalog=null;this.phone.classList.remove('runtime-starting','runtime-revealing');this.phone.classList.add('runtime-resuming');window.aeonResumeFromHistory=true;}
        this.runtimeDocument=doc;
        doc.documentElement.classList.add('aeon-runtime-theme');
        const style = doc.createElement('style');
        style.textContent = '.bottom-nav{display:none!important}.detail-page{padding-bottom:calc(94px + env(safe-area-inset-bottom))!important}';
        doc.head.append(style);
        const previewStyles=doc.createElement('link');previewStyles.rel='stylesheet';previewStyles.href='../runtime-preview.css?v=128';doc.head.append(previewStyles);
        doc.addEventListener('click', event => {
          const releaseYear=event.target.closest('[data-detail-fact="Year"] strong');
          if(releaseYear){this.toggleReleaseDate(releaseYear);return;}
          if(this.releaseDatePopup && !this.releaseDatePopup.panel.contains(event.target))this.closeReleaseDate();
          const cover=event.target.closest('.detail-page .detail-cover:not(.cover-fallback)');
          if(cover){event.preventDefault();this.openCoverViewer(cover);return;}
          const addToList=event.target.closest('.detail-page .detail-add-to-list');
          if(addToList){
            event.preventDefault();event.stopImmediatePropagation();
            if(!addToList.disabled&&this.route.type==='title')this.openDetailDestinations(Number(this.route.title));
            return;
          }
          const getRec=event.target.closest('.detail-page .detail-get-rec');
          if(getRec){
            event.preventDefault();event.stopImmediatePropagation();
            if(this.route.type==='title'){
              const target=this.recommendationTargetForLocal(Number(this.route.title));
              if(target)this.openRecommendationsForLocal(target);
            }
            return;
          }
          const evidenceSummary=event.target.closest('.detail-page .aeon-insight-evidence > summary');
          if(evidenceSummary){
            event.preventDefault();event.stopImmediatePropagation();
            this.toggleDetailEvidence(evidenceSummary);
            return;
          }
          const toggle=event.target.closest('.switch'),thumb=toggle?.querySelector('.switch-thumb');
          if(thumb){
            const from=doc.defaultView.getComputedStyle(thumb).transform;
            for(const animation of thumb.getAnimations())animation.cancel();
            requestAnimationFrame(()=>{
              if(!thumb.isConnected)return;
              const to=toggle.getAttribute('aria-checked')==='true'?'translateX(20px)':'translateX(0)';
              animateOwned(thumb,[{transform:from==='none'?'translateX(0)':from},{transform:to}],{duration:180,easing:DETAIL_EASING});
            });
          }
          if(['settings','learn'].includes(this.route.type)&&event.target.closest('a')?.hash==='#/learn'){
            event.preventDefault();event.stopImmediatePropagation();this.go({type:'learn'});return;
          }
          if (event.target.closest('.detail-top-actions [aria-label="Back"]')) {
            event.preventDefault(); event.stopImmediatePropagation(); this.back();
          }
        }, true);
        doc.addEventListener('keydown',event=>{
          const releaseYear=event.target.closest('[data-detail-fact="Year"] strong');
          if(releaseYear&&['Enter',' '].includes(event.key)){event.preventDefault();this.toggleReleaseDate(releaseYear);return;}
          if(event.key==='Escape'&&this.releaseDatePopup){this.closeReleaseDate();return;}
          if(event.target.matches('.detail-cover[role="button"]')&&['Enter',' '].includes(event.key)){event.preventDefault();this.openCoverViewer(event.target);}
        });
        doc.defaultView.addEventListener('resize',()=>this.closeReleaseDate());
        doc.addEventListener('scroll',()=>this.closeReleaseDate(),{passive:true,capture:true});
        doc.addEventListener('load',event=>{
          if(event.target.matches?.('img.detail-cover'))this.syncDetailAccent(event.target.closest('.detail-page'));
        },true);
        doc.addEventListener('scroll',()=>this.syncDetailToolbar(doc),{passive:true,capture:true});
        doc.addEventListener('scroll',()=>this.interruptCoverReturn(),{passive:true,capture:true});
        new MutationObserver(() => this.updateRuntime()).observe(doc.body, {childList:true,subtree:true});
        this.updateRuntime();
      };
    }
    revealStartup(finish,coverAccent) {
      if(this.startupExit)return;
      if(window.aeonResumeFromHistory){finish();this.phone.classList.remove('runtime-starting','runtime-revealing','runtime-resuming');return;}
      const frame=this.runtimeFrame,wasInert=this.phone.inert;
      const doc=frame.contentDocument,overlay=doc?.querySelector('body>.app-library-loading-overlay');
      // A restored details route can dismiss its loader before this callback.
      // Never substitute the runtime app for a missing loading overlay.
      if(!overlay){finish();return;}
      if(coverAccent&&localStorage.getItem('aeon-fixed-cover-theme')!=='1'){
        doc.defaultView.aeonLatestCoverTheme=coverAccent;
        this.syncAppAccent(doc);
      }
      this.phone.classList.add('runtime-revealing');this.phone.inert=true;
      const revealRuntime=this.route.type==='title';
      const clock={start:null,completeAt:360};
      const motion=this.startupExit=animateOwned(revealRuntime?overlay:frame,[
        {transform:'translate3d(0,0,0) scale(1)',offset:0,easing:'ease-out'},
        {transform:'translate3d(0,0,0) scale(.965)',offset:.22,easing:DETAIL_EASING},
        {transform:'translate3d(-102%,0,0) scale(.965)',offset:1}
      ],{duration:360,fill:'both'},clock);
      this.startupFinish=clock.onComplete=()=>{
        clock.onComplete=null;this.startupFinish=null;
        finish();window.aeonResumeFromHistory=true;
        this.phone.classList.remove('runtime-starting','runtime-revealing');this.phone.inert=wasInert;
        this.startupExit=null;motion.cancel();
        for(const [img,load] of coverLoads)if(load.near&&load.state==='waiting'&&img.closest('.phone')===this.phone)load.start();
      };
    }
    deferMotionWork(key,callback) {
      if(!this.startupExit&&!this.navigationTransition&&!this.sharedFlight&&!this.detailPreparation&&!this.columnMotion)return false;
      this.deferredMotionWork ||=new Map();this.deferredMotionWork.set(key,callback);
      if(!this.deferredMotionTimer){
        const flush=()=>{
          this.deferredMotionTimer=null;
          if(this.startupExit||this.navigationTransition||this.sharedFlight||this.detailPreparation||this.columnMotion){this.deferredMotionTimer=setTimeout(flush,80);return;}
          const pending=[...this.deferredMotionWork.values()];this.deferredMotionWork.clear();for(const work of pending)work();
        };this.deferredMotionTimer=setTimeout(flush,80);
      }
      return true;
    }
    async restoreCachedNavigation() {
      try {
        const model=await navigationModelCache();
        if(this.hasAppliedNavigationModel||!compatibleNavigationSnapshot(model,window.AEON_NAV_RULES))return;
        if(this.englishOnly&&!this.runtime?.ready&&!Array.isArray(model.officialIds))return;
        if(!this.runtime?.ready&&Array.isArray(model.officialIds))this.officialTitleIds=new Set(model.officialIds);
        this.applyModel(model,true);
      } finally {
        this.phone.classList.remove('restoring-navigation');
      }
    }
    feedSnapshotPending(id) {
      return !this.navigationModelReady&&!this.resolvedNavigationFeeds?.has(id);
    }
    applyModel(model, restoring=false) {
      if(this.deferMotionWork('catalogue-model',()=>this.applyModel(model,restoring)))return;
      const firstModel=!this.hasAppliedNavigationModel;
      this.hasAppliedNavigationModel=true;
      this.searchCardsPage=null;
      this.navigationModelReady=!restoring;this.resolvedNavigationFeeds=new Set(Object.keys(model.ids));
      this.navigationModelRevision=(this.navigationModelRevision||0)+1;
      for(const page of ['home','explore','library'])this.cancelLayoutPreparation?.(page);
      // Retained carousels can still rotate through IDs from their old result set.
      if(firstModel)for (const id of Object.keys(titles)) delete titles[id];
      Object.assign(titles, model.titles);
      allTitles.length = 0;
      for (const title of Object.values(model.titles)) allTitles.push(title);
      for (const [id, ids] of Object.entries(model.ids)) if (feeds[id]) feeds[id].ids = eligibleFeedIds(id, ids);
      data.date = model.date;
      if (model.updates) data.updates = model.updates;
      if(!restoring)this.refreshLoadingFeed();
      for (const entry of this.pages.values()) entry.signature = null;
      for (const entry of this.layoutPages.values()) entry.signature = null;
      // The open page owns its cards and scroll position. New results are
      // picked up on the next navigation or an explicit rebuild.
      if(firstModel||this.restoredNavigationModel){
        if(!restoring&&!this.resumeFromHistory)this.capture();
        this.initialModelPaint=firstModel;
        try{this.renderBody();}finally{this.initialModelPaint=false;}
      }
      this.restoredNavigationModel=restoring;
      this.phone.classList.remove('restoring-navigation');
      if(!restoring)this.resumeFromHistory=false;
    }
    async refreshModel(runtime) {
      const revision = this.modelRevision = (this.modelRevision || 0) + 1;
      const rules = window.AEON_NAV_RULES;
      if (!rules || !runtime.queryFeed) { runtime.completePreparation?.(); return; }
      const key = navigationModelKey(runtime, rules);
      const nextTitles = {};
      const nextIds = {};
      try {
        const cached = await navigationModelCache();
        if (revision !== this.modelRevision) return;
        if (cached?.key === key) { this.applyModel(cached); return; }
        if(!this.hasAppliedNavigationModel&&compatibleNavigationSnapshot(cached,rules))this.applyModel(cached,true);
        for (const [id, definition] of Object.entries(rules.feeds)) {
          if(this.hasAppliedNavigationModel)await new Promise(resolve=>{
            if(window.requestIdleCallback)window.requestIdleCallback(resolve,{timeout:800});
            else setTimeout(resolve,32);
          });
          if (revision !== this.modelRevision) return;
          const result = runtime.queryFeed(definition, rules.settings);
          const items = id.startsWith('release-') && !this.feedOverrides[id] ? result.items.filter(t => t.published?.start_date?.slice(0,4) === id.slice(-4)) : result.items;
          nextIds[id] = items.map(t => t.id);
          for (const t of items) {
            if (nextTitles[t.id]) continue;
            nextTitles[t.id] = previewTitle(t);
          }
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        if (revision !== this.modelRevision) return;
        const updates = await runtime.getUpdates?.();
        const model = { key, titles: nextTitles, ids: nextIds, officialIds:[...this.officialTitleIds], date: runtime.syncMeta?.historyLastDate || data.date,
          updates: updates ? Object.fromEntries(['chapters','statuses','popularity'].map(kind => [kind, (updates[kind]||[]).filter(e=>nextTitles[e.id]).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,120)])) : data.updates };
        if (revision !== this.modelRevision) return;
        await navigationModelCache(model);
        this.applyModel(model);
      } catch (error) {
        console.error('Could not prepare discovery feeds', error);
      } finally {
        if (revision === this.modelRevision) runtime.completePreparation?.();
      }
    }
    syncDetailToolbar(doc) {
      const bar=doc?.querySelector('.detail-page .detail-top-actions');
      if(!bar){this.detailToolbar?.motion?.cancel();this.detailToolbar=null;return;}
      const id=this.route.type==='title'?Number(this.route.title):NaN;
      const recTarget=Number.isFinite(id)?this.recommendationTargetForLocal(id):null;
      let rec=bar.querySelector('.detail-get-rec');
      if(!recTarget){rec?.remove();}
      else {
        if(!rec){
          rec=doc.createElement('button');
          rec.type='button';
          rec.className='icon-button detail-get-rec';
          rec.setAttribute('aria-label','Get recommendations');
          rec.innerHTML=(window.AEON_ICONS?.Activity||'')+'<span class="detail-save-label">Get rec</span>';
          const saveBtn=bar.querySelector('.detail-add-to-list');
          if(saveBtn)saveBtn.before(rec);
          else bar.append(rec);
        }
        rec.dataset.titleId=String(id);
      }
      const scrolled=doc.defaultView.scrollY>8;
      if(this.detailToolbar?.bar!==bar){
        this.detailToolbar?.motion?.cancel();
        const glass=doc.createElement('span');glass.className='detail-toolbar-glass';glass.setAttribute('aria-hidden','true');glass.style.opacity=scrolled?'1':'0';bar.prepend(glass);
        this.detailToolbar={bar,glass,scrolled};return;
      }
      const state=this.detailToolbar;if(state.scrolled===scrolled)return;
      const from=getComputedStyle(state.glass).opacity;state.motion?.cancel();state.scrolled=scrolled;state.glass.style.opacity=scrolled?'1':'0';
      const motion=state.motion=animateOwned(state.glass,[{opacity:from},{opacity:scrolled?1:0}],{duration:220,easing:DETAIL_EASING});motion.onfinish=()=>motion.cancel();
    }
    closeReleaseDate() {
      const popup=this.releaseDatePopup;
      if(!popup)return;
      this.releaseDatePopup=null;
      popup.trigger.setAttribute('aria-expanded','false');
      popup.panel.remove();
    }
    toggleReleaseDate(trigger) {
      if(this.releaseDatePopup?.trigger===trigger){this.closeReleaseDate();return;}
      this.closeReleaseDate();
      const title=this.detailInsightTitles?.get(Number(this.route.title));
      if(!title)return;
      const doc=trigger.ownerDocument;
      const panel=doc.createElement('section');
      panel.className='aeon-release-date-popup';
      const coverAccent=trigger.closest('.detail-page')?.style.getPropertyValue('--detail-cover-accent');
      if(coverAccent)panel.style.setProperty('--detail-cover-accent',coverAccent);
      panel.id='aeon-release-dates';
      panel.setAttribute('aria-label','Original release dates');
      const heading=doc.createElement('strong');
      heading.textContent='Original release';
      panel.append(heading);
      const dates=doc.createElement('dl');
      const published=title.published;
      const format=value=>{
        const match=/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value||'');
        if(!match)return null;
        const [,year,month,day]=match;
        if(!month||month==='00')return year;
        const hasDay=Boolean(day&&day!=='00');
        const date=new Date(year+'-'+month+'-'+(hasDay?day:'01')+'T00:00:00Z');
        if(!Number.isFinite(date.getTime()))return year;
        return new Intl.DateTimeFormat('en-US',{year:'numeric',month:'long',...(hasDay?{day:'numeric'}:{}),timeZone:'UTC'}).format(date);
      };
      const dateRow=(label,value,estimated)=>{
        if(!value)return;
        const key=doc.createElement('dt'),text=doc.createElement('dd');
        key.textContent=label;
        text.textContent=value+(estimated?' (estimated)':'');
        dates.append(key,text);
      };
      dateRow('First released',format(published?.start_date)||String(title.year||trigger.textContent),published?.start_date_is_estimated);
      dateRow('Ended',format(published?.end_date),published?.end_date_is_estimated);
      panel.append(dates);
      doc.body.append(panel);
      const anchor=trigger.getBoundingClientRect(),viewport=doc.documentElement;
      const left=Math.max(12,Math.min(anchor.left,viewport.clientWidth-panel.offsetWidth-12));
      const top=anchor.bottom+8+panel.offsetHeight<=viewport.clientHeight-12?anchor.bottom+8:Math.max(12,anchor.top-panel.offsetHeight-8);
      Object.assign(panel.style,{left:left+'px',top:top+'px'});
      trigger.setAttribute('aria-expanded','true');
      this.releaseDatePopup={trigger,panel};
      const motion=animateOwned(panel,[{opacity:0,transform:'translateY(-4px)'},{opacity:1,transform:'translateY(0)'}],{duration:150,easing:DETAIL_EASING});
      motion.onfinish=()=>motion.cancel();
    }
    toggleDetailEvidence(summary) {
      const details=summary?.closest('.aeon-insight-evidence');
      if(!details)return;
      const points=details.querySelector('.aeon-insight-points');
      if(!points){details.open=!details.open;return;}
      const view=details.ownerDocument.defaultView;
      const active=this.detailEvidenceMotion?.details===details?this.detailEvidenceMotion:null;
      const opening=!details.open||Boolean(active?.closing);
      const startHeight=details.getBoundingClientRect().height;
      const startOpacity=details.open?Number(view.getComputedStyle(points).opacity)||1:0;
      if(active){
        active.heightMotion?.cancel();
        active.pointsMotion?.cancel();
        this.detailEvidenceMotion=null;
      }
      details.style.overflow='hidden';
      let endHeight;
      if(opening){
        details.open=true;
        details.style.height='auto';
        endHeight=details.getBoundingClientRect().height;
      }else{
        details.style.height='auto';
        details.open=false;
        endHeight=details.getBoundingClientRect().height;
        details.open=true;
      }
      details.style.height=startHeight+'px';
      const clock={start:null};
      const duration=240;
      const heightMotion=animateOwned(details,[{height:startHeight+'px'},{height:endHeight+'px'}],{duration,easing:DETAIL_EASING,fill:'both'},clock);
      const pointsMotion=animateOwned(points,[
        {opacity:startOpacity,transform:opening?'translateY(-4px)':'translateY(0)'},
        {opacity:opening?1:0,transform:opening?'translateY(0)':'translateY(-4px)'}
      ],{duration,easing:DETAIL_EASING,fill:'both'},clock);
      const state={details,closing:!opening,heightMotion,pointsMotion};
      this.detailEvidenceMotion=state;
      heightMotion.onfinish=()=>{
        heightMotion.cancel();
        pointsMotion.cancel();
        if(this.detailEvidenceMotion===state)this.detailEvidenceMotion=null;
        details.style.height='';
        details.style.overflow='';
        if(!opening)details.open=false;
      };
    }
    syncDetailInsights(doc) {
      const page=doc?.querySelector('.detail-page');
      const host=page?.querySelector('.aeon-detail-insights');
      const id=Number(page?.dataset.titleId);
      if(this.releaseDatePopup&&(!this.releaseDatePopup.trigger.isConnected||this.route.type!=='title'||Number(this.route.title)!==id))this.closeReleaseDate();
      if(!host || !window.AeonDetailInsights || !this.runtime?.fanResponseScore || this.route.type!=='title' || Number(this.route.title)!==id)return;
      const catalog=this.runtime?.catalog;
      if(!catalog)return;
      if(this.detailInsightCatalog!==catalog){
        this.detailInsightCatalog=catalog;
        this.detailInsightTitles=new Map(catalog.map(title=>[title.id,title]));
      }
      const title=this.detailInsightTitles.get(id);
      if(!title)return;
      const insight=window.AeonDetailInsights.build(title,Date.now(),{history:this.runtime.history?.[id],score:this.runtime.fanResponseScore(title),levels:this.runtime.fanResponseTiers});
      const signature=JSON.stringify(insight);
      for(const chip of page.querySelectorAll('.detail-meta-chip')){
        const fact=chip.querySelector('span')?.textContent;
        if(fact)chip.dataset.detailFact=fact;
        const year=fact==='Year'?chip.querySelector('strong'):null;
        if(year&&!year.hasAttribute('aria-expanded')){
          year.tabIndex=0;
          year.setAttribute('role','button');
          year.setAttribute('aria-label',year.textContent+' release dates');
          year.setAttribute('aria-expanded','false');
        }
      }
      if(host.dataset.signature===signature)return;
      host.dataset.signature=signature;
      page.classList.add('aeon-has-detail-insights');
      window.AeonDetailInsights.render(host,insight);
      host.hidden=!host.childElementCount;
    }
    syncAppAccent(doc) {
      const saved=this.runtime?.settings?.accentColor;
      const latest=localStorage.getItem('aeon-fixed-cover-theme')!=='1'&&(doc.defaultView.aeonLatestCoverTheme||'hsl(210 62% 77%)');
      if(latest&&(this.phone.classList.contains('detail-returning')||(this.route.type==='title'&&(this.waitingForDetailMotion||this.pendingDetailMotion||this.detailPreparation||this.detailUnderlay||this.sharedFlight||this.detailEntranceAnimations?.some(animation=>ownedMotions.has(animation))))))return;
      const color=latest||saved;
      if(color){
        this.phone.style.setProperty('--accent',color);
        doc.documentElement.style.setProperty('--accent',color);
      }
    }
    applyDetailAccent(page,color) {
      page.style.setProperty('--detail-cover-accent',color);
      const doc=page.ownerDocument;
      doc.defaultView.aeonLatestCoverTheme=color;
      this.syncAppAccent(doc);
      doc.querySelector('.detail-settings-drawer')?.style.setProperty('--detail-settings-accent',color);
    }
    syncDetailAccent(page) {
      if(!page)return;
      const id=page.dataset.titleId;
      if(this.route.type!=='title'||Number(this.route.title)!==Number(id))return;
      const visit=this.coverThemeVisit;
      if(page.dataset.accentTitle!==id){
        page.dataset.accentTitle=id;
        page.dataset.accentSample='';
        page.style.removeProperty('--detail-cover-accent');
      }
      const source=this.route.coverSource;
      const fromCard=source&&coverAccents.get(source);
      if(fromCard){
        this.applyDetailAccent(page,fromCard);
        return;
      }
      const applied=page.style.getPropertyValue('--detail-cover-accent');
      if(applied)page.ownerDocument.querySelector('.detail-settings-drawer')?.style.setProperty('--detail-settings-accent',applied);

      const img=page.querySelector('img.detail-cover'),url=img?.currentSrc;
      const queued=source&&accentQueue.get(source);
      if(queued){queued.priority=true;pumpCoverAccents();}
      const pending=source&&coverAccentRequests.get(source);
      const sampleKey=pending?source:url;
      if(page.dataset.accentSample===sampleKey||(!pending&&(!img?.complete||!img.naturalWidth||!url)))return;
      page.dataset.accentSample=sampleKey;
      const apply=color=>{
        if(!color){
          if(page.dataset.accentSample===sampleKey)page.dataset.accentSample='';
          return;
        }
        if(visit!==this.coverThemeVisit)return;
        if(this.route.type==='title'){
          if(String(this.route.title)===id&&page.isConnected&&page.dataset.titleId===id&&page.dataset.accentSample===sampleKey)this.applyDetailAccent(page,color);
        }else{
          const doc=this.runtimeFrame.contentDocument;
          if(doc?.defaultView){doc.defaultView.aeonLatestCoverTheme=color;this.syncAppAccent(doc);}
        }
      };
      if(pending){
        void pending.then(color=>color||(
          visit===this.coverThemeVisit&&this.route.type==='title'&&page.isConnected&&img?.currentSrc!==sampleKey
            ? prepareCoverAccent(img,id,true):null
        )).then(apply);
      }else{
        const cached=coverAccents.get(url);
        if(cached)apply(cached);
        else void prepareCoverAccent(img,id,true).then(apply);
      }
    }
    syncDetailArtwork(doc) {
      const page=doc.querySelector('.detail-page');
      this.syncDetailAccent(page);
      const cover=page?.querySelector('img.detail-cover');
      const titleId=Number(page?.dataset.titleId);
      if(cover&&titleId&&cover.dataset.feedsCoverHandoff!==String(titleId)){
        cover.dataset.feedsCoverHandoff=String(titleId);
        const remember=()=>{
          if(!cover.naturalWidth||cover.dataset.feedsCoverHandoff!==String(titleId)||Number(cover.closest('.detail-page')?.dataset.titleId)!==titleId)return;
          const standard=window.AeonCoverStore.standard(cover.naturalWidth,cover.naturalHeight);
          cover.toggleAttribute('data-cover-below-standard',!standard);
          if(!standard)return;
          const src=cover.currentSrc||cover.src;
          window.AeonCoverStore.remember(titleId,src,window.AeonCoverStore.quality?.(cover));
          for(const [img,load] of coverLoads){
            if(Number(load.titleId)!==titleId||!img.isConnected||img.dataset.coverPaint==='ready')continue;
            if(!coverInLoadBand(img))continue;
            load.near=true;
            load.round=0;
            load.start(src);
          }
        };
        cover.addEventListener('load',remember);
        if(cover.naturalWidth)remember();
      }
      for(const link of page?.querySelectorAll('.detail-read-button')||[]){
        const href=link.getAttribute('href');
        if(link.dataset.readingThemeHref===href)continue;
        link.dataset.readingThemeHref=href;
        const domain=new URL(link.href).hostname.split('.').slice(-2).join('.');
        link.style.setProperty('--reading-service-accent',readingServiceColors[domain]||'#c6cbd5');
      }
      const grid=page?.querySelector('.detail-content-grid')||page;
      if(this.detailArtworkPage===page&&this.detailArtworkGrid===grid){this.detailArtworkMeasure?.();return;}
      this.detailArtworkObserver?.disconnect();this.detailArtworkPage=page;this.detailArtworkGrid=grid;this.detailArtworkMeasure=null;
      if(!page)return;
      const measure=()=>{
        const description=page.querySelector('.detail-description');
        const last=page.querySelector('.aeon-detail-insights:not([hidden])')||page.querySelector('.detail-stat-grid')||page.querySelector('.detail-identity');
        const top=page.getBoundingClientRect().top;
        // Expanded evidence moves the content below it, but must not stretch the cover artwork.
        const expandedHeight=[...page.querySelectorAll('.aeon-insight-evidence[open]')].reduce((height,evidence)=>{
          const summary=evidence.querySelector('summary');
          return height+(summary?Math.max(0,evidence.offsetHeight-summary.offsetHeight):0);
        },0);
        const start=(description?description.getBoundingClientRect().top-top:(last?.getBoundingClientRect().bottom??top+380)-top+12)-expandedHeight;
        page.style.setProperty('--detail-art-fade-start',Math.max(180,start)+'px');
        page.style.setProperty('--detail-art-end',(Math.max(180,start)+100)+'px');
      };
      measure();
      this.detailArtworkMeasure=measure;
      this.detailArtworkObserver=new ResizeObserver(measure);
      this.detailArtworkObserver.observe(grid);
    }
    updateRuntime() {
      const frame = this.runtimeFrame;
      const doc = frame.contentDocument;
      if (!doc) return;
      if(this.route.type==='settings'){
        this.installSettingsAndLearn(doc);
        this.installLiveZoneSettings(doc);
      }
      this.syncDetailInsights(doc);
      this.syncDetailArtwork(doc);
      this.syncDetailToolbar(doc);
      const cover=doc.querySelector('.detail-page .detail-cover:not(.cover-fallback,[data-cover-below-standard])');
      if(cover){cover.setAttribute('role','button');cover.tabIndex=0;cover.setAttribute('aria-label','View full cover');}
      const dialog=doc.querySelector('.drawer-content,[role="dialog"].app-library-loading-overlay');
      const runtimePage=this.route.type==='settings';
      const modalOpen=dialog?.getAttribute('data-state')==='open' && (this.route.type==='title'||runtimePage||this.editingFeedId);
      if(modalOpen && this.editingFeedId && !this.feedSettingsDialogSeen){
        this.feedSettingsDialogSeen=true;
        this.phone.classList.add('runtime-feed-settings');
        const id=this.editingFeedId;
        const close=dialog.querySelector('.drawer-header [aria-label="Close"]');
        if(close&&this.layoutFeed(id)&&this.pendingLayoutFeed?.id!==id){
          const remove=button(feeds[id]?'Delete feed':'Delete list',()=>this.confirmLayoutFeedDeletion(id,close),'button danger feed-delete-action');
          close.before(remove);
        }
      }
      if(modalOpen && this.sharedFlight){this.cancelSharedTransition();this.pageAnimation?.cancel();}
      this.phone.classList.toggle('runtime-modal',Boolean(dialog) && (this.route.type==='title'||runtimePage));
      if(modalOpen && !this.nativeModalHistoryActive){
        this.capture();this.writeHistory();this.nativeModalHistoryActive=true;
        history.pushState({...history.state,aeonRuntimeModal:true},'',location.href);
      } else if(!dialog && this.nativeModalHistoryActive){
        this.nativeModalHistoryActive=false;this.closingRuntimeModal=true;history.back();
      }
      if(!dialog && this.editingFeedId && this.feedSettingsDialogSeen){
        this.editingFeedId=null;this.phone.classList.remove('runtime-feed-settings');doc.documentElement.classList.remove('aeon-feed-settings-preview');
      }
      this.runtime = frame.contentWindow.aeonPreviewRuntime || this.runtime;
      this.updateDailyUpdatePreview();
      this.syncAppAccent(doc);
      if(this.runtime?.ready&&!this.sessionPreferenceApplied){
        this.sessionPreferenceApplied=true;
        if(this.runtime.settings.restoreLastSession===false){
          this.stack=[{type:'home',query:'',y:0,rails:{},limit:60}];this.historyKey=navigationKey();this.render(false);
        }
      }
      this.syncCollections();
      if(this.runtime?.ready)this.updateHomeSelfActivity();
      if (this.runtime?.ready && this.preparedCatalog !== this.runtime.catalog) {
        this.preparedCatalog = this.runtime.catalog;this.navigationModelReady=false;
        this.officialTitleIds = new Set(this.runtime.catalog.filter(item => item.links?.read_en?.trim() || item.links?.official_en?.trim() || item.links?.read_en_all?.some(url => url.trim())).map(item => item.id));
        void this.refreshModel(this.runtime);
      }
      if(this.runtime?.ready&&this.route.type==='title'&&(this.phone.classList.contains('runtime-starting')||this.phone.classList.contains('runtime-resuming')))this.title();
      if (this.runtime?.ready && !doc.querySelector('.app-library-loading-overlay')) {
        const wasStarting=this.phone.classList.contains('runtime-starting');this.phone.classList.remove('runtime-starting','runtime-resuming');window.aeonResumeFromHistory=true;
        if(wasStarting)for(const [img,load] of coverLoads)if(load.near&&load.state==='waiting'&&img.closest('.phone')===this.phone)load.start();
        if (this.route.type === 'title') this.title();
        if(runtimePage && frame.contentWindow.location.hash!=='#/'+this.route.type)this.runtimePage(this.route.type);
      }
      if (this.route.type !== 'title') return;
      this.revealDetail();
    }
    title() {
      const title = titles[this.route.title];
      if (!title || !this.runtime?.ready) return;
      if(this.coverThemeVisit?.key!==this.historyKey)this.coverThemeVisit={key:this.historyKey};
      this.runtimeFrame.title = title.name;
      const expected = '#/title/' + encodeURIComponent(title.id);
      const current = this.runtimeFrame.contentDocument?.querySelector('.detail-page')?.dataset.titleId;
      if (this.runtimeFrame.contentWindow.location.hash !== expected || current !== String(title.id)) {
        this.phone.classList.add('detail-pending');
        const cover=this.route.coverSource||window.AEON_ENGLISH_COVERS?.get(title.id)?.url||window.AeonCoverStore.prepared(title.id);
        this.runtime.openTitle(title.id,cover ? new URL(cover,location.href).href : undefined);
      }
      this.revealDetail();
    }
    runtimePage(page) {
      if(!this.runtime?.ready || !this.runtime.openSettingsPage)return;
      this.runtimeFrame.title=page==='settings'?'App settings':'Help';
      if(this.runtimeFrame.contentWindow.location.hash!=='#/'+page)this.runtime.openSettingsPage(page);
      this.runtimeFrame.contentWindow.scrollTo({top:this.route.runtimeY||0,behavior:'instant'});
    }
    library() { this.layoutPage('library'); }
    collection() {
      const collection = data.collections.find(list => list.id === this.route.collection);
      if (!collection) {this.heading('List unavailable');this.body.append(button('Open Library',()=>this.go({type:'library'}),'more'));return;}
      this.body.append(el('header','feed-page-heading',el('h3','',collection.name)));
      this.localFeedResults(this.body,collection,true);
    }
    switchUpdates(kind) {
      const previous=this.route.kind||'statuses';
      if(previous===kind)return;
      this.route.kind=kind;this.route.limit=60;this.route.y=0;
      const tabs=this.body.querySelector('.updates-tabs');
      for(const tab of tabs.children){
        const active=tab.dataset.updateKind===kind;
        tab.classList.toggle('active',active);
        tab.setAttribute('aria-selected',String(active));
      }
      this.body.scrollTop=0;
      const panel=this.body.querySelector('.updates-results');
      this.renderUpdateResults(panel,kind);
      for(const animation of panel.getAnimations())animation.cancel();
      const direction=['statuses','popularity','chapters'].indexOf(kind)>['statuses','popularity','chapters'].indexOf(previous)?1:-1;
      const motion=animateOwned(panel,[{opacity:0,transform:'translateX('+(direction*10)+'px)'},{opacity:1,transform:'translateX(0)'}],{duration:220,easing:DETAIL_EASING});
      motion.onfinish=()=>motion.cancel();
      this.capture();this.writeHistory();
      const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();
    }
    updates() {
      this.heading('Updates');
      const kind=this.route.kind||'statuses';
      const tabs=el('div','chips updates-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Update type');
      for(const [key,name] of [['statuses','Status'],['popularity','Popularity'],['chapters','Chapters']]){
        const tab=button(name,()=>this.switchUpdates(key),key===kind?'active':'');
        tab.dataset.updateKind=key;tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(key===kind));tabs.append(tab);
      }
      const results=el('div','updates-results');results.setAttribute('role','tabpanel');
      this.body.append(tabs,results);this.renderUpdateResults(results,kind);
    }
    renderUpdateResults(panel,kind) {
      const events=(data.updates[kind]||[]).filter(event=>titles[event.id]&&(!this.englishOnly||this.officialTitleIds.has(event.id)))
        .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
      panel.replaceChildren();
      if(!events.length){
        panel.append(el('p','empty',this.englishOnly?'No updates for titles with an official English release.':'No updates in this snapshot.'));
        return;
      }
      const groupsByDate=new Map();
      const label=value=>pretty(String(value||'').replace(/-/g,' '));
      let shown=0;
      const addBatch=end=>{
        for(;shown<end;shown++){
          const event=events[shown],period=updateDateLabel(event.date);
          let grid=groupsByDate.get(period);
          if(!grid){
            grid=el('div','title-grid updates-grid');grid.style.setProperty('--columns',2);
            panel.append(el('section','updates-day',[el('h4','updates-day-label',period),grid]));
            groupsByDate.set(period,grid);
          }
          const card=this.card(event.id);card.classList.add('update-card');
          card.dataset.returnKey='update:'+kind+':'+event.id+':'+event.date+':'+shown;
          const delta=event.to-event.from;
          const headline=kind==='chapters'?'+'+delta+(delta===1?' chapter':' chapters'):label(event.to);
          const context=kind==='chapters'?event.to+' total chapters':event.from?'Previously '+label(event.from):'';
          const change=el('span','update-change',el('strong','',headline));
          if(context)change.append(el('span','',context));
          const date=el('time','visually-hidden',event.date);date.dateTime=event.date;
          change.append(date);card.append(change);grid.append(card);
        }
      };
      addBatch(Math.min(events.length,this.route.limit||60));
      if(shown<events.length){
        const more=button('Show more updates',()=>{
          more.remove();addBatch(Math.min(events.length,shown+60));this.route.limit=shown;
          if(shown<events.length)panel.append(more);
          this.capture();this.writeHistory();
          const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();
        },'more show-more-button','ChevronDown');
        more.style.overflowAnchor='none';panel.append(more);
      }
    }
    activityRoute(patch={}) {
      const r=this.route;return {type:'activity',activitySection:r.activitySection||'global',activityFollowingKind:r.activityFollowingKind||'users',activityFollowingQuery:r.activityFollowingQuery||'',activitySource:r.activitySource,activityCustomOpen:r.activityCustomOpen,activityPeriod:r.activityPeriod,activitySort:r.activitySort,activitySearchOnly:r.activitySearchOnly,activityUser:r.activityUser,activityTitle:r.activityTitle,activitySearchMode:r.activitySearchMode,activityView:r.activityView||'activity',...patch};
    }
    activityUser() {return this.route.activityUser||((this.route.activitySection==='you')?this.activitySelf:null);}
    currentActivityFeed() {
      if(this.isActivityInsights())return this.currentActivityInsights();
      const user=this.activityUser(),title=this.route.activityTitle;
      if(user&&this.route.activityView==='favourites'){
        if(!this.activityFavouriteFeeds.has(user.id))this.activityFavouriteFeeds.set(user.id,new window.AeonUserFavourites(user));
        return this.activityFavouriteFeeds.get(user.id);
      }
      let following=null;
      if(this.route.activitySection==='following'&&!user&&!title){const kind=this.route.activityFollowingKind||'users';following={kind,ids:this.activityFollows[kind].map(x=>Number(kind==='users'?x.id:x.mediaId)).sort((a,b)=>a-b)};}
      if(!user&&!title&&!following)return this.activityFeed;
      if(following){
        let feed=this.activityFollowingFeeds.get(following.kind);const signature=following.ids.join(',');
        if(!feed){feed=new window.AeonActivityFeed(null,null,following);feed.followSignature=signature;this.activityFollowingFeeds.set(following.kind,feed);if(this.activityFollowingDirty[following.kind]){feed.loaded=true;feed.needsRefresh=Boolean(following.ids.length);}}
        else if(feed.followSignature!==signature){feed.following=following;feed.followSignature=signature;feed.items=feed.items.filter(item=>following.ids.includes(following.kind==='users'?item.user.id:item.media.id));feed.loaded=true;feed.needsRefresh=Boolean(following.ids.length);feed.page=1;feed.hasMore=Boolean(following.ids.length);feed.version++;feed.error='';}
        if(!following.ids.length){feed.loaded=true;feed.hasMore=false;feed.needsRefresh=false;}
        return feed;
      }
      const key=(user?.id||'global')+':'+(title?.mediaId||'all')+(following?':'+following.kind+':'+following.ids.join(','):'');
      if(!this.activityUsers.has(key)){const feed=new window.AeonActivityFeed(user,title,following);if(following&&!following.ids.length){feed.loaded=true;feed.hasMore=false;}this.activityUsers.set(key,feed);}
      return this.activityUsers.get(key);
    }
    openActivityUser(user) {
      if(user?.id){if(this.activityUser()?.id!==user.id||this.route.activityTitle)this.go(this.activityRoute({activitySection:this.route.activitySection==='following'?'following':'global',activitySearchOnly:false,activityUser:{id:user.id,name:user.name},activityTitle:null,activitySearchMode:'users',activityView:'activity'}));return;}
      void this.findActivityUser(user?.name);
    }
    openActivityTitle(title) {
      this.go(this.activityRoute({activitySearchOnly:false,activityTitle:{id:title.id,mediaId:Number(title.source.anilist.id),name:title.display_title},activitySearchMode:'titles',activityView:'activity'}));
    }
    closeActivityTitle() {
      if(this.stack.length>1){this.back();return;}
      this.route.activityTitle=null;this.route.activitySearchMode='titles';this.route.y=0;this.route.rails={};
      this.renderBody();this.writeHistory();
    }
    markActivityFollowChanged(kind) {
      this.activityFollowVersion++;this.activityFollowingDirty[kind]=true;localStorage.setItem('aeon-activity-following-dirty',JSON.stringify(this.activityFollowingDirty));
    }
    activityFollowButton(kind,record) {
      const field=kind==='users'?'id':'mediaId';const followed=()=>this.activityFollows[kind].some(x=>x[field]===record[field]);
      const control=button(followed()?'Following':'Follow',()=>{
        if(followed())this.activityFollows[kind]=this.activityFollows[kind].filter(x=>x[field]!==record[field]);else this.activityFollows[kind].push({...record});
        localStorage.setItem('aeon-activity-follows-v1',JSON.stringify(this.activityFollows));this.markActivityFollowChanged(kind);
        control.textContent=followed()?'Following':'Follow';control.setAttribute('aria-pressed',String(followed()));control.classList.toggle('is-followed',followed());
        for(const entry of this.pages.values())if(entry.type==='activity')entry.signature=null;
        this.writeHistory();
      },'small-btn activity-follow');control.setAttribute('aria-label',(kind==='users'?'Follow user ':'Follow title ')+record.name);control.setAttribute('aria-pressed',String(followed()));control.classList.toggle('is-followed',followed());return control;
    }
    activityManageFollowing(kind,container=this.body) {
      const panel=el('div','activity-follow-manager');
      for(const record of this.activityFollows[kind]){
        const open=button('',()=>kind==='users'?this.openActivityUser(record):this.go(this.activityRoute({activityTitle:record,activityView:'activity'})),'activity-follow-name');
        if(kind==='titles'){const local=this.activityTitles().get(Number(record.mediaId)),display=local?previewTitle(local):titles[record.id];open.classList.add('has-cover');if(display)open.append(image(display,'activity-follow-cover'));else{const placeholder=el('span','activity-follow-cover activity-follow-cover-placeholder',icon('Library'));placeholder.setAttribute('aria-hidden','true');open.append(placeholder);}}
        open.append(el('span','activity-follow-label',record.name),icon('ChevronRight'));
        const remove=button('',()=>{const field=kind==='users'?'id':'mediaId';this.activityFollows[kind]=this.activityFollows[kind].filter(x=>x[field]!==record[field]);localStorage.setItem('aeon-activity-follows-v1',JSON.stringify(this.activityFollows));this.markActivityFollowChanged(kind);this.capture();this.renderBody();},'activity-unfollow','X');remove.setAttribute('aria-label','Unfollow '+record.name);
        panel.append(el('div','activity-follow-row'+(kind==='titles'?' has-title-cover':''),[open,remove]));
      }
      if(!panel.children.length)panel.append(el('p','small','Nothing followed yet. Find a '+(kind==='users'?'user':'title')+' below to follow.'));
      container.append(panel);
    }
    openActivityTitlePicker() {
      if(this.activityFollowPicker)return;this.capture();this.writeHistory();
      const overlay=el('div','collection-overlay activity-follow-picker'),sheet=el('section','collection-sheet activity-title-picker');sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-label','Follow titles');
      const picker=this.activityFollowPicker={overlay,version:this.activityFollowVersion,selected:new Map(this.activityFollows.titles.map(t=>[t.mediaId,t]))};
      const close=button('',()=>{picker.closing=true;history.back();},'selection-close','X');close.setAttribute('aria-label','Close title picker');
      const count=el('span','activity-picker-count'),done=button('Done',()=>{picker.closing=true;history.back();},'small-btn');
      const input=el('input');input.type='search';input.placeholder='Search titles to follow';input.setAttribute('aria-label','Search titles to follow');input.autocomplete='off';
      const clear=button('',()=>{input.value='';render();input.focus();},'activity-picker-clear','X');clear.setAttribute('aria-label','Clear title search');clear.hidden=true;
      const search=el('div','activity-picker-search',[icon('Search'),input,clear]);
      const list=el('div','activity-title-picker-list');
      const render=()=>{
        list.replaceChildren();count.textContent=picker.selected.size+' selected';clear.hidden=!input.value;
        if(!input.value.trim()){list.append(el('p','activity-picker-hint','Search for a title to add. Your selections stay while you search.'));return;}
        const eligible=(this.runtime?.catalog||[]).filter(t=>t.type==='manhwa'&&t.source?.anilist?.id&&this.runtime.isActivityVisible(t)&&(this.runtime.settings.searchAdultTags||['safe','suggestive'].includes(t.content_rating))&&(!this.englishOnly||this.officialTitleIds.has(t.id)));
        const choices=window.AeonTitleSearch.search(eligible,input.value,{limit:50}).sort((a,b)=>Number(picker.selected.has(b.source.anilist.id))-Number(picker.selected.has(a.source.anilist.id)));
        for(const title of choices){const id=Number(title.source.anilist.id),row=button('',()=>{if(picker.selected.has(id))picker.selected.delete(id);else picker.selected.set(id,{id:title.id,mediaId:id,name:title.display_title});this.activityFollows.titles=[...picker.selected.values()];localStorage.setItem('aeon-activity-follows-v1',JSON.stringify(this.activityFollows));this.markActivityFollowChanged('titles');row.setAttribute('aria-pressed',String(picker.selected.has(id)));row.classList.toggle('checked',picker.selected.has(id));row.lastElementChild.replaceWith(icon(picker.selected.has(id)?'Check':'Plus'));count.textContent=picker.selected.size+' selected';},'activity-title-pick'+(picker.selected.has(id)?' checked':''));row.setAttribute('aria-label','Follow '+title.display_title);row.setAttribute('aria-pressed',String(picker.selected.has(id)));row.append(image(previewTitle(title),'activity-title-thumb'),el('span','',title.display_title),icon(picker.selected.has(id)?'Check':'Plus'));list.append(row);}
        if(!choices.length)list.append(el('p','small','No titles match your current filters.'));
      };
      picker.input=input;picker.clearSearch=()=>{input.value='';render();};
      input.oninput=render;sheet.append(el('div','sheet-head',[close,el('h3','','Follow titles'),done]),search,count,list);overlay.append(sheet);overlay.onclick=event=>{if(event.target===overlay){picker.closing=true;history.back();}};this.phone.append(overlay);render();
      history.pushState({...history.state,aeonActivityFollowPicker:true},'',location.href);animateOwned(sheet,[{transform:'translateY(24px)',opacity:0},{transform:'translateY(0)',opacity:1}],{duration:220,easing:DETAIL_EASING});
    }
    closeActivityTitlePicker() {
      const picker=this.activityFollowPicker;if(!picker)return;this.activityFollowPicker=null;picker.overlay.remove();
      if(picker.version!==this.activityFollowVersion){this.capture();this.renderBody();this.writeHistory();}
    }
    activityYouSetup(container=this.body) {
      const panel=el('section','activity-you-setup');panel.append(el('h4','','Your AniList activity'),el('p','small','Save your AniList username or numeric ID.'));
      const form=el('form','activity-account-form'),input=el('input');input.placeholder='AniList username or ID';input.setAttribute('aria-label','Your AniList username or ID');input.autocomplete='off';input.value=this.activitySelf?.name||'';
      const save=button('Save',null,'small-btn');save.type='submit';const status=el('p','small');status.setAttribute('role','status');
      form.append(input,save);form.onsubmit=async event=>{event.preventDefault();if(!input.value.trim()||save.disabled)return;save.disabled=true;status.textContent='Finding your account…';try{const user=await window.AeonActivityApi.findUser(input.value.trim().replace(/^@/,''));this.activitySelf={id:user.id,name:user.name};localStorage.setItem('aeon-activity-self',JSON.stringify(this.activitySelf));if(panel.isConnected)this.go(this.activityRoute({activitySection:'you',activityEditSelf:false,activityUser:null,activityTitle:null,activityView:'activity'}));}catch(error){status.textContent=error.message;}finally{save.disabled=false;}};
      panel.append(form,status);if(this.activitySelf)panel.append(button('Cancel',()=>this.go(this.activityRoute({activityEditSelf:false})),'small-btn'));container.append(panel);
    }
    searchActivityTitles(query,container) {
      container.replaceChildren();const words=query.toLowerCase().trim().split(/\s+/).filter(Boolean);if(!words.length){container.hidden=true;return [];}
      const eligible=(this.runtime?.catalog||[]).filter(title=>title.type==='manhwa'&&title.source?.anilist?.id&&this.runtime.isActivityVisible(title)&&(this.runtime.settings.searchAdultTags||['safe','suggestive'].includes(title.content_rating))&&(!this.englishOnly||this.officialTitleIds.has(title.id)));
      const matches=window.AeonTitleSearch.search(eligible,query,{limit:8});
      for(const title of matches){const row=button('',()=>this.openActivityTitle(title),'activity-title-option');row.setAttribute('aria-label','Activity for '+title.display_title);row.append(image(previewTitle(title),'activity-title-thumb'),el('span','',title.display_title),icon('ChevronRight'));container.append(row);}
      if(!matches.length)container.append(el('p','activity-title-empty','No matching titles with your current filters.'));
      container.hidden=false;return matches;
    }

    async findActivityUser(name) {
      name=String(name||'').trim().replace(/^@/,'');if(!name)return;
      const surface=this.body,request=this.activityLookup=(this.activityLookup||0)+1;
      const status=surface.querySelector('.activity-search-status'),submit=surface.querySelector('.activity-user-search button');
      status.textContent='Finding user…';submit.disabled=true;
      try{
        const user=await window.AeonActivityApi.findUser(name);
        if(this.body===surface&&this.route.type==='activity'&&request===this.activityLookup)this.openActivityUser(user);
      }catch(error){if(this.body===surface&&request===this.activityLookup)status.textContent=error.message;}
      finally{submit.disabled=false;if(status.textContent==='Finding user…')status.textContent='';}
    }
    updateActivityControls() {
      clearTimeout(this.activityCooldownTimer);
      if(this.route.type!=='activity')return;
      const feed=this.currentActivityFeed(),refresh=this.body.querySelector('[aria-label="Refresh activity"]');if(!refresh)return;
      const seconds=Math.max(0,Math.ceil((Math.max(feed.refreshAt,feed.retryAt,window.AeonActivityApi.blockedUntil,window.AeonActivityApi.nextAt)-Date.now())/1000));
      refresh.disabled=feed.loading||feed.samplePending||seconds>0;refresh.lastChild.textContent=seconds?'Refresh '+seconds+'s':'Refresh';
      const usage=window.AeonActivityApi.usage,meter=this.body.querySelector('.activity-request-budget');if(meter){meter.textContent=usage.available+' left · '+usage.limit+'/min';meter.title=usage.used+' requests in the last 60 seconds';}
      if(seconds||usage.used)this.activityCooldownTimer=setTimeout(()=>this.updateActivityControls(),1000);
    }
    activityTitles() {
      const catalog=this.runtime?.catalog||[];
      if(this.activityCatalog!==catalog){this.activityCatalog=catalog;this.activityByAniList=new Map();this.activityByLocal=new Map();for(const title of catalog)if(title.type==='manhwa'&&title.source?.anilist?.id){this.activityByAniList.set(Number(title.source.anilist.id),title);this.activityByLocal.set(title.id,title);}}
      return this.activityByAniList;
    }
    async loadActivity(reset=false) {
      const feed=this.currentActivityFeed();if(feed.loading||feed.samplePending)return;
      const updatedBefore=feed.updatedAt;const request=feed.load(reset||Boolean(feed.needsRefresh));this.updateActivityResults();await request;this.rememberSelfActivity(feed);if(feed.title&&!feed.user&&!feed.error&&feed.updatedAt!==updatedBefore){const shared=this.currentReadingFeed();await shared.ready;shared.finalChapters[feed.title.mediaId]=window.AeonFinalChapter(this.activityTitles().get(feed.title.mediaId));if(shared.updateTitleActivity(feed.title.mediaId,feed.items,feed.updatedAt,{nextPage:feed.page,hasMore:feed.hasMore}))this.readingChanged(shared);}if(feed.following&&!feed.error&&!feed.needsRefresh){this.activityFollowingDirty[feed.following.kind]=false;localStorage.setItem('aeon-activity-following-dirty',JSON.stringify(this.activityFollowingDirty));}for(const node of this.phone.querySelectorAll('.activity-spinner'))for(const animation of node.getAnimations())animation.cancel();this.updateActivityResults();
    }
    updateActivityResults() {
      if(this.route.type==='home'){this.updateHomeSelfActivity();return;}
      if(this.route.type!=='activity'||this.route.query)return;
      const container=this.body.querySelector('.activity-results');if(!container)return;
      if(this.isActivityInsights())this.activityInsightResults(container);else if(this.route.activityView==='favourites'&&this.activityUser())this.activityFavouriteResults(container);else this.activityResults(container);const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();
    }
    activity() {
      const refresh=button('Refresh',()=>this.loadActivity(true),'small-btn','RefreshCw');refresh.setAttribute('aria-label','Refresh activity');
      this.heading('Activity',el('div','activity-heading-actions',[refresh,el('p','activity-request-budget')]));
      const section=this.route.activitySection||'global';
      Object.assign(this.body.dataset,{activitySection:section,activityUser:String(this.activityUser()?.id||''),activityTitle:String(this.route.activityTitle?.mediaId||'')});
      const sections=el('div','activity-section-tabs');sections.setAttribute('role','tablist');sections.setAttribute('aria-label','Activity section');
      for(const [key,label] of [['global','Global'],['following','Following'],['you','You']]){const tab=button(label,()=>{if(section!==key)this.go(this.activityRoute({activitySection:key,activityUser:null,activityTitle:null,activitySearchOnly:false,activityView:'activity',activityEditSelf:false,...(key==='global'?{activityPeriod:'day'}:{})}));},section===key?'active':'');tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(section===key));sections.append(tab);}this.body.append(sections);const content=el('div','activity-content');this.body.append(content);
      if(section==='you'&&(!this.activitySelf||this.route.activityEditSelf)){refresh.hidden=true;this.activityYouSetup(content);this.updateActivityControls();return;}
      const followedKind=this.route.activityFollowingKind||'users';
      if(section==='following'){
        const row=el('div','activity-follow-toolbar'),tabs=el('div','activity-search-modes');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Followed activity type');
        for(const [kind,label] of [['users','Users'],['titles','Titles']]){const tab=button(label,()=>this.go(this.activityRoute({activityFollowingKind:kind,activityFollowingQuery:'',activityUser:null,activityTitle:null,activityView:'activity'})),followedKind===kind?'active':'');tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(followedKind===kind));tabs.append(tab);}
        const manage=button('Manage',()=>{this.route.activityManage=!this.route.activityManage;this.capture();this.renderBody();this.writeHistory();},'small-btn activity-manage'+(this.route.activityManage?' is-active':''),'Settings');manage.setAttribute('aria-pressed',String(Boolean(this.route.activityManage)));manage.setAttribute('aria-expanded',String(Boolean(this.route.activityManage)));const add=button(followedKind==='titles'?'Add titles':'Add user',()=>{if(followedKind==='titles')this.openActivityTitlePicker();else this.go(this.activityRoute({activitySection:'global',activityUser:null,activityTitle:null,activitySearchOnly:true,activitySearchMode:'users'}));},'small-btn','Plus');row.append(tabs,el('div','activity-scope-actions',[add,manage]));content.append(row);if(this.route.activityManage)this.activityManageFollowing(followedKind,content);
      }
      if(this.isActivityInsights()){this.activityInsights(content);return;}
      if(section==='you'){const identity=el('div','activity-user-scope',[el('strong','',this.activitySelf.name),button('Change account',()=>this.go(this.activityRoute({activityEditSelf:true})),'small-btn')]);content.append(identity);}
      const shell=el('div','activity-search-shell');
      const modes=el('div','activity-search-modes');modes.setAttribute('role','tablist');modes.setAttribute('aria-label','Activity search type');
      const form=el('form','activity-user-search');form.setAttribute('role','search');
      const input=el('input');input.type='search';input.autocomplete='off';input.spellcheck=false;
      const submit=button('',null,'activity-user-submit','Search');submit.type='submit';
      const searchStatus=el('p','activity-search-status');searchStatus.setAttribute('role','status');
      const matches=el('div','activity-title-matches');matches.hidden=true;matches.setAttribute('aria-label','Matching activity titles');
      const changeMode=mode=>{
        this.activityLookup=(this.activityLookup||0)+1;this.route.activitySearchMode=mode;this.writeHistory();
        input.placeholder=mode==='titles'?'Find a title':'Find an AniList user';input.setAttribute('aria-label',mode==='titles'?'Search Activity by title':'Search Activity by username');
        input.value=mode==='titles'?this.route.activityTitle?.name||'':this.route.activityUser?.name||'';
        submit.setAttribute('aria-label',mode==='titles'?'Find title activity':'Find user activity');submit.disabled=false;
        matches.hidden=true;matches.replaceChildren();searchStatus.textContent='';
        for(const tab of modes.children){const active=tab.dataset.mode===mode;tab.classList.toggle('active',active);tab.setAttribute('aria-selected',String(active));}
      };
      for(const [mode,label] of [['users','Users'],['titles','Titles']]){const tab=button(label,()=>changeMode(mode));tab.dataset.mode=mode;tab.setAttribute('role','tab');modes.append(tab);}
      changeMode(section==='following'?(this.route.activityUser||this.route.activityTitle?this.route.activitySearchMode||followedKind:followedKind):this.route.activitySearchMode||'users');
      if(section==='following')modes.hidden=true;
      const followingSearch=section==='following'&&!this.route.activityUser&&!this.route.activityTitle;
      const filterFollowing=()=>{this.route.activityFollowingQuery=input.value;this.updateActivityResults();this.writeHistory();};
      if(followingSearch){input.placeholder=followedKind==='titles'?'Search followed titles':'Search followed users';input.setAttribute('aria-label',input.placeholder);input.value=this.route.activityFollowingQuery||'';}
      input.oninput=()=>{searchStatus.textContent='';if(followingSearch){filterFollowing();return;}if(this.route.activitySearchMode==='titles')this.searchActivityTitles(input.value,matches);};
      input.onkeydown=event=>{if(event.key==='Escape')matches.hidden=true;if(event.key==='ArrowDown'&&!matches.hidden){event.preventDefault();matches.querySelector('button')?.focus();}};
      form.append(...(section==='following'?[icon('Search'),input,submit]:[input,submit]));input.after(this.clearSearchButton(input));form.onsubmit=event=>{event.preventDefault();if(followingSearch){filterFollowing();return;}if(this.route.activitySearchMode==='titles'){const found=this.searchActivityTitles(input.value,matches);const exact=found.find(t=>t.display_title.toLowerCase()===input.value.trim().toLowerCase());if(exact||found.length===1)this.openActivityTitle(exact||found[0]);else matches.querySelector('button')?.focus();}else void this.findActivityUser(input.value);};
      if(section!=='following')form.insertBefore(modes,form.firstChild);shell.append(form,searchStatus,matches);content.append(shell);
      if(this.route.activityUser){const selected=el('div','activity-user-scope',[el('span','',['Activity by ',el('strong','',this.route.activityUser.name)]),el('div','activity-scope-actions',[this.activityFollowButton('users',this.route.activityUser),button('Everyone',()=>this.go(this.activityRoute({activityUser:null,activityView:'activity'})),'small-btn','X')])]);content.append(selected);}
      if(this.route.activityTitle){
        const scope=this.route.activityTitle,local=this.activityTitles().get(scope.mediaId),selected=el('div','activity-user-scope activity-title-scope single-title-identity');
        if(local){if(!titles[local.id])titles[local.id]=previewTitle(local);selected.dataset.titleId=local.id;const cover=button('',()=>this.openCard(local.id,selected),'single-title-cover');cover.setAttribute('aria-label','Details for '+titles[local.id].name);cover.append(el('span','poster',image(titles[local.id])));selected.append(cover);}
        const info=el('div','single-title-info',[el('span','single-title-eyebrow',this.activityUser()?'Reader activity':'Readers of this title'),button(scope.name,()=>local&&this.openCard(local.id,selected),'single-title-name book-title'),el('div','activity-scope-actions',[this.activityFollowButton('titles',scope),button('Close',()=>this.closeActivityTitle(),'small-btn close-title-activity','X')])]);selected.append(info);content.append(selected);
      }
      const user=this.activityUser();
      if(user){const views=el('div','activity-profile-tabs');views.setAttribute('role','tablist');views.setAttribute('aria-label','User activity view');for(const [view,label] of [['activity','Activity'],['favourites','Favourites']]){const selected=(this.route.activityView||'activity')===view;const tab=button(label,()=>{if(!selected)this.go(this.activityRoute({activityView:view,activityTitle:view==='favourites'?null:this.route.activityTitle}));},selected?'active':'');tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(selected));views.append(tab);}content.append(views);}
      const viewContent=el('div','activity-view-content');content.append(viewContent);
      if(this.route.activitySearchOnly&&!this.activityUser()&&!this.route.activityTitle){refresh.hidden=true;viewContent.append(button('Back to activity rankings',()=>this.go(this.activityRoute({activitySearchOnly:false})),'more'),el('p','empty','Search a title or AniList user above.'));this.updateActivityControls();return;}
      if(section==='following'&&!this.route.activityUser&&!this.route.activityTitle&&!this.activityFollows[followedKind].length){refresh.hidden=true;viewContent.append(el('p','empty','Follow '+(followedKind==='users'?'users':'titles')+' to see their latest activity here.'));this.updateActivityControls();return;}
      if(!this.route.activityTitle)viewContent.append(el('p','activity-intro',this.route.activityView==='favourites'?'Favourite manhwa · AniList':'What people are reading · AniList'),el('p','activity-safety',this.runtime?.settings?.searchAdultTags?'Manhwa · Adult content enabled':'Manhwa · Safe & Suggestive'));
      const results=el('section','activity-results');results.setAttribute('aria-label','Manhwa activity');viewContent.append(results);if(this.route.activityView==='favourites'&&this.activityUser())this.activityFavouriteResults(results);else this.activityResults(results);
      this.updateActivityControls();const feed=this.currentActivityFeed(),sharedTitle=this.route.activityTitle&&!this.activityUser()&&Boolean(this.currentReadingFeed().entryFor(this.route.activityTitle.mediaId));if(!sharedTitle&&!feed.loaded&&!feed.loading&&!feed.error&&(!this.showingSelfActivity()||Date.now()>=(feed.refreshFinishedAt||0)+3600000))void this.loadActivity();
      if(this.showingSelfActivity())this.updateHomeSelfActivity();
    }
    isActivityInsights() {
      return this.route.type==='activity'&&!this.activityUser()&&!this.route.activityTitle&&!this.route.activitySearchOnly&&((this.route.activitySection||'global')==='global'||(this.route.activitySection==='following'&&this.route.activityFollowingKind==='titles'));
    }
    activityInsightSources() {
      const group=findGroup('TRENDING');
      const standard=(group?.feeds||[]).map(id=>({id,name:pretty(feeds[id].name.replace(/trending/ig,'').trim()),ids:feeds[id].ids,kind:'Trending'}));
      const custom=this.customCollections().map(feed=>({id:feed.id,name:feed.name,definition:feed,kind:'Custom feed'}));
      return [...standard,{id:'all',name:'All',ids:standard.flatMap(source=>source.ids),kind:'TrendingAll'},...custom];
    }
    activityInsightPool() {
      this.activityTitles();const byId=this.activityByLocal;
      const followed=this.route.activitySection==='following';
      const sources=this.activityInsightSources(),source=followed?{id:'followed',name:'Followed titles',ids:this.activityFollows.titles.map(t=>t.id),kind:'Your selection'}:sources.find(s=>s.id===this.route.activitySource)||sources[0];
      const sourceIds=source?.definition?this.runtime.queryFeed(source.definition,window.AEON_NAV_RULES.settings).items.map(t=>t.id):source?.ids||[];
      const all=sourceIds.map(id=>byId.get(id)).filter(t=>t?.source?.anilist?.id&&this.runtime.isActivityVisible(t)&&(!this.englishOnly||this.officialTitleIds.has(t.id)));
      const unique=[...new Map(all.map(t=>[Number(t.source.anilist.id),t])).values()];
      const sharedPool=['Trending','TrendingAll'].includes(source?.kind)?this.readingCandidates().filter(row=>source.kind==='TrendingAll'||row.band===source.id).map(row=>row.local).filter(t=>!this.englishOnly||this.officialTitleIds.has(t.id)):unique.slice(0,100);
      return {source,all:unique,selected:sharedPool};
    }
    currentActivityInsights() {
      const pool=this.activityInsightPool(),ids=pool.selected.map(t=>Number(t.source.anilist.id)),store=this.currentReadingFeed();
      const standard=['Trending','TrendingAll'].includes(pool.source?.kind),category=standard?pool.source.id:'scope:'+pool.source?.id+':'+ids.join(',');
      if(!standard)store.ensureScope(category,ids,Object.fromEntries(pool.selected.map(t=>[Number(t.source.anilist.id),window.AeonFinalChapter(t)])));
      const key=store.key+':'+category+':'+ids.join(',');this.activityInsightsCache ||=new Map();
      if(!this.activityInsightsCache.has(key))this.activityInsightsCache.set(key,new window.AeonActivityInsights(ids,store,category==='all'?(findGroup('TRENDING')?.feeds||[]):[category]));
      return this.activityInsightsCache.get(key);
    }
    activityInsights(content) {
      const pool=this.activityInsightPool(),feed=this.currentActivityInsights();
      if(this.route.activitySection!=='following'){
        const heading=el('div','insight-source-heading',[el('span','small','Weekly Trending candidates'),button('Find user / title',()=>this.go(this.activityRoute({activitySearchOnly:true})),'small-btn','Search')]);content.append(heading);
        const bands=el('div','insight-bands');bands.setAttribute('aria-label','Activity title pool');
        const sources=this.activityInsightSources();
        for(const source of sources.filter(s=>['Trending','TrendingAll'].includes(s.kind))){const tab=button(source.name,()=>this.go(this.activityRoute({activitySource:source.id})),pool.source?.id===source.id?'active':'');tab.setAttribute('aria-pressed',String(pool.source?.id===source.id));bands.append(tab);}content.append(bands);
        const custom=el('details','insight-custom activity-custom-picker');custom.open=this.route.activityCustomOpen??(pool.source?.kind==='Custom feed');const customKey=this.historyKey;custom.ontoggle=()=>{if(this.historyKey===customKey){this.route.activityCustomOpen=custom.open;this.writeHistory();}};
        custom.append(el('summary','',pool.source?.kind==='Custom feed'?'Custom feed · '+pool.source.name:'Choose a custom feed'));
        const choices=el('div','insight-custom-choices');for(const source of sources.filter(s=>s.kind==='Custom feed')){const choice=button(source.name,()=>this.go(this.activityRoute({activitySource:source.id})),pool.source?.id===source.id?'active':'');choice.setAttribute('aria-pressed',String(pool.source?.id===source.id));choices.append(choice);}if(!choices.children.length)choices.append(el('p','small','Create a custom feed in Library to compare its titles here.'));custom.append(choices);content.append(custom);
      }
      if(this.route.activitySection==='following'){
        const form=el('form','activity-user-search'),input=el('input');input.type='search';input.placeholder='Search followed titles';input.setAttribute('aria-label',input.placeholder);input.value=this.route.activityFollowingQuery||'';
        input.oninput=()=>{this.route.activityFollowingQuery=input.value;const words=input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);for(const tile of this.body.querySelectorAll('.insight-tile'))tile.hidden=!words.every(word=>tile.querySelector('.book-title').textContent.toLowerCase().includes(word));this.writeHistory();};form.onsubmit=event=>event.preventDefault();form.append(icon('Search'),input,this.clearSearchButton(input));content.append(form);
      }
      const period=this.activityInsightPeriod(),sort=this.route.activitySort||'activity';
      const tabs=el('div','activity-profile-tabs insight-periods');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Activity period');
      for(const [key,label] of [['now','Active now'],['day','Daily change'],['week','Weekly change']]){const tab=button(label,()=>this.changeActivityInsightView({activityPeriod:key}),period===key?'active':'');tab.dataset.period=key;tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(period===key));tabs.append(tab);}content.append(tabs);
      const sorting=el('div','insight-sorts');sorting.setAttribute('aria-label','Rank activity by');
      for(const [key,label] of [['activity','Activity'],['delta','Increase'],['growth','Growth %']]){const tab=button(label,()=>this.changeActivityInsightView({activitySort:key}),(period==='now'?key==='activity':sort===key)?'active':'');tab.dataset.sort=key;tab.disabled=period==='now'&&key!=='activity';tab.setAttribute('aria-pressed',String(period==='now'?key==='activity':sort===key));sorting.append(tab);}content.append(el('div','insight-tools',[sorting,this.columnsControl()]));
      const view=el('div','activity-view-content'),results=el('section','activity-results insight-results');results.setAttribute('aria-label','Title activity ranking');view.append(results);content.append(view);this.activityInsightResults(results);
      // Counts, samples and refreshes come from the shared activity store.
      this.currentReadingFeed();
    }
    activityInsightPeriod() {return this.route.activityPeriod||((this.route.activitySection||'global')==='global'?'day':'now');}
    changeActivityInsightView(patch) {
      if(Object.entries(patch).every(([key,value])=>(this.route[key]||(key==='activityPeriod'?this.activityInsightPeriod():'activity'))===value))return;
      this.finishNavigationTransition();this.activityInsightMotion?.cancel();Object.assign(this.route,patch);
      const period=this.activityInsightPeriod(),sort=period==='now'?'activity':this.route.activitySort||'activity';
      for(const tab of this.body.querySelectorAll('[data-period]')){const active=tab.dataset.period===period;tab.classList.toggle('active',active);tab.setAttribute('aria-selected',String(active));}
      for(const tab of this.body.querySelectorAll('[data-sort]')){const active=tab.dataset.sort===sort;tab.classList.toggle('active',active);tab.setAttribute('aria-pressed',String(active));tab.disabled=period==='now'&&tab.dataset.sort!=='activity';}
      const y=this.body.scrollTop;this.updateActivityResults();this.body.scrollTop=y;this.capture();this.writeHistory();
      const results=this.body.querySelector('.activity-results');
      if(results)this.activityInsightMotion=animateOwned(results,[{opacity:0,transform:'translateX(18px)'},{opacity:1,transform:'translateX(0)'}],{duration:260,easing:DETAIL_EASING});
    }
    titleActivityLink(local,tile,className) {
      const link=button('',()=>this.selection?this.openCard(local.id,tile):this.openActivityTitle(local),className+' title-activity-link','Info');link.title='Readers of this title';link.setAttribute('aria-label','Readers of '+local.display_title);return link;
    }
    activityInsightResults(container) {
      const pool=this.activityInsightPool(),feed=this.currentActivityInsights(),period=this.activityInsightPeriod(),sort=period==='now'?'activity':this.route.activitySort||'activity';
      const byId=new Map(feed.items.map(m=>[m.id,m]));
      const rows=pool.selected.filter(local=>byId.has(Number(local.source.anilist.id))).map(local=>({local,...feed.measure(byId.get(Number(local.source.anilist.id)),period)}));
      rows.sort((a,b)=>{const key=sort==='activity'?'current':sort;return (b[key]??-Infinity)-(a[key]??-Infinity)||(b.current??-Infinity)-(a.current??-Infinity)||a.local.display_title.localeCompare(b.local.display_title);});
      if(this.columnMotion){this.columnMotion.clock.onComplete=null;clearTimeout(this.columnMotion.nativeDoneTimer);this.columnMotion.restoreAnchor?.();for(const animation of this.columnMotion.animations)animation.cancel();for(const [card,height] of this.columnMotion.heights||[])card.style.height=height;this.columnMotion=null;}
      for(const spinner of container.querySelectorAll('.activity-spinner'))for(const animation of spinner.getAnimations())animation.cancel();
      container.replaceChildren();
      const intro=el('div','insight-summary',[el('strong','',pool.source?.name||'Activity'),el('span','',pool.selected.length+' titles'+(pool.all.length>pool.selected.length?' · first '+pool.selected.length+' of '+pool.all.length:'')+' · '+(period==='now'?'past hour':'completed days'))]);container.append(intro);
      const dates=period==='now'?'Activity events in the past hour, not unique readers.':period==='day'?'Latest completed day vs the day before.':'Last 7 completed days vs the preceding 7.';
      container.append(el('p','insight-explainer',dates));
      if(feed.anchor&&period!=='now'){const fmt=t=>new Date(t*1000).toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'}),n=period==='week'?7:1;container.append(el('p','insight-window',(n===1?fmt(feed.anchor):fmt(feed.anchor-(n-1)*86400)+' – '+fmt(feed.anchor))+' vs '+(n===1?fmt(feed.anchor-86400):fmt(feed.anchor-(2*n-1)*86400)+' – '+fmt(feed.anchor-n*86400))+' · AniList daily buckets'));}
      if(!pool.selected.length)container.append(el('p','empty','No AniList-linked titles match your filters in this selection.'));
      else if(!feed.loaded&&!feed.loading&&!feed.error)container.append(button('Load activity for '+pool.selected.length+' titles',()=>this.loadActivity(),'more'));
      if(feed.loaded){
        const list=el('div','title-grid insight-grid');list.style.setProperty('--columns',this.feedColumns);let rank=0;
        const makeRow=row=>{
          const local=row.local;if(!titles[local.id])titles[local.id]=previewTitle(local);
          const tile=el('article','cover-card insight-tile');tile.dataset.mediaId=local.source.anilist.id;tile.dataset.titleId=local.id;const words=this.route.activitySection==='following'?(this.route.activityFollowingQuery||'').toLowerCase().trim().split(/\s+/).filter(Boolean):[];tile.hidden=!words.every(word=>local.display_title.toLowerCase().includes(word));
          const poster=el('span','poster',image(titles[local.id]));
          poster.append(el('span','rank',row.current===null?'—':String(++rank)));
          const stats=el('span','insight-stats',[el('strong','insight-count',row.current===null?'—':row.current.toLocaleString()),el('span','insight-stat-label',period==='now'?'events / hour':'activity events')]);
          if(period!=='now'){
            stats.append(el('span','insight-previous',row.previous===null?'Previous unavailable':'Previously '+row.previous.toLocaleString()));
          }
          poster.append(stats);
          const open=button('',()=>this.openCard(local.id,tile),'insight-open');open.setAttribute('aria-label','Details for '+local.display_title);open.append(poster,el('span','book-title',local.display_title));this.bindCoverHold(open,local.id);
          tile.append(open,this.titleActivityLink(local,tile,'insight-details'));return tile;
        };
        const shown=pool.source?.kind==='TrendingAll'?Math.max(60,this.route.limit||60):rows.length;
        for(const row of rows.slice(0,shown))list.append(makeRow(row));container.append(list);
        if(pool.source?.kind==='TrendingAll')this.appendMoreButton(container,list,rows.length,index=>makeRow(rows[index]));
        const time=el('p','insight-updated','Updated '+new Date(feed.fetchedAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));container.append(time);
      }
      if(feed.loading){const status=el('p','activity-loading',[el('span','activity-spinner'),'Loading title activity…']);status.setAttribute('role','status');container.append(status);animateOwned(status.querySelector('.activity-spinner'),[{transform:'rotate(0deg)'},{transform:'rotate(360deg)'}],{duration:850,iterations:Infinity});}
      if(feed.error)container.append(el('p','activity-error',feed.error),button('Try again',()=>this.loadActivity(),'more'));
      this.updateActivityControls();
    }
    activityFavouriteResults(container) {
      const feed=this.currentActivityFeed(),byId=this.activityTitles();
      if(!container.querySelector('.columns-control'))container.append(el('div','tool-line activity-favourites-tools',[el('span','small','Manhwa'),this.columnsControl()]));
      let grid=container.querySelector('.activity-favourites-grid');if(!grid){grid=el('div','title-grid activity-favourites-grid');container.append(grid);}
      grid.style.setProperty('--columns',this.feedColumns);
      const visible=feed.items.map(media=>({media,local:byId.get(media.id)})).filter(({media,local})=>local&&this.runtime.isActivityVisible(local)&&(this.runtime.settings.searchAdultTags||(media.isAdult===false&&['safe','suggestive'].includes(local.content_rating)))&&(!this.englishOnly||this.officialTitleIds.has(local.id)));
      const existing=new Map([...grid.children].map(n=>[Number(n.dataset.titleId),n]));let position=0;
      for(const {local} of visible){let card=existing.get(local.id);if(!card){if(!titles[local.id])titles[local.id]=previewTitle(local);card=this.card(local.id);}if(grid.children[position]!==card)grid.insertBefore(card,grid.children[position]||null);position++;}
      const keep=new Set(visible.map(x=>x.local.id));for(const node of grid.children)if(!keep.has(Number(node.dataset.titleId)))node.remove();
      let footer=container.querySelector('.activity-footer');if(!footer){footer=el('div','activity-footer');container.append(footer);}footer.replaceChildren();this.updateActivityControls();
      if(feed.loading){const status=el('p','activity-loading','Loading manhwa favourites…');status.setAttribute('role','status');footer.append(status);}
      else if(feed.error){footer.append(el('p','activity-error',feed.error),button('Try again',()=>this.loadActivity(),'more'));}
      else{if(!visible.length)footer.append(el('p','empty','No manhwa favourites match your current filters in this batch.'));if(feed.hasMore)footer.append(button('Load more favourites',()=>this.loadActivity(),'more'));}
    }
    activityChapterSummary(container,entries) {
      let panel=container.querySelector('.activity-chapter-summary');
      if(!this.route.activityTitle||this.activityUser()||!entries.length){panel?.remove();return;}
      const summary=window.AeonChapterActivitySummary(entries,this.route.activityTitle.mediaId,window.AeonFinalChapter(this.activityTitles().get(this.route.activityTitle.mediaId)));
      if(summary.chapter===null){panel?.remove();return;}
      if(!panel){panel=el('section','activity-chapter-summary');panel.setAttribute('aria-label','Recent chapter readership');container.prepend(panel);}
      panel.replaceChildren();
      panel.append(el('p','chapter-summary-label','Most common last-read chapter'));
      panel.append(el('div','chapter-summary-values',[el('strong','chapter-summary-number',[el('span','','Ch. '),String(summary.chapter)]),el('span','chapter-summary-readers',[el('strong','',summary.readers.toLocaleString()),el('span','',summary.readers===1?'unique reader':'unique readers')])]));
      panel.title='Uses each person’s newest reading update in this sample. Ranges count by their ending chapter. Shows the chapter with the most unique readers, requiring at least five readers in the past 24 hours and a single leading chapter. This is not a confirmed release number.';
      panel.append(el('p','chapter-summary-sample','Past 24h · '+summary.sampleSize+' latest '+(summary.sampleSize===1?'activity':'activities')));
      panel.append(el('p','chapter-summary-basis','Latest reading or completion update per person'));
    }
    titleActivityTile(item,local,existing,showReader) {
      const tile=existing||el('article','cover-card reading-tile activity-action-tile');tile.dataset.activityId=item.id;tile.dataset.titleId=local.id;
      if(!existing){
        const badge=el('div','reading-badge self-activity-badge action-tile-values');tile.append(badge);
        const external=el('a','activity-anilist-link activity-cover-external',icon('ExternalLink'));external.target='_blank';external.rel='noopener noreferrer';external.title='Open activity on AniList';external.onclick=()=>{this.capture();this.writeHistory();};tile.append(external);
        const footer=el('div','action-tile-footer',el('time','self-activity-time'));tile.append(footer);
      }
      const info=this.ownActivityLabel(item),stats=[item.id,info.label,info.value].join(':');tile.classList.toggle('is-long-range',Boolean(info.value&&info.value.length>12));
      if(tile.dataset.readingStats!==stats){const badge=tile.querySelector('.action-tile-values');badge.dataset.kind=info.kind;const mark=el('span','activity-state-mark');mark.setAttribute('aria-hidden','true');if(info.kind==='paused'){mark.classList.add('is-paused');mark.append(el('i'),el('i'));}else mark.append(icon(info.kind==='reading'?(info.label==='Reread'?'RefreshCw':'Library'):({completed:'Check',planning:'Bookmark',dropped:'X'}[info.kind]||'Library')));badge.replaceChildren(el('span','self-activity-label',[mark,el('span','activity-state-text',info.value?(info.label==='Reread'?'Reread':'Read chapter'):info.kind==='planning'?'Planning':'List update')]),el('strong','self-activity-value',info.value?info.value.replace(/^Ch\.\s*/,''):info.label));tile.dataset.readingStats=stats;}
      tile.classList.toggle('reader-discovery-card',showReader);tile.dataset.readerId=item.user?.id||'';
      let reader=tile.querySelector('.activity-grid-reader');if(showReader){if(!reader){reader=button('',()=>this.openActivityUser(item.user),'activity-reader activity-grid-reader reader-identity');
        const avatar=el('span','reader-avatar',String(item.user?.name||'?').slice(0,2).toUpperCase());avatar.setAttribute('aria-hidden','true');const url=item.user?.avatar?.medium;if(url&&/^https:\/\//.test(url)){const photo=el('img','reader-avatar-photo');photo.src=url;photo.alt='';photo.loading='lazy';photo.decoding='async';photo.onerror=()=>photo.remove();avatar.append(photo);}
        reader.append(avatar,el('span','activity-reader-name',item.user?.name||'AniList reader'),icon('ChevronRight'));reader.setAttribute('aria-label','View all manhwa activity by '+(item.user?.name||'AniList reader'));reader.title=item.user?.name||'';
      }if(tile.firstElementChild!==reader)tile.prepend(reader);tile.onclick=event=>{if(!event.target.closest('button,a'))this.openActivityUser(item.user);};}else{reader?.remove();tile.onclick=null;}
      const time=tile.querySelector('time'),date=new Date(item.createdAt*1000),age=Math.max(0,Date.now()/1000-item.createdAt);time.dateTime=date.toISOString();time.title=date.toLocaleString();time.textContent=age<60?'Just now':age<3600?Math.floor(age/60)+'m ago':age<86400?Math.floor(age/3600)+'h ago':updateDateLabel(date.toISOString());
      const external=tile.querySelector('.activity-cover-external');external.href='https://anilist.co/activity/'+Number(item.id);external.setAttribute('aria-label','Open '+(item.user?.name||'reader')+' activity on AniList');if(item.siteUrl)try{const url=new URL(item.siteUrl);if(url.protocol==='https:'&&url.hostname==='anilist.co'&&/^\/activity\/\d+\/?$/.test(url.pathname))external.href=url.href;}catch{}
      return tile;
    }
    flushActivityGrid() {
      const container=this.activityGridDeferred;this.activityGridDeferred=null;
      if(container?.isConnected&&container.closest('.surface')===this.body&&this.route.type==='activity'){this.activityResults(container);const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();}
    }
    activityResults(container) {
      if(this.columnMotion?.heights?.some(([card])=>container.contains(card))){this.activityGridDeferred=container;return;}
      const arrival=container.isConnected&&!this.navigationTransition?this.captureReadingArrival(container,true):null;
      const feed=this.currentActivityFeed(),byId=this.activityTitles();
      const sampled=feed.items.filter(item=>{const local=byId.get(item.media.id);return local&&this.runtime?.isActivityVisible?.(local)&&(this.runtime.settings.searchAdultTags||(item.media.isAdult===false&&['safe','suggestive'].includes(local.content_rating)))&&(!this.englishOnly||this.officialTitleIds.has(local.id));}).sort((a,b)=>b.createdAt-a.createdAt||b.id-a.id);
      container.classList.toggle('reader-discovery-results',Boolean(this.route.activityTitle&&!this.activityUser()));this.activityChapterSummary(container,sampled);
      const discovery=Boolean(this.route.activityTitle&&!this.activityUser()),seenReaders=new Set(),entries=discovery?sampled.filter(item=>{const id=item.user?.id;if(!Number.isSafeInteger(id)||id<=0||seenReaders.has(id))return false;seenReaders.add(id);return true;}):sampled;
      if(!container.querySelector('.activity-stream-tools'))container.append(el('div','tool-line activity-stream-tools',[el('span','small activity-stream-count'),this.columnsControl()]));
      const counter=container.querySelector('.activity-stream-count');counter.textContent=entries.length+(discovery?' readers':' activities');counter.title=discovery?'Most recent action per reader from '+sampled.length+' loaded activities':'';
      const list=container.querySelector('.activity-list')||el('div','activity-list title-grid activity-cover-grid reading-items');list.classList.toggle('title-action-grid',Boolean(this.route.activityTitle));list.style.setProperty('--columns',this.feedColumns);
      const present=new Map([...list.children].map(n=>[n.dataset.activityId,n]));let position=0;
      for(const item of entries){const row=this.route.activityTitle?this.titleActivityTile(item,byId.get(item.media.id),present.get(String(item.id)),!this.activityUser()):this.activityCoverCard(item,byId.get(item.media.id),present.get(String(item.id)),!this.activityUser());row.classList.add('activity-entry');present.delete(String(item.id));if(list.children[position]!==row)list.insertBefore(row,list.children[position]||null);position++;}
      for(const row of present.values())row.remove();
      const words=this.route.activitySection==='following'&&!this.route.activityUser&&!this.route.activityTitle?(this.route.activityFollowingQuery||'').toLowerCase().trim().split(/\s+/).filter(Boolean):[];
      for(const row of list.children){
        if(!words.length){row.hidden=false;continue;}
        const text=(this.route.activityFollowingKind==='titles'?row.querySelector('.book-title')?.textContent||'':row.querySelector('.activity-reader-name')?.textContent||'').toLowerCase();row.hidden=!words.every(w=>text.includes(w));
      }
      let footer=container.querySelector('.activity-footer');if(!footer){footer=el('div','activity-footer');container.append(list,footer);}for(const node of footer.querySelectorAll('.activity-spinner'))for(const animation of node.getAnimations())animation.cancel();footer.replaceChildren();
      if(arrival)this.animateReadingArrival(container,arrival);this.updateActivityControls();
      if(feed.loading){const status=el('p','activity-loading',[el('span','activity-spinner'),'Finding recent manhwa activity…']);status.setAttribute('role','status');footer.append(status);animateOwned(status.querySelector('.activity-spinner'),[{transform:'rotate(0deg)'},{transform:'rotate(360deg)'}],{duration:850,iterations:Infinity});}
      else if(feed.error){const message=el('p','activity-error',feed.error);message.setAttribute('role','status');footer.append(message,button('Try again',()=>this.loadActivity(),'more'));}
      else if(!feed.loaded)footer.append(el('p','activity-follow-pending','Press Refresh to load activity.'));
      else{
        if(entries.length&&![...list.children].some(row=>!row.hidden))footer.append(el('p','empty','No matching activity in the loaded results.'));
        if(!entries.length&&!feed.needsRefresh)footer.append(el('p','empty',this.englishOnly?'No recent activity for official English releases in this batch. Load more, or switch EN off.':'No recent manhwa activity matches your content settings in this batch.'));
        if(feed.needsRefresh)footer.append(el('p','activity-follow-pending','Follow list updated. Press Refresh when you want new activity.'));
        if(feed.hasMore&&!feed.needsRefresh){const more=button(feed.samplePending?'Loading more activity…':'Load more activity',()=>this.loadActivity(),'more');more.disabled=Boolean(feed.samplePending);footer.append(more);}
      }
    }
    homeEdit() {
      this.heading('Home previews');
      this.body.append(el('p', 'summary', 'Choose feeds to show on Home. Their rules and rankings stay attached to the same feed.'));
      this.pins.forEach((id, index) => {
        const row = el('div', 'directory-row', el('span', '', pretty(feeds[id].name)));
        const actions = el('div', 'actions');
        for (const direction of [-1, 1]) {
          const next = index + direction;
          const move = button('', () => {
            [this.pins[index], this.pins[next]] = [this.pins[next], this.pins[index]];
            this.capture(); this.renderBody(); this.motion();
          }, 'arrow', direction < 0 ? 'ArrowUp' : 'ArrowDown');
          move.disabled = next < 0 || next >= this.pins.length;
          move.setAttribute('aria-label', 'Move ' + pretty(feeds[id].name) + (direction < 0 ? ' up' : ' down'));
          actions.append(move);
        }
        row.append(actions); this.body.append(row);
      });
      Object.values(feeds).filter(feed => feed.name.toLowerCase().includes(this.route.query.toLowerCase())).forEach(feed => {
        const active = this.pins.includes(feed.id);
        const row = button('', () => { this.capture(); this.pins = active ? this.pins.filter(id => id !== feed.id) : [...this.pins, feed.id]; this.renderBody(); }, 'directory-row');
        row.append(el('span', '', [pretty(feed.name), el('small', '', pretty(groups.get(feed.family).name))]), icon(active ? 'Check' : 'Plus'));
        this.body.append(row);
      });
    }
    pageSignature(route=this.route) {
      
      return JSON.stringify([this.layoutVersion,this.navigationModelRevision||0,route.customPage,route.layoutId,route.feedQuery,route.type, route.query, route.feed, route.family, route.hub, route.collection, route.kind, route.limit, this.feedColumns, this.pins, this.englishOnly, ['home','reading'].includes(route.type)?[this.activitySelf?.id,this.activityUsers.get(this.activitySelf?.id+':all')?.version,this.runtime?.settings.searchRelationshipTags,this.runtime?.settings.searchAdultTags,this.sharedReadingSnapshot?.savedAt,this.sharedReadingSnapshot?.version,route.readingBand,route.readingQuery]:null, route.type==='activity'?[route.activitySource,route.activityPeriod,route.activitySort,route.activitySearchOnly,route.activitySection,route.activityFollowingKind,route.activityFollowingQuery,route.activityView,route.activityEditSelf,route.activityManage,this.activitySelf?.id,this.activityFollowVersion,route.activityUser?.id,route.activityTitle?.mediaId,this.currentActivityFeed().version,this.runtime?.settings.searchRelationshipTags,this.runtime?.settings.searchAdultTags]:0, ['library','collection','reorder'].includes(route.type) ? this.collectionVersion : 0]);
    }
    updateTitleActivityAtmosphere() {
      if(this.route.type==='title')return;
      const scope=this.route.type==='activity'?this.route.activityTitle:null,local=scope&&this.activityTitles().get(scope.mediaId),title=local?previewTitle(local):titles[scope?.id];
      const active=Boolean(scope&&title);this.phone.classList.toggle('has-title-activity',active);
      if(!this.titleAtmosphere&&!active)return;
      if(!this.titleAtmosphere){this.titleAtmosphere=el('div','title-activity-atmosphere');this.titleAtmosphere.setAttribute('aria-hidden','true');this.phone.prepend(this.titleAtmosphere);}
      const layer=this.titleAtmosphere,key=active?String(title.id):'';if(layer.dataset.title===key)return;
      const opacity=Number(getComputedStyle(layer).opacity);this.titleAtmosphereMotion?.cancel();
      if(active)layer.replaceChildren(image(title,'title-activity-art'));
      layer.dataset.title=key;layer.style.opacity=active?'1':'0';
      const motion=this.titleAtmosphereMotion=animateOwned(layer,[{opacity:active&&key!==this.titleAtmosphereKey?0:opacity},{opacity:active?1:0}],{duration:340,easing:DETAIL_EASING,fill:'both'});this.titleAtmosphereKey=key;motion.onfinish=()=>motion.cancel();
    }
    renderBody(rebuild = true) {
      const route = this.route;this.updateTitleActivityAtmosphere();
      if(route.type!=='title')this.detailScrollEntry=null;
      const runtimePage=route.type==='settings';
      this.phone.classList.toggle('show-runtime-page',runtimePage);
      this.runtimeFrame?.contentDocument?.documentElement.classList.toggle('aeon-app-settings-preview',runtimePage||Boolean(this.navigationTransition?.fromSettings));
      route.limit=Math.max(60,route.limit||60);
      this.phone.classList.toggle('show-detail', route.type === 'title' && !route.query);
      if(route.type!=='title')this.phone.classList.remove('runtime-modal');
      const signature = this.pageSignature();
      const hadPreviousPage=this.pages.size>0;
      const layoutType=!route.query&&['home','explore','library'].includes(route.type)?route.type:null;
      let cached = this.pages.get(this.historyKey);
      if (!cached) {
        cached=layoutType?this.layoutPages.get(layoutType):null;
        if(!cached){
          if (this.pages.size) {
            if(this.body!==this.detailUnderlay?.body)this.body.hidden = true;
            this.body = el('main', 'surface');
            this.phone.insertBefore(this.body, this.nav);
          }
          cached = { body: this.body, signature: null, type:route.type };
          if(layoutType)this.layoutPages.set(layoutType,cached);
        }
        this.pages.set(this.historyKey, cached);
      }
      for (const entry of this.pages.values()) entry.body.hidden = (entry !== cached && entry.body!==this.detailUnderlay?.body && entry.body!==this.navigationTransition?.body) || (entry===cached && ((route.type==='title' && !route.query)||runtimePage));
      this.body = cached.body;
      this.body.classList.toggle('layout-page',!route.query&&['home','explore','library'].includes(route.type));
      if(layoutType&&['home','explore'].includes(layoutType)&&!cached.preparing){
        for(const property of ['position','left','top','width','visibility','pointer-events'])this.body.style.removeProperty(property);
      }
      if(!this.initialModelPaint&&layoutType&&['home','explore'].includes(layoutType)&&cached.signature!==signature&&(cached.preparing||hadPreviousPage)){
        if(cached.preparing&&cached.prepareSignature!==signature)this.cancelLayoutPreparation?.(layoutType);
        if(!cached.preparing||cached.prepareSignature!==signature)this.preparePeerLayout?.(layoutType,{urgent:true});
        for(const property of ['position','left','top','width','visibility','pointer-events'])this.body.style.removeProperty(property);
        this.body.scrollTop=route.y||0;
        return;
      }
      if (!rebuild && cached.signature === signature) {
        if (route.type === 'title' && !route.query) this.title();
        if(runtimePage)this.runtimePage(route.type);
        this.body.scrollTop = route.y || 0;
        return;
      }
      cached.signature = signature;
      this.body.replaceChildren();
      // Keep recent screens mounted so Back reveals their existing covers.
      while (this.pages.size > 6) {
        // Keep one retained surface per main tab. History may own several keys
        // for the same tab, so dropping an alias must not remove its shared body.
        const oldest = [...this.pages.keys()].find(key => key !== this.historyKey && this.pages.get(key).body!==this.detailUnderlay?.body && this.pages.get(key).body!==this.navigationTransition?.body);
        if(!oldest)break;
        const oldEntry=this.pages.get(oldest),oldBody=oldEntry.body;
        this.pages.delete(oldest);
        const retained=[...this.pages.values()].some(entry=>entry.body===oldBody)||[...this.layoutPages.values()].some(entry=>entry.body===oldBody);
        if(!retained)oldBody.remove();
      }
      // Search reuses cards after replacing the result wrapper. Prune only
      // once those cards are reattached, so in-flight covers keep their owners.
      queueMicrotask(pruneCoverLoads);
      if (route.query.trim()) {
        this.heading('Search'); this.searchEverything(); return;
      }
      ({ customize:()=>this.customizePage(), 'layout-add':()=>this.layoutAddPage(), 'layout-edit':()=>this.layoutEditor(), home: () => this.home(), 'live-zone': () => this.liveZonePage(), explore: () => this.explore(), hub: () => this.hub(), family: () => this.family(), feed: () => this.feed(), directory: () => this.directory(), title: () => this.title(), settings:()=>this.runtimePage('settings'),learn:()=>this.learnPage(),library: () => this.library(), updates: () => this.updates(), collection: () => this.collection(), reorder: () => this.reorderCollection(), 'home-edit': () => this.homeEdit() }[route.type] || (() => this.home()))();
      this.body.scrollTop = route.y || 0;
      this.body.querySelectorAll('[data-rail]').forEach(rail => { rail.scrollLeft = route.rails?.[rail.dataset.rail] || 0; });
    }
    visibleSharedBox(element) {
      const box=this.sharedBox(element);if(!box)return null;
      const phone=this.phone.getBoundingClientRect(),surface=(element.closest('.surface')||this.body).getBoundingClientRect(),nav=this.nav.getBoundingClientRect();
      const top=Math.max(phone.top,surface.top)-phone.top;
      const bottom=Math.min(phone.bottom,surface.bottom,nav.top)-phone.top;
      const visible=Math.min(box.top+box.height,bottom)-Math.max(box.top,top);
      return visible>=Math.min(8,box.height/2) ? box : null;
    }
    sharedBox(element, inFrame = false, visualFrame = false) {
      if (!element) return null;
      const rect=element.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const phone=this.phone.getBoundingClientRect();
      const frame=inFrame ? (visualFrame ? this.runtimeFrame.getBoundingClientRect() : {left:phone.left+this.runtimeFrame.offsetLeft,top:phone.top+this.runtimeFrame.offsetTop}) : {left:0,top:0};
      const style=element.ownerDocument.defaultView.getComputedStyle(element);
      return {left:rect.left+frame.left-phone.left,top:rect.top+frame.top-phone.top,width:rect.width,height:rect.height,
        borderRadius:style.borderRadius,fontSize:style.fontSize,lineHeight:style.lineHeight,fontWeight:style.fontWeight,
        letterSpacing:style.letterSpacing,fontFamily:style.fontFamily,color:style.color,backgroundColor:style.backgroundColor,
        borderColor:style.borderColor,boxShadow:style.boxShadow,
        textAlign:style.textAlign,fontStyle:style.fontStyle,fontStretch:style.fontStretch,fontVariant:style.fontVariant,
        fontVariantNumeric:style.fontVariantNumeric,fontFeatureSettings:style.fontFeatureSettings,fontVariationSettings:style.fontVariationSettings,
        fontKerning:style.fontKerning,fontSynthesis:style.fontSynthesis,wordSpacing:style.wordSpacing,wordBreak:style.wordBreak,
        overflowWrap:style.overflowWrap,whiteSpace:style.whiteSpace,textTransform:style.textTransform,direction:style.direction};
    }
    captureDetailUnderlay(card) {
      return {body:this.body,source:card,inert:this.body.inert,aria:this.body.getAttribute('aria-hidden'),scroll:this.body.scrollTop,hidden:[]};
    }
    mountDetailUnderlay(record) {
      if(!record)return;
      this.detailUnderlay=record;
      const body=record.body;
      body.hidden=false;body.inert=true;body.setAttribute('aria-hidden','true');
      // Keep the live scroller in its existing layout and compositor layer.
      // Repositioning/clipping it for the slide can discard its painted tiles.
      body.scrollTop=record.scroll;
    }
    activateDetailUnderlay(clock, hideSource=true) {
      const record=this.detailUnderlay;if(!record || record.active)return;
      record.active=true;
      // Only the departing card's shared fields leave their slots.
      // The rest of the scroller is never faded, transformed or repainted.
      if(hideSource){
        hideMotionElement(record,record.source?.querySelector('.poster'),true);
        hideMotionElement(record,cardHeading(record.source),true);
      }
    }
    clearDetailUnderlay() {
      const record=this.detailUnderlay;if(!record)return;
      this.detailUnderlay=null;
      restoreMotionElements(record);
      record.body.inert=record.inert;if(record.aria===null)record.body.removeAttribute('aria-hidden');else record.body.setAttribute('aria-hidden',record.aria);
      record.body.hidden=record.body!==this.body;
    }
    copySharedTypography(element, box) {
      for(const key of ['fontFamily','fontSize','lineHeight','fontWeight','letterSpacing','color','textAlign','fontStyle','fontStretch','fontVariant','fontVariantNumeric','fontFeatureSettings','fontVariationSettings','fontKerning','fontSynthesis','wordSpacing','wordBreak','overflowWrap','whiteSpace','textTransform','direction'])if(box[key])element.style[key]=box[key];
    }
    captureTitleText(element,inFrame=false,visualFrame=false) {
      if(!element)return null;
      const box=this.sharedBox(element,inFrame,visualFrame),rect=element.getBoundingClientRect();
      if(!box)return null;
      const dx=box.left-rect.left,dy=box.top-rect.top,doc=element.ownerDocument;
      const walker=doc.createTreeWalker(element,4),units=[];
      const clip=element.ownerDocument.defaultView.getComputedStyle(element).overflow==='hidden';
      const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
      for(let node=walker.nextNode();node;node=walker.nextNode()){
        for(const {segment,index} of segmenter.segment(node.textContent)){
          const range=doc.createRange();range.setStart(node,index);range.setEnd(node,index+segment.length);
          const r=range.getBoundingClientRect();
          units.push({text:segment,left:r.left+dx,top:r.top+dy,width:r.width,height:r.height,fontWeight:doc.defaultView.getComputedStyle(node.parentElement).fontWeight,
            visible:!clip || (r.left<rect.right && r.right>rect.left && r.top<rect.bottom && r.bottom>rect.top)});
        }
      }
      return {text:units.map(unit=>unit.text).join(''),units};
    }
    animateTitleWords(flight,wrapper,from,to,source,target) {
      if(!source || !target)return;
      // One stationary coordinate space; each word has only its source and
      // destination pose. No parent travel, waypoint or second text layer.
      wrapper.classList.add('shared-element-flight');wrapper.setAttribute('aria-hidden','true');
      Object.assign(wrapper.style,{left:'0',top:'0',width:'100%',height:'100%'});
      this.sharedHost.append(wrapper);flight.overlays.push(wrapper);
      from={...from,left:0,top:0};to={...to,left:0,top:0};
      const runs=[];
      for(let i=0;i<target.units.length;i++){
        const end=target.units[i],start=source.units[i]?.text===end.text?source.units[i]:null;
        if(/\s/u.test(end.text)){runs.push({text:end.text,start:start?{...start}:{...end,left:from.left,top:from.top},end:{...end},visible:Boolean(start?.visible),space:true});continue;}
        const previous=runs.at(-1);
        if(previous && !previous.space && previous.visible===Boolean(start?.visible) && Math.abs(previous.end.top-end.top)<.5 && (!start || Math.abs(previous.start.top-start.top)<.5)){
          previous.text+=end.text;previous.end.width=end.left+end.width-previous.end.left;
          if(start)previous.start.width=start.left+start.width-previous.start.left;
        }else runs.push({text:end.text,start:start?{...start}:{...end,left:from.left,top:from.top},end:{...end},visible:Boolean(start?.visible)});
      }
      for(const run of runs.filter(Boolean)){
        const word=el('span','shared-title-word',run.text);this.copySharedTypography(word,to);
        Object.assign(word.style,{position:'absolute',left:'0',top:'0',whiteSpace:'pre',width:'max-content',height:'auto',lineHeight:'1',margin:'0',padding:'0',transformOrigin:'0 0',willChange:'transform'});
        wrapper.append(word);
        const measure=()=>{
          const range=document.createRange();range.selectNodeContents(word);
          const r=range.getBoundingClientRect(),b=word.getBoundingClientRect();
          return {x:r.left-b.left,y:r.top-b.top,width:r.width||1,height:r.height||1};
        };
        // Rasterize one fixed text layout. Only compositor transforms travel;
        // changing font weight or left/top during travel repaints mobile text.
        word.style.fontWeight=run.end.fontWeight||to.fontWeight;
        const glyph=measure();
        const sx=run.start.width/glyph.width,sy=run.start.height/glyph.height;
        const ex=run.end.width/glyph.width,ey=run.end.height/glyph.height;
        const first={transform:`translate3d(${run.start.left-glyph.x*sx}px,${run.start.top-glyph.y*sy}px,0) scale(${sx},${sy})`,opacity:run.visible?1:0};
        const last={transform:`translate3d(${run.end.left-glyph.x*ex}px,${run.end.top-glyph.y*ey}px,0) scale(${ex},${ey})`,opacity:1};
        Object.assign(word.style,first);
        const frames=run.visible?[first,last]:[first,{...first,offset:.55},last];
        flight.animations.push(animateOwned(word,frames,{duration:380,easing:DETAIL_EASING,fill:'both'},flight.clock));
      }
    }
    cancelSharedTransition(keepUnderlay=false) {
      this.primedDetailEntry?.animation.cancel();this.primedDetailEntry=null;
      this.waitingForDetailMotion=false;
      this.phone.classList.remove('detail-returning');
      if(this.detailPreparation){this.detailPreparation.cancelled=true;this.detailPreparation=null;}
      if(this.route?.type==='title')this.phone.classList.remove('detail-pending');
      if(!keepUnderlay)this.clearDetailUnderlay();
      for (const animation of this.arrivalAnimations || []) animation.cancel();
      this.arrivalAnimations=[];
      for(const animation of this.detailEntranceAnimations || [])animation.cancel();
      this.detailEntranceAnimations=[];
      const flight=this.sharedFlight;
      if (!flight) {restoreOrphanedMotionElements();return;}
      this.sharedFlight=null;
      flight.clock.onComplete=null;
      for (const animation of flight.animations) animation.cancel();
      for (const overlay of flight.overlays) overlay.remove();
      restoreMotionElements(flight);
      restoreOrphanedMotionElements();
      if(flight.returning)this.resumeLayoutClockAfterDetail?.(flight.rotationClockKey);
    }
    highlightArrival(elements, lighting=true) {
      // Settle the text without shifting the cover off its frame.
      this.arrivalAnimations=[];
      for(const element of elements.filter(element=>element?.isConnected)){
        const targets=element.classList.contains('detail-stat') || element.classList.contains('metric') ? [...element.querySelectorAll('strong,span')] : [element];
        for(const target of targets){
          const style=target.ownerDocument.defaultView.getComputedStyle(target);
          const filter=style.filter==='none'?'':style.filter+' ';
          const transform=style.transform==='none'?'':style.transform+' ';
          const resting={filter:filter+'brightness(1)',transform:transform+'translateY(0) scale(1)',transformOrigin:'50% 100%'};
          const frames=[
            {...resting,transform:transform+'translateY(-.7px) scale(1.003)',filter:filter+'drop-shadow(0 3px 3px rgba(0,0,0,.18)) brightness(1.015)'},
            {...resting,offset:.3,transform:transform+'translateY(.35px) scale(.999)',filter:filter+'drop-shadow(0 .7px .4px rgba(0,0,0,.38)) brightness(1.025)',textShadow:'0 -.4px .7px rgba(255,255,255,.13)'},
            {...resting,textShadow:style.textShadow}
          ];
          if(!lighting)for(const frame of frames){delete frame.filter;delete frame.textShadow;}
          const animation=animateOwned(target,frames,{duration:190,easing:'cubic-bezier(.2,.7,.2,1)'});
          animation.onfinish=()=>animation.cancel();this.arrivalAnimations.push(animation);
        }
      }
    }
    completeSharedFlightOnClock(flight,arrive) {
      const complete=()=>{
        if(this.sharedFlight!==flight)return;
        this.sharedFlight=null;flight.clock.onComplete=null;
        if(flight.returning)this.phone.classList.remove('detail-returning');
        else this.clearDetailUnderlay();
        // Reveal native content before removing its travelling replacement.
        restoreMotionElements(flight);
        for(const overlay of flight.overlays)overlay.remove();
        for(const animation of flight.animations)animation.cancel();
        if(flight.returning)this.resumeLayoutClockAfterDetail?.(flight.rotationClockKey);
        arrive?.();
      };
      flight.clock.completeAt=380;flight.clock.onComplete=complete;
      // Also support explicit finish/cancel during interruption and inspection.
      Promise.all(flight.animations.map(animation=>animation.finished)).then(complete)
        .catch(()=>{if(this.sharedFlight===flight)this.cancelSharedTransition();});
    }
    async prepareDetailTransition(origin,doc,direction) {
      this.cancelSharedTransition(true);this.pageAnimation?.cancel();
      const preparation=this.detailPreparation={id:String(this.route.title),cancelled:false};
      this.phone.classList.add('detail-pending');
      this.mountDetailUnderlay(this.pendingDetailUnderlay);this.pendingDetailUnderlay=null;
      const cover=doc.querySelector('.detail-cover');
      const artSource=this.route.coverSource || cover?.currentSrc || cover?.src;
      const art=origin?.cover && artSource ? el('img','shared-cover-flight') : null;
      if(art){
        art.alt='';art.decoding='sync';art.draggable=false;art.src=artSource;
      }
      let decodedArt=null;
      const prepareArt=art?.decode ? art.decode().then(()=>{decodedArt=art;},()=>{}) : Promise.resolve().then(()=>{decodedArt=art;});
      const ready=Promise.all([prepareArt,cover?.decode?.().catch(()=>{}),doc.fonts?.ready.catch(()=>{})]);
      await Promise.race([ready,new Promise(resolve=>setTimeout(resolve,100))]);
      await nextPaint();await nextPaint();
      if(preparation.cancelled || this.detailPreparation!==preparation || this.route.type!=='title' || String(this.route.title)!==preparation.id)return;
      const sourceCard=this.detailUnderlay?.source;
      if(origin && sourceCard?.isConnected){
        origin={...origin,cover:this.sharedBox(sourceCard.querySelector('.poster')),title:this.sharedBox(cardHeading(sourceCard)),
          rank:this.sharedBox(sourceCard.querySelector('.metric')),rankValue:this.sharedBox(sourceCard.querySelector('.metric strong')),rankLabel:this.sharedBox(sourceCard.querySelector('.metric-label'))};
        this.route.sharedOrigin=origin;this.writeHistory();
      }
      this.detailPreparation=null;
      const clock=primedMotionClock();
      this.primedDetailEntry={clock,animation:animateOwned(this.runtimeFrame,[{transform:'translateX(100%)',opacity:1},{transform:'translateX(0)',opacity:1}],{duration:380,easing:DETAIL_EASING},clock)};
      this.phone.classList.remove('detail-pending');
      if(!this.startSharedTransition(origin,doc,decodedArt)){this.activateDetailUnderlay(clock,false);this.enterDetailContent(clock);}

    }
    enterDetailContent(clock={start:null}) {
      for(const animation of this.detailEntranceAnimations || [])animation.cancel();
      const animation=this.primedDetailEntry?.clock===clock ? this.primedDetailEntry.animation : animateOwned(this.runtimeFrame,[{transform:'translateX(100%)',opacity:1},{transform:'translateX(0)',opacity:1}],{duration:380,easing:DETAIL_EASING},clock);
      this.primedDetailEntry=null;
      const underlay=this.detailUnderlay;
      animation.onfinish=()=>{
        animation.cancel();
        if(!this.sharedFlight && !this.detailPreparation && this.detailUnderlay===underlay)this.clearDetailUnderlay();
        const doc=this.runtimeFrame.contentDocument;
        if(doc)this.syncAppAccent(doc);
      };
      this.detailEntranceAnimations=[animation];
    }
    addCoverFlightBorder(cover,from,to,add) {
      if(!cover||cover.matches('.cover-fallback,[data-cover-below-standard]'))return;
      const accent=cover.ownerDocument.defaultView.getComputedStyle(cover).getPropertyValue('--detail-cover-accent').trim()
        ||cover.ownerDocument.defaultView.getComputedStyle(cover).getPropertyValue('--accent').trim();
      if(!accent)return;
      const border=el('div','shared-cover-flight-border');
      border.style.boxShadow=`inset 0 0 0 1px color-mix(in srgb,${accent} 68%,#fff 32%)`;
      add(border,from,to);
    }
    startSharedTransition(origin, doc, art) {
      const cover=doc.querySelector('.detail-cover');
      const heading=doc.querySelector('.detail-page h1');
      const rank=[...doc.querySelectorAll('.detail-stat')].find(element=>element.querySelector('span')?.textContent.trim()==='Fan Rank');
      if (!origin?.cover || !cover || !art?.complete || !art.naturalWidth || Math.abs(origin.viewport-this.phone.clientWidth)>2) return false;
      const coverEnd=this.sharedBox(cover,true);
      if(!coverEnd)return false;
      const flight=this.sharedFlight={id:String(this.route.title),clock:this.primedDetailEntry?.clock||primedMotionClock(),animations:[],overlays:[],hidden:[]};
      const hide=element=>hideMotionElement(flight,element);
      const geometry=box=>({left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px',borderRadius:box.borderRadius});
      const add=(element,from,to,text=false,panel=false)=>{
        if (!from || !to) return;
        element.classList.add('shared-element-flight');
        element.setAttribute('aria-hidden','true');
        Object.assign(element.style,geometry(from));
        if (text) {this.copySharedTypography(element,to);element.style.textAlign='center';}
        if (panel) Object.assign(element.style,{backgroundColor:to.backgroundColor,borderColor:to.borderColor,boxShadow:to.boxShadow});
        this.sharedHost.append(element);flight.overlays.push(element);
        const first=geometry(from),last=geometry(to);
        if(text)for(const key of ['fontSize','lineHeight','fontWeight','letterSpacing','color']){first[key]=from[key];last[key]=to[key];}
        if(panel)for(const key of ['backgroundColor','borderColor','boxShadow']){first[key]=from[key];last[key]=to[key];}
        flight.animations.push(animateOwned(element,[first,last],{duration:380,easing:DETAIL_EASING,fill:'both'},flight.clock));
      };
      hide(cover.closest('.detail-cover-shell')||cover);add(art,origin.cover,coverEnd);
      this.addCoverFlightBorder(cover,origin.cover,coverEnd,add);
      if(origin.title && heading){
        const to=this.sharedBox(heading,true),wrapper=el('div','shared-title-flight');
        const sourceHeading=cardHeading(this.detailUnderlay?.source);
        const sourceText=this.captureTitleText(sourceHeading),targetText=this.captureTitleText(heading,true);
        hide(heading);
        this.animateTitleWords(flight,wrapper,origin.title,to,sourceText,targetText);
      }
      if(origin.rank && rank){
        const value=rank.querySelector('strong'),label=rank.querySelector('span');
        const panel=this.sharedBox(rank,true),valueEnd=this.sharedBox(value,true),labelEnd=this.sharedBox(label,true);
        hide(value);hide(label);
        const rankPanel=el('div','shared-rank-panel');add(rankPanel,origin.rank,panel,false,true);
        flight.animations.push(animateOwned(rankPanel,[{opacity:1},{opacity:0,offset:.8},{opacity:0}],{duration:380,fill:'both'},flight.clock));
        if(value)add(el('div','shared-rank-value',value.textContent),origin.rankValue,valueEnd,true);
        if(label)add(el('div','shared-rank-label',label.textContent),origin.rankLabel,labelEnd,true);
      }
      // Give the stationary cover copy a paint before hiding the source card.
      void (async()=>{
        await nextPaint();await nextPaint();
        if(this.sharedFlight===flight)this.activateDetailUnderlay(flight.clock);
      })();
      this.enterDetailContent(flight.clock);
      this.completeSharedFlightOnClock(flight,()=>{
        if(this.route.type==='title' && String(this.route.title)===flight.id){
          this.syncAppAccent(doc);
          if(!origin.showcase)this.highlightArrival([heading,rank]);
        }
      });
      return true;
    }
    captureDetailReturn() {
      const doc=this.runtimeFrame.contentDocument,id=String(this.route.title);
      if(doc?.querySelector('.detail-page')?.dataset.titleId!==id)return null;
      const cover=doc.querySelector('.detail-cover'),heading=doc.querySelector('h1');
      const rank=[...doc.querySelectorAll('.detail-stat')].find(e=>e.querySelector('span')?.textContent.trim()==='Fan Rank');
      const movingCover=this.phone.querySelector('.shared-cover-flight'),movingTitle=this.phone.querySelector('.shared-title-flight');
      const movingValue=this.phone.querySelector('.shared-rank-value'),movingLabel=this.phone.querySelector('.shared-rank-label');
      const titleBox=movingTitle?this.sharedBox(movingTitle):this.sharedBox(heading,true,true);
      const frameTransform=getComputedStyle(this.runtimeFrame).transform;
      return {id,doc,frameTransform,cover,heading,rank,titleBox,showcase:this.route.sharedOrigin?.showcase,coverBox:movingCover?this.sharedBox(movingCover):this.sharedBox(cover,true,true),rankBox:this.sharedBox(rank,true,true),
        rankValue:rank?.querySelector('strong'),rankLabel:rank?.querySelector('span'),
        rankValueBox:movingValue?this.sharedBox(movingValue):this.sharedBox(rank?.querySelector('strong'),true,true),rankLabelBox:movingLabel?this.sharedBox(movingLabel):this.sharedBox(rank?.querySelector('span'),true,true),
        titleText:this.captureTitleText(movingTitle||heading,!movingTitle,true),
        src:this.route.coverSource || cover?.currentSrc || cover?.src,rail:this.route.sharedOrigin?.sourceRail,rotationClockKey:this.route.sharedOrigin?.rotationClockKey,
        sourceCardKey:this.route.sharedOrigin?.sourceCardKey,sourceActivityId:this.route.sharedOrigin?.sourceActivityId,sourceOccurrence:this.route.sharedOrigin?.sourceOccurrence};
    }
    startDetailReturn(view) {
      this.phone.classList.add('detail-returning');
      const candidates=[...this.body.querySelectorAll('.cover-card[data-title-id="'+view.id+'"],.single-title-identity[data-title-id="'+view.id+'"]')];
      const showcaseCard=view.showcase&&candidates.find(card=>card.closest('[data-rail]')?.dataset.rail===view.rail&&
        card.closest('.feed-showcase-slide:not(.is-cover-ahead,.is-leaving)'));
      const card=showcaseCard||candidates.find(card=>view.sourceCardKey&&card.dataset.returnKey===view.sourceCardKey)
        ||candidates.find(card=>view.sourceActivityId&&card.closest('[data-activity-id]')?.dataset.activityId===view.sourceActivityId)
        ||(Number.isInteger(view.sourceOccurrence)&&view.sourceOccurrence>=0?candidates[view.sourceOccurrence]:null)
        ||candidates.find(card=>view.rail&&card.closest('[data-rail]')?.dataset.rail===view.rail)
        ||candidates.find(card=>this.visibleSharedBox(card.querySelector('.poster')));
      const poster=card?.querySelector('.poster'),heading=cardHeading(card),rank=card?.querySelector('.metric');
      const destination=this.sharedBox(poster),titleBox=this.sharedBox(heading),rankBox=this.sharedBox(rank);
      const flight=this.sharedFlight={id:view.id,clock:primedMotionClock(),animations:[],overlays:[],hidden:[],returning:true,poster,destination,rotationClockKey:view.rotationClockKey};
      const hide=element=>hideMotionElement(flight,element,true);
      const box=b=>({left:b.left+'px',top:b.top+'px',width:b.width+'px',height:b.height+'px',borderRadius:b.borderRadius});
      const add=(element,from,to,text=false,panel=false)=>{
        if(!from||!to)return;
        element.classList.add('shared-element-flight');element.setAttribute('aria-hidden','true');Object.assign(element.style,box(from));
        if(text){this.copySharedTypography(element,to);element.style.textAlign='center';}
        if(panel)Object.assign(element.style,{backgroundColor:to.backgroundColor,borderColor:to.borderColor,boxShadow:to.boxShadow});
        this.sharedHost.append(element);flight.overlays.push(element);
        const first=box(from),last=box(to);
        if(text)for(const key of ['fontSize','lineHeight','fontWeight','letterSpacing','color']){first[key]=from[key];last[key]=to[key];}
        if(panel)for(const key of ['backgroundColor','borderColor','boxShadow']){first[key]=from[key];last[key]=to[key];}
        flight.animations.push(animateOwned(element,[first,last],{duration:380,easing:DETAIL_EASING,fill:'both'},flight.clock));
      };
      if(destination&&view.coverBox){
        const image=el('img','shared-cover-flight');image.alt='';image.src=view.src;image.decoding='sync';
        hide(view.cover?.closest('.detail-cover-shell')||view.cover);hide(poster);add(image,view.coverBox,destination);
        this.addCoverFlightBorder(view.cover,view.coverBox,destination,add);
        if(titleBox&&view.titleBox&&view.titleText){
          const wrapper=el('div','shared-title-flight'),targetText=this.captureTitleText(heading);
          hide(view.heading);hide(heading);
          this.animateTitleWords(flight,wrapper,view.titleBox,titleBox,view.titleText,targetText);
        }
        if(rankBox&&view.rankBox){
          const panel=el('div','shared-rank-panel');add(panel,view.rankBox,rankBox,false,true);
          flight.animations.push(animateOwned(panel,[{opacity:0},{opacity:.2,offset:.5},{opacity:1}],{duration:380,fill:'both'},flight.clock));
          const value=rank.querySelector('strong'),label=rank.querySelector('.metric-label');
          hide(view.rankValue);hide(view.rankLabel);
          add(el('div','shared-rank-value',value.textContent),view.rankValueBox,this.sharedBox(value),true);
          add(el('div','shared-rank-label',label.textContent),view.rankLabelBox,this.sharedBox(label),true);
        }
      }
      const exit=animateOwned(this.runtimeFrame,[{transform:view.frameTransform==='none'?'translateX(0)':view.frameTransform},{transform:'translateX(100%)'}],{duration:380,easing:DETAIL_EASING,fill:'both'},flight.clock);
      this.detailEntranceAnimations=[exit];flight.animations.push(exit);
      this.completeSharedFlightOnClock(flight,()=>{
        const doc=this.runtimeFrame.contentDocument;
        if(doc)this.syncAppAccent(doc);
        if(destination&&!view.showcase)this.highlightArrival([heading,rank],false);
        this.fadeLiveZoneHistoryLabel(poster);
      });
    }
    fadeLiveZoneHistoryLabel(poster) {
      const label=poster?.querySelector('.live-zone-history-overlay');
      if(!label?.isConnected)return;
      const clock={start:null};
      const timing={duration:260,easing:'ease-out',fill:'both'};
      for(const layer of label.children){
        const frames=[{opacity:0},{opacity:1}];
        if(layer.classList.contains('live-zone-history-blur')){
          const filter=getComputedStyle(layer).backdropFilter;
          if(filter&&filter!=='none'){
            frames[0].backdropFilter='blur(0px) saturate(1)';
            frames[1].backdropFilter=filter;
          }
        }
        const animation=animateOwned(layer,frames,timing,clock);
        const arrivals=this.arrivalAnimations ||= [];
        arrivals.push(animation);
        animation.onfinish=()=>{
          animation.cancel();
          const index=arrivals.indexOf(animation);
          if(index>=0)arrivals.splice(index,1);
        };
      }
    }
    reconcilePageVisibility() {
      const current=this.pages.get(this.historyKey)?.body;
      const runtime=['settings','title'].includes(this.route.type)&&!this.route.query;
      for(const entry of this.pages.values())entry.body.hidden=entry.body!==this.detailUnderlay?.body&&(entry.body!==current||runtime);
    }
    finishNavigationTransition() {
      const scene=this.navigationTransition;if(!scene)return;
      this.navigationTransition=null;
      if(scene.clock)scene.clock.onComplete=null;
      clearTimeout(scene.nativeDoneTimer);
      this.phone.classList.remove('navigation-from-detail','navigation-from-settings');
      if(!['settings','learn'].includes(this.route.type))this.runtimeFrame.contentDocument?.documentElement.classList.remove('aeon-app-settings-preview');
      if(scene.body && scene.body!==this.body)scene.body.hidden=true;
      scene.restoreChrome?.();
      for(const animation of scene.animations||[])animation.cancel();
      for(const record of scene.records||[]){
        if(record.style===null)record.node.removeAttribute('style');else record.node.setAttribute('style',record.style);
        record.node.inert=record.inert;
        if(record.aria===null)record.node.removeAttribute('aria-hidden');else record.node.setAttribute('aria-hidden',record.aria);
      }
      this.reconcilePageVisibility();
      for(const animation of scene.pausedFeedAnimations||[]){
        if(animation.effect?.target?.isConnected&&animation.playState==='paused')animation.play();
      }
    }
    slideNavigation(target,direction) {
      const scene=this.navigationTransition;
      const runtimeTarget=this.route.type==='settings';
      if(!scene || (scene.body===target&&!runtimeTarget)){this.finishNavigationTransition();return false;}
      if(runtimeTarget)target=this.runtimeFrame;
      const phone=this.phone.getBoundingClientRect(),rect=scene.rect||target.getBoundingClientRect();
      const outgoing=scene.fromDetail||scene.fromSettings?this.runtimeFrame:scene.body;
      if(runtimeTarget&&outgoing===target){
        this.finishNavigationTransition();
        return true;
      }
      if(['home','explore'].includes(this.route.type)&&outgoing?.classList.contains('layout-page')&&target.classList.contains('layout-page')){
        const rows='.cover-spotlight,.shared-feed-window,.feed-showcase,.dynamic-feed-row';
        scene.pausedFeedAnimations=[];
        for(const surface of [outgoing,target]){
          for(const animation of surface.getAnimations({subtree:true})){
            if(!animation.effect?.target?.closest?.(rows))continue;
            if(!ownedMotions.has(animation)&&animation.playState!=='running')continue;
            animation.pause();
            scene.pausedFeedAnimations.push(animation);
          }
        }
      }
      const remember=node=>({node,style:node.getAttribute('style'),inert:node.inert,aria:node.getAttribute('aria-hidden')});
      scene.records=[remember(target)];if(outgoing&&outgoing!==target)scene.records.push(remember(outgoing));
      if(scene.body)scene.body.hidden=false;
      if(runtimeTarget)Object.assign(target.style,{position:'absolute',left:(rect.left-phone.left)+'px',top:(rect.top-phone.top)+'px',width:rect.width+'px',height:(scene.rect?.height||rect.height)+'px',zIndex:'5'});
      else target.style.zIndex='5';
      if(!runtimeTarget)target.scrollTop=this.route.y||0;
      target.inert=true;
      if(outgoing){outgoing.inert=true;outgoing.setAttribute('aria-hidden','true');}
      scene.clock=primedMotionClock();scene.animations=[];
      const sign=direction==='back'?-1:1;
      const animate=(node,from,to)=>scene.animations.push(animateOwned(node,[{transform:`translate3d(${from}%,0,0)`},{transform:`translate3d(${to}%,0,0)`}],{duration:320,easing:DETAIL_EASING,fill:'both'},scene.clock));
      const oldTabs=outgoing?.querySelector('.activity-section-tabs'),newTabs=target.querySelector?.('.activity-section-tabs');
      const oldContent=outgoing?.querySelector('.activity-content'),newContent=target.querySelector?.('.activity-content');
      const sameActivityScope=oldTabs&&newTabs&&oldContent&&newContent&&outgoing.dataset.activitySection===target.dataset.activitySection&&outgoing.dataset.activityUser===target.dataset.activityUser&&outgoing.dataset.activityTitle===target.dataset.activityTitle;
      const oldView=oldContent?.querySelector('.activity-view-content'),newView=newContent?.querySelector('.activity-view-content');
      if(sameActivityScope&&oldView&&newView){
        // The incoming page owns the stationary controls even when the two
        // result lists have different heights or restored scroll positions.
        // Never fall back to moving profile tabs because their geometry differs.
        for(const node of [oldView,newView,outgoing.querySelector('.panel-head'),oldTabs,...[...oldContent.children].filter(n=>n!==oldView)])if(node)scene.records.push(remember(node));
        for(const node of [outgoing.querySelector('.panel-head'),oldTabs,...[...oldContent.children].filter(n=>n!==oldView)])if(node)node.style.opacity='0';
        for(const [node,from,to,start,end] of [[newView,sign*12,0,0,1],[oldView,0,sign*-12,1,0]])scene.animations.push(animateOwned(node,[{transform:`translateX(${from}%)`,opacity:start},{transform:`translateX(${to}%)`,opacity:end}],{duration:260,easing:DETAIL_EASING,fill:'both'},scene.clock));
        scene.clock.completeAt=260;scene.clock.onComplete=()=>{if(this.navigationTransition===scene)this.finishNavigationTransition();};return true;
      }
      if(oldTabs&&newTabs&&oldContent&&newContent&&Math.abs(oldTabs.getBoundingClientRect().top-newTabs.getBoundingClientRect().top)<1){
        let outgoingPart=oldContent,incomingPart=newContent;
        const oldView=oldContent.querySelector('.activity-view-content'),newView=newContent.querySelector('.activity-view-content');
        if(oldView&&newView&&outgoing.dataset.activitySection===target.dataset.activitySection&&outgoing.dataset.activityUser===target.dataset.activityUser&&outgoing.dataset.activityTitle===target.dataset.activityTitle&&Math.abs(oldView.getBoundingClientRect().top-newView.getBoundingClientRect().top)<1){outgoingPart=oldView;incomingPart=newView;}
        const oldStates=[...oldTabs.children].map(tab=>({tab,className:tab.className,selected:tab.getAttribute('aria-selected')}));
        for(let i=0;i<oldTabs.children.length;i++){oldTabs.children[i].className=newTabs.children[i].className;oldTabs.children[i].setAttribute('aria-selected',newTabs.children[i].getAttribute('aria-selected'));}
        if(outgoingPart!==oldContent){
          const oldGroups=[...oldContent.querySelectorAll('[role=tablist]')],newGroups=[...newContent.querySelectorAll('[role=tablist]')];
          for(let g=0;g<oldGroups.length;g++)if(newGroups[g]&&oldGroups[g].getAttribute('aria-label')===newGroups[g].getAttribute('aria-label'))for(let i=0;i<oldGroups[g].children.length;i++){const tab=oldGroups[g].children[i],fresh=newGroups[g].children[i];if(!fresh)continue;oldStates.push({tab,className:tab.className,selected:tab.getAttribute('aria-selected')});tab.className=fresh.className;tab.setAttribute('aria-selected',fresh.getAttribute('aria-selected'));}
        }
        scene.restoreChrome=()=>{for(const state of oldStates){state.tab.className=state.className;state.tab.setAttribute('aria-selected',state.selected);}};
        for(const node of [incomingPart,outgoingPart,newTabs,target.querySelector('.panel-head'),...(incomingPart!==newContent?[...newContent.children].filter(n=>n!==newView):[])])if(node)scene.records.push(remember(node));
        newTabs.style.opacity='0';target.querySelector('.panel-head').style.opacity='0';if(incomingPart!==newContent)for(const node of newContent.children)if(node!==newView)node.style.opacity='0';
        for(const [node,from,to,start,end] of [[incomingPart,sign*12,0,0,1],[outgoingPart,0,sign*-12,1,0]])scene.animations.push(animateOwned(node,[{transform:`translateX(${from}%)`,opacity:start},{transform:`translateX(${to}%)`,opacity:end}],{duration:260,easing:DETAIL_EASING,fill:'both'},scene.clock));
        scene.clock.completeAt=260;scene.clock.onComplete=()=>{if(this.navigationTransition===scene)this.finishNavigationTransition();};return true;
      }
      // Plain top-level tab slides are compositor-only animations. A
      // manually paused, JS-stepped clock stretches during each slow frame
      // while a feed or cover is rendered. Keep the geometry and easing,
      // but let the browser drive these transform-only transitions.
      if(!scene.fromDetail&&!scene.fromSettings&&!runtimeTarget&&
        ['home','explore','updates','live-zone','library'].includes(this.route.type)){
        const nativeSlide=(node,from,to)=>{
          node.style.willChange='transform';
          return node.animate([{transform:`translate3d(${from}%,0,0)`},{transform:`translate3d(${to}%,0,0)`}],{duration:320,easing:DETAIL_EASING,fill:'both'});
        };
        scene.animations.push(nativeSlide(target,sign*100,0));
        if(outgoing&&outgoing!==target)scene.animations.push(nativeSlide(outgoing,0,sign*-100));
        const finish=()=>{if(this.navigationTransition===scene)this.finishNavigationTransition();};
        Promise.all(scene.animations.map(animation=>animation.finished)).then(finish,()=>{});
        scene.nativeDoneTimer=setTimeout(finish,500);
        return true;
      }
      // Matching full-width movement keeps the two transparent pages adjacent,
      // preserving the app's background light without overlapping their text.
      animate(target,sign*(outgoing===target?15:100),0);if(outgoing&&outgoing!==target)animate(outgoing,0,sign*-100);
      scene.clock.completeAt=320;scene.clock.onComplete=()=>{
        if(this.navigationTransition===scene)this.finishNavigationTransition();
      };
      return true;
    }
    animatePage(target, direction = 'forward') {
      if(target===this.body && this.slideNavigation(target,direction))return;
      this.pageAnimation?.cancel();
      const distance = direction === 'back' ? '-15%' : '15%';
      const animation = this.pageAnimation = animateOwned(target,[
        {opacity:.45,transform:`translateX(${distance})`},
        {opacity:1,transform:'translateX(0)'}
      ], {duration:320,easing:DETAIL_EASING});
      animation.onfinish = () => animation.cancel();
    }
    revealDetail() {
      if (this.route.type !== 'title') return;
      const id=String(this.route.title);
      const doc=this.runtimeFrame.contentDocument;
      const detail=doc?.querySelector('.detail-page');
      if (detail?.dataset.titleId !== id) return;
      if(this.detailScrollEntry!==this.historyKey){
        this.detailScrollEntry=this.historyKey;
        doc.defaultView.scrollTo({top:this.route.runtimeY||0,behavior:'instant'});
      }
      if(this.detailPreparation)return;
      const pending=this.pendingDetailMotion;
      if (!pending || pending.id !== id) {if(!this.waitingForDetailMotion)this.phone.classList.remove('detail-pending');return;}
      this.pendingDetailMotion=null;
      void this.prepareDetailTransition(this.route.sharedOrigin,doc,pending.direction);
    }
    motion() {
      const direction = this.nextMotion || 'forward';
      this.nextMotion = null;
      if (this.route.type === 'title' && !this.route.query) {
        this.waitingForDetailMotion=false;
        this.pendingDetailMotion = {id:String(this.route.title),direction};
        this.revealDetail();
      } else {
        this.pendingDetailMotion = null;
        this.animatePage(this.body, direction);
      }
    }
    updateSearchHeader(animate) {
      const back=this.backButton,search=this.searchField,show=this.stack.length>1;
      if(this.input.value!==(this.route.query||''))this.input.value=this.route.query||'';
      this.input.placeholder='Search Aeon';
      if(this.headerBackVisible===show)return;
      const width=back.hidden?0:back.getBoundingClientRect().width;
      const opacity=back.hidden?0:Number(getComputedStyle(back).opacity);
      for(const motion of this.headerMotions||[])motion.cancel();
      this.headerBackVisible=show;
      back.hidden=!show;
      if(!animate)return;
      // Animate real layout width, so the input text is never scaled or flown.
      back.hidden=false;
      const motion=animateOwned(back,[
        {width:width+'px',minWidth:width+'px',marginRight:(width?0:-6)+'px',opacity},
        {width:(show?40:0)+'px',minWidth:(show?40:0)+'px',marginRight:(show?0:-6)+'px',opacity:show?1:0}
      ],{duration:280,easing:DETAIL_EASING,fill:'both'});
      back.style.overflow='hidden';
      back.style.pointerEvents=show?'':'none';
      this.headerMotions=[motion];
      motion.onfinish=()=>{if(this.headerMotions[0]!==motion)return;back.hidden=!show;back.style.overflow='';back.style.pointerEvents='';motion.cancel();};
      // The field stays mounted and focused while its flex width follows Back.
      search.dataset.backVisible=String(show);
    }
    openCoverViewer(source) {
      if(this.coverViewer||this.sharedFlight||this.selection||!source.currentSrc)return;
      const box=this.sharedBox(source,true),bounds=this.phone.getBoundingClientRect();
      if(!box)return;
      const layer=el('div','cover-viewer');layer.setAttribute('role','dialog');layer.setAttribute('aria-modal','true');layer.setAttribute('aria-label','Full cover. Tap anywhere to close');layer.tabIndex=-1;
      const accent=source.closest('.detail-page')?.style.getPropertyValue('--detail-cover-accent');
      if(accent)layer.style.setProperty('--cover-viewer-accent',accent);
      layer.addEventListener('contextmenu',event=>event.preventDefault());
      const art=el('div','cover-viewer-art'),picture=el('img');
      if(source.crossOrigin!==null)picture.crossOrigin=source.crossOrigin;
      picture.src=source.currentSrc;picture.alt='';picture.draggable=false;art.append(picture);
      const edge=el('span','cover-viewer-edge');edge.setAttribute('aria-hidden','true');art.append(edge);
      const save=button('Save',event=>{
        event.stopPropagation();
        void this.saveViewerCover(viewer);
      },'cover-viewer-save');
      save.hidden=true;layer.append(art);this.phone.append(layer);
      const id=this.route.title;
      const title=titles[id]?.name||'';
      const caption=el('div','cover-viewer-caption');
      const captionShade=el('span','cover-viewer-caption-shade');
      captionShade.hidden=true;
      art.insertBefore(captionShade,edge);
      const setCaptionArtwork=src=>captionShade.style.setProperty('--caption-artwork','url('+JSON.stringify(src)+')');
      setCaptionArtwork(source.currentSrc);
      const titlePreference='aeon-cover-viewer-include-title';
      const includeTitleByDefault=Boolean(title)&&localStorage.getItem(titlePreference)==='true';
      caption.hidden=true;
      const includeTitle=button('Include title',()=>{
        if(viewer.closing)return;
        viewer.includeTitle=!viewer.includeTitle;
        localStorage.setItem(titlePreference,String(viewer.includeTitle));
        includeTitle.setAttribute('aria-checked',String(viewer.includeTitle));
        viewer.animations[0]?.cancel();
        const {cover,caption:label}=viewer.includeTitle?viewer.titledFrame:viewer.exportFrame;
        Object.assign(art.style,geometry({...cover,top:cover.top+frameTop}));
        caption.hidden=!label;
        captionShade.hidden=!label?.overCover;
      },'cover-viewer-title-toggle');
      includeTitle.setAttribute('role','switch');
      includeTitle.setAttribute('aria-checked',String(includeTitleByDefault));
      const switchTrack=el('span','cover-viewer-switch-track');
      switchTrack.setAttribute('aria-hidden','true');
      includeTitle.prepend(switchTrack);
      includeTitle.hidden=!title;
      const status=el('span','cover-viewer-status');
      status.setAttribute('role','status');
      status.hidden=true;
      const actions=el('div','cover-viewer-actions',[includeTitle,save]);
      const controls=el('div','cover-viewer-controls',[actions,status]);
      layer.append(caption,controls);
      const preferred=window.AEON_ENGLISH_COVERS?.get(id);
      const verified=window.AEON_VERIFIED_COVERS?.[id];
      const displayedSource=window.AeonCoverStore.source?.(source.currentSrc)||source.currentSrc;
      const sameArtwork=Boolean(preferred&&(()=>{
        try{
          const displayed=new URL(displayedSource,location.href),selected=new URL(preferred.url,location.href);
          return displayed.origin===selected.origin&&displayed.pathname===selected.pathname;
        }catch{return false;}
      })());
      const originalCandidates=(sameArtwork?[preferred.full,preferred.raw]
        :[originalCoverUrl(displayedSource),verified?.full,originalCoverUrl(titles[id]?.cover)])
        .filter(Boolean).map(value=>new URL(value,location.href).href).filter((value,index,all)=>all.indexOf(value)===index);
      const ratio=box.width/box.height;
      const frameHeight=bounds.width*4/3;
      const maxWidth=bounds.width*.932;
      const height=Math.min(bounds.height-64,frameHeight-bounds.width*.032,maxWidth/ratio),width=height*ratio;
      const radius=parseFloat(box.borderRadius)||0;
      const end={left:(bounds.width-width)/2,top:(bounds.height-height)/2,width,height,borderRadius:radius*width/box.width};
      const frameTop=(bounds.height-frameHeight)/2;
      const exportFrame={width:bounds.width,height:frameHeight,cover:{...end,top:end.top-frameTop}};
      const measure=el('canvas').getContext('2d');
      const family=getComputedStyle(layer).fontFamily;
      const baseFontSize=Math.min(12,bounds.width*.0275);
      let fontSize=baseFontSize, lines=[], font='', overCover=false;
      if(title&&measure){
        const captionTitle=title.trim().replace(/\s+/g,' ');
        const wrap=labelWidth=>{
          font='650 '+fontSize+'px '+family;
          measure.font=font;
          lines=[];
          for(const word of captionTitle.split(' ')){
            const last=lines.at(-1);
            if(last&&measure.measureText(last+' '+word).width<=labelWidth)lines[lines.length-1]+=' '+word;
            else lines.push(word);
          }
          return lines.length<=3&&lines.every(line=>measure.measureText(line).width<=labelWidth);
        };
        const fitSingleLine=labelWidth=>{
          measure.font='650 '+baseFontSize+'px '+family;
          const required=measure.measureText(captionTitle).width;
          fontSize=required>labelWidth?Math.max(baseFontSize*.75,baseFontSize*(labelWidth-1)/required):baseFontSize;
        };
        const overlayWidth=width*.86;
        fitSingleLine(overlayWidth);
        overCover=wrap(overlayWidth);
        if(!overCover){
          const belowWidth=bounds.width*.88;
          fitSingleLine(belowWidth);
          while(!wrap(belowWidth)&&fontSize>1)fontSize*=.9;
        }
      }
      const lineHeight=fontSize*1.2,gap=10,labelHeight=lines.length*lineHeight;
      const titledHeight=Math.min(height*.96,frameHeight-labelHeight-gap-bounds.width*.045,bounds.height-64-labelHeight-gap);
      const titledWidth=titledHeight*ratio;
      const titledTop=(frameHeight-titledHeight-labelHeight-gap)/2;
      const labelTop=overCover?exportFrame.cover.top+height-labelHeight-Math.max(14,width*.055):titledTop+titledHeight+gap;
      const shadeBounds=overCover?{
        width:Math.min(width-12,Math.max(...lines.map(line=>measure.measureText(line).width))+28),
        height:labelHeight+16,
        top:labelTop-8,
      }:null;
      const titledFrame={...exportFrame,
        cover:overCover?exportFrame.cover:{left:(bounds.width-titledWidth)/2,top:titledTop,width:titledWidth,height:titledHeight,borderRadius:end.borderRadius*titledWidth/width},
        caption:{lines,font,lineHeight,top:labelTop,overCover,shadeBounds}
      };
      if(shadeBounds){
        Object.assign(captionShade.style,{
          width:shadeBounds.width+'px',
          height:shadeBounds.height+'px',
          top:shadeBounds.top-exportFrame.cover.top+'px',
        });
        captionShade.style.setProperty('--caption-art-width',width+'px');
        captionShade.style.setProperty('--caption-art-height',height+'px');
        captionShade.style.setProperty('--caption-art-left',(shadeBounds.width-width)/2+'px');
        captionShade.style.setProperty('--caption-art-top',exportFrame.cover.top-shadeBounds.top+'px');
      }
      caption.textContent=lines.join('\n');
      Object.assign(caption.style,{top:frameTop+labelTop+'px',font,lineHeight:lineHeight+'px'});
      const geometry=rect=>({left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px',borderRadius:typeof rect.borderRadius==='string'?rect.borderRadius:rect.borderRadius+'px'});
      const openingBox=includeTitleByDefault?{...titledFrame.cover,top:frameTop+titledFrame.cover.top}:end;
      Object.assign(art.style,geometry(openingBox));
      const viewer=this.coverViewer={source,layer,art,edge,save,caption,captionShade,hidden:[],geometry,animations:[],exportFrame,titledFrame,includeTitle:includeTitleByDefault};
      hideMotionElement(viewer,source.closest('.detail-cover-shell')||source);
      save.hidden=false;
      const allowPreviewSave=()=>{
        save.textContent='Save';
        save.disabled=false;
        status.textContent='High-resolution cover unavailable';
        status.hidden=false;
      };
      save.disabled=Boolean(originalCandidates.length);
      if(!originalCandidates.length)allowPreviewSave();
      else {
        status.textContent='Loading high-resolution cover…';
        status.hidden=false;
      }
      if(originalCandidates.length){
        viewer.abort=new AbortController();
        viewer.originalTimer=setTimeout(()=>{
          viewer.abort.abort();
          if(this.coverViewer===viewer&&!viewer.closing)allowPreviewSave();
        },10000);
        void (async()=>{
          let displayFallback=null;
          const retryDelays=[0,500,1200,2500,4000];
          for(const original of originalCandidates){
            if(viewer.abort.signal.aborted)return;
            const originalURL=new URL(original);
            const proxy=originalURL.href;
            const requests=originalURL.origin===location.origin?[originalURL.href]
              :window.AEON_CDN_COVERS_MODE?[originalURL.href,proxy]
              :window.AEON_COVER_PROXY||!window.AEON_STATIC_HOSTING?[proxy,originalURL.href]
              :[originalURL.href];
            for(const url of [...new Set(requests)]){
              for(let attempt=0;attempt<retryDelays.length;attempt++){
                if(attempt)await new Promise(resolve=>setTimeout(resolve,retryDelays[attempt]));
                if(viewer.abort.signal.aborted)return;
                let objectURL;
                try{
                  const response=await fetch(url,{signal:AbortSignal.any([viewer.abort.signal,AbortSignal.timeout(5000)])});
                  if(!response.ok)continue;
                  const file=await response.blob();
                  if(!/^image\/(jpeg|png|webp|avif|gif)$/.test(file.type))continue;
                  objectURL=URL.createObjectURL(file);
                  const high=new Image();high.src=objectURL;await high.decode();
                  if(high.naturalWidth<650||high.naturalHeight<900)break;
                  if(viewer.abort.signal.aborted||this.coverViewer!==viewer||viewer.closing)return;
                  viewer.originalURL=objectURL;objectURL=null;
                  high.alt='';high.draggable=false;picture.replaceWith(high);setCaptionArtwork(high.src);
                  status.hidden=true;save.disabled=false;
                  return;
                }catch{
                  if(viewer.abort.signal.aborted)return;
                }finally{
                  if(objectURL)URL.revokeObjectURL(objectURL);
                }
              }
            }
            if(viewer.abort.signal.aborted)return;
            const high=new Image();
            const stopDecode=()=>high.removeAttribute('src');
            viewer.abort.signal.addEventListener('abort',stopDecode,{once:true});
            try{
              high.crossOrigin='anonymous';high.decoding='async';high.src=originalURL.href;await high.decode();
              if(high.naturalWidth>=650&&high.naturalHeight>=900&&!displayFallback)displayFallback=high;
            }catch{}
            finally{viewer.abort.signal.removeEventListener('abort',stopDecode);}
          }
          if(viewer.abort.signal.aborted||this.coverViewer!==viewer||viewer.closing)return;
          if(displayFallback){
            displayFallback.alt='';displayFallback.draggable=false;picture.replaceWith(displayFallback);setCaptionArtwork(displayFallback.src);
            status.hidden=true;save.disabled=false;
          }else allowPreviewSave();
        })().finally(()=>clearTimeout(viewer.originalTimer));
      }
      this.runtimeFrame.inert=true;this.header.inert=true;this.nav.inert=true;
      const motion=animateOwned(art,[geometry(box),geometry(openingBox)],{duration:720,easing:DETAIL_EASING,fill:'both'});
      const shade=animateOwned(layer,[{backgroundColor:'#05070c00'},{backgroundColor:'#05070ce0'}],{duration:480,easing:DETAIL_EASING,fill:'both'});
      viewer.animations=[motion,shade];
      motion.onfinish=()=>{
        if(this.coverViewer!==viewer||viewer.closing||!viewer.includeTitle)return;
        caption.hidden=false;
        captionShade.hidden=!overCover;
        animateOwned(caption,[{opacity:0},{opacity:1}],{duration:180,easing:DETAIL_EASING});
        if(overCover)animateOwned(captionShade,[{opacity:0},{opacity:1}],{duration:180,easing:DETAIL_EASING});
      };
      layer.onclick=event=>{if(!controls.contains(event.target)&&this.coverViewer===viewer&&!viewer.closing)history.back();};
      layer.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();history.back();}};
      layer.focus({preventScroll:true});
      history.pushState({...history.state,aeonCoverViewer:true},'',location.href);
    }
    async saveViewerCover(viewer) {
      if(viewer.closing||viewer.save.disabled)return;
      const {width,height,cover,caption}=viewer.includeTitle?viewer.titledFrame:viewer.exportFrame;
      const image=viewer.art.querySelector('img');
      const name=(titles[this.route.title]?.name||'Aeon').replace(/[<>:"/\\|?*]/g,'-');
      const canvas=el('canvas');
      canvas.width=Math.round(width*devicePixelRatio/3)*3;
      canvas.height=canvas.width/3*4;
      const context=canvas.getContext('2d');
      if(!context)return;
      const scale=canvas.width/width;
      const {left,top,width:coverWidth,height:coverHeight,borderRadius}=cover;
      const border=getComputedStyle(viewer.edge);
      const stroke=parseFloat(border.borderTopWidth);
      const paint=coverImage=>{
        context.setTransform(scale,0,0,scale,0,0);
        context.fillStyle='#0a0c11';
        context.fillRect(0,0,width,height);
        const zoom=Math.max(coverWidth/coverImage.naturalWidth,coverHeight/coverImage.naturalHeight);
        const imageWidth=coverImage.naturalWidth*zoom,imageHeight=coverImage.naturalHeight*zoom;
        context.beginPath();
        context.roundRect(left,top,coverWidth,coverHeight,borderRadius);
        context.save();
        context.clip();
        context.drawImage(coverImage,left+(coverWidth-imageWidth)/2,top+(coverHeight-imageHeight)/2,imageWidth,imageHeight);
        if(caption?.shadeBounds){
          const {width:shadeWidth,height:shadeHeight,top:shadeTop}=caption.shadeBounds;
          const shadeLeft=(width-shadeWidth)/2;
          const glass=getComputedStyle(viewer.captionShade);
          const tint=getComputedStyle(viewer.captionShade,'::after').backgroundColor;
          context.save();
          context.beginPath();
          context.roundRect(shadeLeft,shadeTop,shadeWidth,shadeHeight,12);
          context.clip();
          context.filter=`blur(${24*scale}px) saturate(.92)`;
          const backdropScale=1.12;
          context.drawImage(coverImage,left+(coverWidth-imageWidth*backdropScale)/2,top+(coverHeight-imageHeight*backdropScale)/2,imageWidth*backdropScale,imageHeight*backdropScale);
          context.filter='none';
          context.fillStyle=tint;
          context.fillRect(shadeLeft,shadeTop,shadeWidth,shadeHeight);
          context.strokeStyle=glass.borderTopColor;
          context.lineWidth=parseFloat(glass.borderTopWidth)*2;
          context.stroke();
          context.restore();
        }
        context.restore();
        context.beginPath();
        context.roundRect(left+stroke/2,top+stroke/2,coverWidth-stroke,coverHeight-stroke,Math.max(0,borderRadius-stroke/2));
        context.strokeStyle=border.borderTopColor;
        context.lineWidth=stroke;
        context.stroke();
        if(caption){
          context.font=caption.font;
          context.textAlign='center';
          context.textBaseline='middle';
          context.fillStyle=getComputedStyle(viewer.caption).color;
          if(caption.overCover){
            context.shadowColor='#03050bf5';
            context.shadowBlur=4*scale;
          }
          caption.lines.forEach((line,index)=>context.fillText(line,width/2,caption.top+(index+.5)*caption.lineHeight));
        }
      };
      viewer.save.disabled=true;
      const encode=()=>new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      try{
        await image.decode();
        if(viewer.closing)return;
        paint(image);
        let file;
        try{
          file=await encode();
        }catch(error){
          if(error.name!=='SecurityError')throw error;
          const src=window.AeonCoverStore.source?.(image.currentSrc)||image.currentSrc;
          let response=null;
          if(window.AEON_COVER_PROXY||window.AeonAndroid){
            try{
              const proxied=await fetch('/aeon-cover-image?src='+encodeURIComponent(src),{signal:AbortSignal.timeout(9000)});
              if(proxied.ok)response=proxied;
            }catch{}
          }
          if(!response){
            for(const cacheMode of [undefined,'reload']){
              try{
                const fetched=await fetch(src,{mode:'cors',credentials:'omit',...(cacheMode?{cache:cacheMode}:{}),signal:AbortSignal.timeout(9000)});
                if(fetched.ok){response=fetched;break;}
              }catch{}
            }
          }
          if(!response?.ok)throw error;
          const blob=await response.blob();
          if(!blob.size)throw error;
          const url=URL.createObjectURL(blob);
          try{
            const exportImage=new Image();
            exportImage.src=url;
            await exportImage.decode();
            if(viewer.closing)return;
            canvas.width=canvas.width;
            paint(exportImage);
            file=await encode();
          }finally{URL.revokeObjectURL(url);}
        }
        if(!file)throw Error('Cover encoding failed');
        if(viewer.closing)return;
        const link=el('a');
        link.href=URL.createObjectURL(file);
        link.download=name+(caption?' - cover with title.png':' - cover.png');
        document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      }catch{
        const status=viewer.layer.querySelector('.cover-viewer-status');
        status.textContent='Couldn’t save cover. Try again.';
        status.hidden=false;
      }finally{viewer.save.disabled=false;}
    }
    checkCoverReturnPosition() {
      const flight=this.sharedFlight;
      if(!flight?.returning||!flight.destination)return;
      const current=this.sharedBox(flight.poster);
      if(!current||Math.abs(current.top-flight.destination.top)>2||Math.abs(current.left-flight.destination.left)>2)this.interruptCoverReturn();
    }
    interruptCoverReturn() {
      if(this.sharedFlight?.returning)this.cancelSharedTransition();
      if(this.coverViewer?.closing)this.coverViewer.finish?.();
    }
    closeCoverViewer() {
      const viewer=this.coverViewer;if(!viewer||viewer.closing)return;viewer.closing=true;
      clearTimeout(viewer.originalTimer);
      viewer.caption.hidden=true;
      viewer.abort?.abort();
      const {source,layer,art,geometry}=viewer;
      const current=art.getBoundingClientRect(),phone=this.phone.getBoundingClientRect();
      const from=geometry({left:current.left-phone.left,top:current.top-phone.top,width:current.width,height:current.height,borderRadius:getComputedStyle(art).borderRadius});
      const background=getComputedStyle(layer).backgroundColor;
      for(const animation of viewer.animations)animation.cancel();
      const target=this.sharedBox(source,true);
      const finish=viewer.finish=()=>{
        if(this.coverViewer!==viewer)return;
        this.coverViewer=null;
        for(const animation of viewer.animations)animation.cancel();
        restoreMotionElements(viewer);layer.remove();
        if(viewer.originalURL)URL.revokeObjectURL(viewer.originalURL);
        this.runtimeFrame.inert=false;this.header.inert=false;this.nav.inert=false;
        source.focus?.({preventScroll:true});
      };
      if(!target){finish();return;}
      const motion=animateOwned(art,[from,geometry(target)],{duration:620,easing:DETAIL_EASING,fill:'both'});
      const shade=animateOwned(layer,[{backgroundColor:background},{backgroundColor:'#05070c00'}],{duration:620,easing:DETAIL_EASING,fill:'both'});
      viewer.animations=[motion,shade];motion.onfinish=finish;
    }
    renderBottomNav() {
      this.nav.replaceChildren();
      [['home', 'Home', 'House'], ['explore', 'Explore', 'Compass'], ['updates', 'Updates', 'Bell'], ['live-zone', 'Live Zone', 'Activity'], ['library', 'Library', 'Library']].forEach(([route, label, symbol]) => {
        if (route==='live-zone' && !this.liveZoneState().enabled) return;
        const active = (['customize','layout-add','layout-edit'].includes(this.route.type)&&route===(this.route.customPage||'home')) || route === this.route.type || (route === 'home' && this.route.type==='reading') || (route === 'explore' && ['hub', 'family', 'feed', 'directory'].includes(this.route.type));
        this.nav.append(button(label, () => { if (this.route.type !== route) this.go({ type: route }); }, active ? 'on' : '', symbol));
      });
    }
    render(animate = true) {
      if (this.route.type==='live-zone' && !this.liveZoneState().enabled) {
        this.stack[this.stack.length-1]={type:'home',query:'',y:0,rails:{},limit:60};
        this.historyKey=navigationKey();
      }
      if(this.route.type==='live-zone')this.liveZoneState().view=this.route.liveView||'history';
      this.scrollMotion?.cancel();
      this.finishNavigationTransition();
      this.pageAnimation?.cancel();
      if(animate && !(this.route.type==='title' && !this.route.query)){
        const fromDetail=this.phone.classList.contains('show-detail');
        const fromSettings=this.phone.classList.contains('show-runtime-page');
        const body=this.body?.hidden?null:this.body;
        this.navigationTransition={body,fromDetail,fromSettings,rect:body?.getBoundingClientRect()};
        if(fromDetail)this.phone.classList.add('navigation-from-detail');
        if(fromSettings)this.phone.classList.add('navigation-from-settings');
      }
      this.englishToggle.setAttribute('aria-checked', String(this.englishOnly));
      this.englishToggle.classList.toggle('active', this.englishOnly);
      this.updateSearchHeader(animate);
      this.phone.style.setProperty('--runtime-top',this.header.offsetHeight+'px');
      this.appSettingsButton.classList.toggle('is-active',['settings','learn'].includes(this.route.type));
      this.appSettingsButton.setAttribute('aria-pressed',String(['settings','learn'].includes(this.route.type)));
      this.renderBottomNav();
      this.renderBody(false);
      if(animate&&this.body.classList.contains('layout-page'))this.syncIncomingLayoutRotations?.();
      if(this.readingNowNeedsSync || this.catchupNeedsSync || this.readingNowOrder) this.resumeLiveZoneCommunityDisplay();
      this.writeHistory();
      if (animate) this.motion();
      const doc=this.runtimeFrame.contentDocument;
      if(doc&&this.route.type!=='title')this.syncAppAccent(doc);
    }
  }
  window.AeonInstallLiveZone(Preview,{el,button,icon,image,titles,updateDateLabel,animateOwned,DETAIL_EASING});
  window.AeonInstallLayouts(Preview,{el,button,icon,image,observeCover,pruneCoverLoads,prepareCoverAccent,warmCover,animateOwned,DETAIL_EASING,feeds,titles,data,groups,pretty,navigationKey});
  const visibleViewport=window.visualViewport;
  if(visibleViewport){
    const root=document.documentElement;
    const alignViewport=()=>{
      root.style.setProperty('--aeon-visible-width',visibleViewport.width+'px');
      root.style.setProperty('--aeon-visible-offset',(visibleViewport.offsetLeft+(visibleViewport.width-root.clientWidth)/2)+'px');
      root.style.setProperty('--aeon-visible-height',visibleViewport.height+'px');
      root.style.setProperty('--aeon-visible-top',visibleViewport.offsetTop+'px');
    };
    visibleViewport.addEventListener('resize',alignViewport,{passive:true});
    visibleViewport.addEventListener('scroll',alignViewport,{passive:true});
    alignViewport();
  }
  new Preview(0, 'Aeon', '', { type: 'home' });
})();
