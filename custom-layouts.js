/* Shared, local page arrangements. Feed definitions remain independent of placement. */
window.AeonInstallLayouts = function(Preview, helpers) {
  const {el,button,icon,image,observeCover,pruneCoverLoads,prepareCoverAccent,warmCover,animateOwned,DETAIL_EASING,feeds,titles,data,groups,pretty,navigationKey}=helpers;
  const PAGES=['home','explore','library'];
  const STORE='aeon-page-layouts-v1';
  const ROW_DESIGNS=[
    ['static','Cover row'],
    ['showcase','Detail View'],
    ['cover-window','Feed View'],
    ['cover-fan','Showcase'],
    ['window','Rotating window'],
    ['rolling','Rolling row'],
    ['spotlight','Pinned spotlight'],
    ['feature','Featured cover']
  ];
  const isCoverPreviewDesign=design=>['showcase','cover-window','cover-fan'].includes(design);
  const supportsAllResults=isCoverPreviewDesign;
  const usesAllResults=section=>supportsAllResults(section.rowDesign)&&(section.showAllResults??false);
  const feedLimit=(design,auto=false)=>design==='feed-pair'?2:design==='shared-window'&&!auto?5:Infinity;
  const migrateDesign=section=>{
    if(section.rowDesign==='double')section.rowDesign='showcase';
    if(section.rowDesign==='feed-window')section.rowDesign='cover-window';
  };
  const defaultFeedWindowDepth=20;
  const resultCount=(value,fallback=20)=>Math.max(1,Math.min(50,Math.round(Number(value)||fallback)));
  const rotationInterval=5000;
  const rotationStorage='aeon-layout-clocks-v1';
  const layoutClocks=new Map();
  const layoutPreparations=new Map();
  const visibleLayoutFrames=new WeakMap();
  const backgroundLayoutFrames=new Map();
  const rotationLookAhead=5;
  let backgroundCursor=0;
  const loadedAt=Date.now();
  let elapsedBeforeLoad=0,saveQueued=false;
  try{
    const saved=JSON.parse(sessionStorage.getItem(rotationStorage));
    if(Number.isFinite(saved?.activeTime)&&Number.isFinite(saved.savedAt)){
      elapsedBeforeLoad=saved.activeTime+Math.max(0,loadedAt-saved.savedAt);
      for(const [key,clock] of saved.clocks||[]){
        if(Number.isFinite(clock?.position)&&Number.isFinite(clock.nextAt)){clock.key=key;layoutClocks.set(key,clock);}
      }
    }
  }catch{}
  const rotationTime=()=>elapsedBeforeLoad+Math.max(0,Date.now()-loadedAt);
  function saveLayoutClocks() {
    saveQueued=false;
    try{
      sessionStorage.setItem(rotationStorage,JSON.stringify({
        activeTime:rotationTime(),savedAt:Date.now(),clocks:[...layoutClocks]
      }));
    }catch{}
  }
  window.addEventListener('pagehide',saveLayoutClocks);
  function queueClockSave() {
    if(saveQueued)return;
    saveQueued=true;
    queueMicrotask(saveLayoutClocks);
  }
  function layoutClock(key,interval=rotationInterval,step=1) {
    let hash=0;
    for(const character of key)hash=(Math.imul(hash,31)+character.charCodeAt(0))>>>0;
    const staggeredInterval=interval+((hash%9)-4)*140;
    const phase=Math.floor(hash/9)%1200;
    if(!layoutClocks.has(key)){
      layoutClocks.set(key,{key,position:0,initialPositionFraction:Math.random(),nextAt:Math.max(1,Math.floor(Math.random()*staggeredInterval)),interval:staggeredInterval,step,staggered:true});
      queueClockSave();
    }
    const clock=layoutClocks.get(key);
    clock.key=key;
    if(!clock.staggered){
      clock.interval=staggeredInterval;
      clock.nextAt+=phase;
      clock.staggered=true;
      queueClockSave();
    }
    if(!Number.isFinite(clock.step))clock.step=step;
    return clock;
  }
  function initializeRotation(clock,count){
    if(!Number.isFinite(clock.initialPositionFraction))return;
    clock.position=Math.floor(clock.initialPositionFraction*Math.max(1,count));
    delete clock.initialPositionFraction;queueClockSave();
  }
  function rotationSnapshot(clock,count,now=rotationTime()) {
    initializeRotation(clock,count);
    const interval=clock.interval||rotationInterval,step=clock.step||1;
    if(clock.detailPause)return {position:clock.detailPause.position%Math.max(1,count),remaining:clock.detailPause.remaining};
    const steps=Math.max(0,1+Math.floor((now-clock.nextAt)/interval));
    return {position:(clock.position+steps*step)%Math.max(1,count),remaining:Math.max(0,clock.nextAt+steps*interval-now)};
  }
  function advanceRotationClock(clock,count,now=rotationTime()) {
    initializeRotation(clock,count);
    const interval=clock.interval||rotationInterval,step=clock.step||1,limit=Math.max(1,count);
    if(clock.detailPause)return {position:clock.detailPause.position%limit,remaining:clock.detailPause.remaining};
    const steps=Math.max(0,1+Math.floor((now-clock.nextAt)/interval));
    if(steps){
      clock.position=(clock.position+steps*step)%limit;
      clock.nextAt+=steps*interval;
      queueClockSave();
    }
    return {position:clock.position%limit,remaining:Math.max(0,clock.nextAt-now)};
  }
  function resetRotation(clock,position) {
    if(clock.detailPause){clock.detailPause.position=position;clock.position=position;queueClockSave();return;}
    clock.position=position;
    clock.nextAt=rotationTime()+(clock.interval||rotationInterval);
    queueClockSave();
  }
  function bindLayoutClock(surface,clock,{pause,resume,capture}={}) {
    if(surface)surface.__aeonLayoutClock=clock;
    clock.onPause=pause||null;
    clock.onResume=resume||null;
    clock.capturePosition=capture||null;
  }
  function visibleMountPosition(clock,count,surface) {
    return advanceRotationClock(clock,count).position;
  }
  function rememberVisibleFrame(surface,frame,sync,warm) {
    if(!visibleLayoutFrames.has(surface))visibleLayoutFrames.set(surface,new Map());
    visibleLayoutFrames.get(surface).set(frame,sync);
    if(warm)backgroundLayoutFrames.set(frame,{surface,sync,warm});
  }
  function warmRotation(pool,position,step=1,background=false,includeCurrent=false){
    if(!pool.length)return;
    const ids=new Set();
    if(includeCurrent)ids.add(pool[position%pool.length]);
    for(let n=1;n<=rotationLookAhead;n++)ids.add(pool[(position+n*step)%pool.length]);
    ids.add(pool[(position+pool.length-1)%pool.length]);
    for(const id of ids)if(id)warmCover?.(id,2,background?'background':'low');
  }
  // Timers are virtual while the page is hidden: no per-frame motion or
  // offscreen animation loops. Idle slices update a few hidden layout DOMs
  // and warm the exact future positions. Final sync runs before tab paint.
  function prepareHiddenLayouts(deadline){
    if(document.hidden)return;
    for(const [frame] of backgroundLayoutFrames)if(!frame.isConnected)backgroundLayoutFrames.delete(frame);
    const frames=[...backgroundLayoutFrames.entries()].filter(([frame,entry])=>entry.surface.hidden&&frame.isConnected);
    if(!frames.length)return;
    for(let i=0;i<Math.min(2,frames.length);i++){
      if(i&&deadline?.timeRemaining&&deadline.timeRemaining()<3)break;
      const [,entry]=frames[backgroundCursor++%frames.length];
      entry.sync();entry.warm(true);
    }
  }
  setInterval(()=>{
    if(document.hidden)return;
    if(typeof requestIdleCallback==='function')requestIdleCallback(prepareHiddenLayouts,{timeout:1200});
    else setTimeout(prepareHiddenLayouts,0);
  },1600);
  function markRotationVisible(clock,position,count,force=false,title=position) {
    clock.visiblePosition=position;
    clock.visibleTitle=title;
    if(force)resetRotation(clock,position);
  }
  function fitWindowLabel(label) {
    const width=label?.clientWidth;
    if(!width)return;
    label.classList.remove('window-label-wrap');
    label.style.removeProperty('font-size');
    label.style.whiteSpace='nowrap';
    const range=document.createRange();
    range.selectNodeContents(label);
    const required=range.getBoundingClientRect().width;
    label.style.removeProperty('white-space');
    if(required<=width&&label.scrollWidth<=width)return;
    const base=parseFloat(getComputedStyle(label).fontSize);
    const minimum=base*.75;
    const usableWidth=Math.max(1,width-2);
    label.style.fontSize=Math.max(minimum,base*usableWidth/Math.max(required,label.scrollWidth))+'px';
    if(required*parseFloat(label.style.fontSize)/base>usableWidth){
      label.classList.add('window-label-wrap');
    }
  }
  const windowLabelWidths=new WeakMap();
  const windowLabelObserver=new ResizeObserver(entries=>{
    for(const {target} of entries){
      if(!target.isConnected){windowLabelObserver.unobserve(target);continue;}
      const width=target.clientWidth;
      if(windowLabelWidths.get(target)===width)continue;
      windowLabelWidths.set(target,width);
      fitWindowLabel(target);
    }
  });
  function transitionWindowRows(outgoing,incoming,finish) {
    outgoing.inert=true;
    outgoing.classList.add('is-leaving');
    const exits=[...outgoing.children].map((row,offset)=>animateOwned(row,[
      {opacity:1,transform:'translateX(0)'},{opacity:0,transform:'translateX(-5px)'}
    ],{duration:105,delay:offset*28,easing:'ease-in',fill:'both'}));
    const enters=[...incoming.children].map((row,offset)=>animateOwned(row,[
      {opacity:0,transform:'translateX(6px)'},{opacity:1,transform:'translateX(0)'}
    ],{duration:200,delay:105+offset*28,easing:DETAIL_EASING,fill:'both'}));
    const last=enters.at(-1);
    last.onfinish=()=>{
      outgoing.remove();
      for(const animation of [...exits,...enters])animation.cancel();
      finish();
    };
    return last;
  }
  function swapFeedArtwork(backdrop,src,{className='',animate=true,delay=0}={}) {
    if(!backdrop||!src||backdrop.lastElementChild?.dataset.src===src)return null;
    const previous=backdrop.lastElementChild,art=el('div',('feed-showcase-art '+className).trim());
    art.dataset.src=src;
    art.style.setProperty('--showcase-artwork','url('+JSON.stringify(src)+')');
    backdrop.append(art);
    if(!animate){previous?.remove();return art;}
    const fade=animateOwned(art,[{opacity:0},{opacity:1}],{duration:340,delay,easing:DETAIL_EASING,fill:'both'});
    fade.onfinish=()=>{previous?.remove();fade.cancel();};
    return art;
  }
  function outsideSurface(node,surface) {
    const bounds=node.getBoundingClientRect(),view=surface.getBoundingClientRect();
    return bounds.bottom<=Math.max(0,view.top)-240||bounds.top>=Math.min(window.innerHeight,view.bottom)+240;
  }
  function addWindowArrows(viewport, positionCount, move) {
    if(positionCount<2)return;
    const controls=el('div','window-page-controls');
    for(const [direction,label] of [[-1,'Previous option'],[1,'Next option']]){
      const control=button('',()=>move(direction),direction<0?'window-page-previous':'','ChevronDown');
      control.setAttribute('aria-label',label);
      controls.append(control);
    }
    viewport.after(controls);
  }
  function watchLayoutApproach(node,surface,prepare,{clock=null,enabled=()=>true}={}) {
    let watching=false,frame=0,timer=null;
    const scheduleAhead=()=>{
      clearTimeout(timer);timer=null;
      if(!watching||!clock||clock.detailPause||!enabled()||!node.isConnected||node.closest('[hidden]')||!outsideSurface(node,surface))return;
      const delay=Math.max(250,clock.nextAt-rotationTime()+12);
      timer=setTimeout(()=>{
        timer=null;
        if(!node.isConnected||node.closest('[hidden]'))return;
        if(outsideSurface(node,surface))prepare();
        scheduleAhead();
      },delay);
    };
    const update=()=>{
      frame=0;
      if(node.isConnected&&!node.closest('[hidden]')&&outsideSurface(node,surface))prepare();
      scheduleAhead();
    };
    const onScroll=()=>{if(!frame)frame=requestAnimationFrame(update);};
    const observer=new IntersectionObserver(([entry])=>{
      if(!node.isConnected){stop();return;}
      if(entry.isIntersecting===watching)return;
      watching=entry.isIntersecting;
      if(watching){surface.addEventListener('scroll',onScroll,{passive:true});update();}
      else {surface.removeEventListener('scroll',onScroll);clearTimeout(timer);timer=null;}
    },{root:surface,rootMargin:Math.max(2400,Math.round(window.innerHeight*3))+'px 0px'});
    const stop=()=>{
      observer.disconnect();
      surface.removeEventListener('scroll',onScroll);
      cancelAnimationFrame(frame);
      clearTimeout(timer);timer=null;
    };
    observer.observe(node);
    return stop;
  }
  function adjacentCovers(container,length,create) {
    const staged=new Map();
    const prepare=position=>{
      if(!staged.has(position)){
        const node=create(position);
        node.classList.add('is-cover-ahead');node.inert=true;
        staged.set(position,node);container.append(node);
      }
      return staged.get(position);
    };
    return {
      prepare,
      warm(index) {
        const wanted=new Set([(index+1)%length,(index+length-1)%length]);
        wanted.delete(index);
        let removed=false;
        for(const [position,node] of staged){
          if(wanted.has(position))continue;
          node.remove();staged.delete(position);removed=true;
        }
        if(removed)pruneCoverLoads();
        for(const position of wanted)prepare(position);
      },
      take(index) {
        const node=staged.get(index);
        if(!node)return create(index);
        staged.delete(index);
        node.classList.remove('is-cover-ahead');node.inert=false;
        return node;
      }
    };
  }
  const catchUpPlans=new WeakMap();
  function prepareCatchUp(covers,index,commit) {
    const artwork=covers.prepare(index).querySelector('img');
    if(!artwork)return;
    if(artwork.complete&&artwork.naturalWidth){commit();return;}
    if(!catchUpPlans.has(artwork)){
      artwork.addEventListener('load',()=>{
        const ready=catchUpPlans.get(artwork);
        catchUpPlans.delete(artwork);
        if(artwork.naturalWidth)ready?.();
      },{once:true});
    }
    catchUpPlans.set(artwork,commit);
  }
  const proto=Preview.prototype;
  Object.assign(proto,{
    syncIncomingLayoutRotations() {
      const frames=visibleLayoutFrames.get(this.body);
      if(!frames)return;
      for(const [frame,sync] of frames){
        if(!this.body.contains(frame)){frames.delete(frame);continue;}
        if(!outsideSurface(frame,this.body)){sync();backgroundLayoutFrames.get(frame)?.warm(false);}
      }
    },
    pauseLayoutClockForDetail(card) {
      for(let node=card;node&&node!==this.phone;node=node.parentElement){
        const clock=node.__aeonLayoutClock;
        if(!clock)continue;
        if(!clock.detailPause){
          const now=rotationTime();
          const position=clock.capturePosition?.();
          if(Number.isFinite(position))clock.position=position;
          clock.detailPause={position:clock.position,remaining:Math.max(0,clock.nextAt-now)};
          clock.onPause?.();
          queueClockSave();
        }
        return clock.key||null;
      }
      return null;
    },
    resumeLayoutClockAfterDetail(key) {
      if(!key)return;
      const clock=layoutClocks.get(key);
      if(!clock?.detailPause)return;
      clock.position=clock.detailPause.position;
      delete clock.detailPause;
      clock.nextAt=rotationTime()+clock.interval;
      queueClockSave();
      clock.onResume?.();
    },
    seedDiscoveryLayout() {
      const preset=window.AEON_DISCOVERY_DEFAULTS;
      if(!preset)return;
      if(localStorage.getItem('aeon-recent-pop-min-v1')!=='1'){
        try{
          const overrides=JSON.parse(localStorage.getItem('aeon-preview-feed-overrides')||'{}');
          const recent=overrides['3536ac60-670b-4199-bac2-374640f05fe4'];
          if(recent?.filters && recent.updatedAt==='2026-10-06T07:24:50.966Z' && recent.filters.minPopularity===null){
            recent.filters.minPopularity=50;
            localStorage.setItem('aeon-preview-feed-overrides',JSON.stringify(overrides));
          }
          localStorage.setItem('aeon-recent-pop-min-v1','1');
        }catch{}
      }
      if(localStorage.getItem('aeon-recent-completed-pop-min-v1')!=='1'){
        try{
          const overrides=JSON.parse(localStorage.getItem('aeon-preview-feed-overrides')||'{}');
          const completed=overrides['5be53571-49c2-404f-8379-c7516fa6e979'];
          if(completed?.filters && completed.updatedAt==='2026-09-04T05:51:07.337Z' && completed.filters.minPopularity===null){
            completed.filters.minPopularity=50;
            localStorage.setItem('aeon-preview-feed-overrides',JSON.stringify(overrides));
          }
          localStorage.setItem('aeon-recent-completed-pop-min-v1','1');
        }catch{}
      }
      if(localStorage.getItem(STORE)!==null)return;
      const overrides=JSON.parse(localStorage.getItem('aeon-preview-feed-overrides')||'{}');
      localStorage.setItem('aeon-preview-feed-overrides',JSON.stringify({...preset.feeds,...overrides}));
      localStorage.setItem('aeon-feed-window-auto',JSON.stringify((preset.feedWindowAuto||[]).map(id=>'layout:'+id)));
      localStorage.setItem(STORE,JSON.stringify({
        version:1,sections:preset.sections,order:{...preset.order,library:[]},
        folders:preset.folders,feedFolders:preset.feedFolders,deletedFeeds:preset.deletedFeeds
      }));
    },
    initLayouts() {
      let saved;try{saved=JSON.parse(localStorage.getItem(STORE));}catch{}
      this.sharedWindowAuto=new Set();
      try{
        const keys=JSON.parse(localStorage.getItem('aeon-feed-window-auto'));
        if(Array.isArray(keys))this.sharedWindowAuto=new Set(keys);
      }catch{}
      this.layouts={version:1,sections:Array.isArray(saved?.sections)?saved.sections.filter(s=>s&&typeof s.id==='string'&&['group','row'].includes(s.type)&&Array.isArray(s.feedIds)).map(s=>({...s,feedIds:[...new Set(s.feedIds)]})):[],order:{}};
      this.layouts.sections.forEach(migrateDesign);
      for(const page of PAGES)this.layouts.order[page]=Array.isArray(saved?.order?.[page])?[...new Set(saved.order[page])].filter(id=>this.layouts.sections.some(s=>s.id===id)):[];
      this.layouts.folders=Array.isArray(saved?.folders)?saved.folders:[];
      this.layouts.myListOrder=Array.isArray(saved?.myListOrder)?[...new Set(saved.myListOrder)]:[];
      this.layouts.feedFolders=saved?.feedFolders||{};
      this.layouts.deletedFeeds=Array.isArray(saved?.deletedFeeds)?saved.deletedFeeds:[];
      this.layoutVersion=0;
      const customGroup={id:'layout-user-feeds',name:'YOUR FEEDS',feeds:[]};groups.set(customGroup.id,customGroup);
      for(const id of this.layouts.deletedFeeds)this.removeLayoutFeed(id);
      for(const definition of Object.values(this.feedOverrides))if(definition?.id?.startsWith('layout-feed-'))this.registerLayoutFeed(definition);
      for(const section of this.layouts.sections){
        if(!this.layouts.order.library.includes(section.id)||this.layouts.order.home.includes(section.id)||this.layouts.order.explore.includes(section.id))continue;
        if(section.type==='row'&&(!section.rowDesign||section.rowDesign==='static'))section.rowDesign='cover-window';
        if(section.type==='group'&&!section.rowDesign&&section.feedIds.length>=3)section.rowDesign='shared-window';
      }
    },
    setSharedWindowAuto(key,enabled) {
      if(enabled)this.sharedWindowAuto.add(key);
      else this.sharedWindowAuto.delete(key);
      localStorage.setItem('aeon-feed-window-auto',JSON.stringify([...this.sharedWindowAuto]));
    },
    registerLayoutFeed(definition) {
      const id=definition.id;
      window.AEON_NAV_RULES.feeds[id]=definition;
      if(!feeds[id])feeds[id]={id,family:'layout-user-feeds',ids:[]};
      const group=groups.get('layout-user-feeds');if(!group.feeds.includes(id))group.feeds.push(id);
      this.feedMetadata(definition);
    },
    saveLayouts() {
      localStorage.setItem(STORE,JSON.stringify(this.layouts));this.layoutVersion++;
      this.refreshLoadingFeed();
      for(const entry of this.pages.values())entry.signature=null;
      for(const entry of this.layoutPages.values())entry.signature=null;
      this.writeHistory();
    },
    loadingFeeds() {
      const sections=new Map(this.layouts.sections.map(section=>[section.id,section]));
      const entries=new Map();
      for(const page of PAGES)for(const sectionId of this.layouts.order[page]){
        for(const id of sections.get(sectionId)?.feedIds||[]){
          const feed=this.layoutFeed(id);
          if(!feed||this.layouts.deletedFeeds.includes(id))continue;
          if(!entries.has(id))entries.set(id,{id,name:feed.name,pages:[]});
          const pages=entries.get(id).pages;
          if(!pages.includes(page))pages.push(page);
        }
      }
      return [...entries.values()];
    },
    loadingFeedPicks(id) {
      if(!this.loadingFeeds().some(feed=>feed.id===id))return null;
      const ids=(this.layoutFeed(id).ids||[]).filter(titleId=>titles[titleId]&&(!this.englishOnly||this.officialTitleIds.has(titleId)));
      return ids.slice(0,100).map((titleId,index)=>{
        const title=titles[titleId];
        return {id:titleId,title:title.name,cover:title.cover||'',feedRank:index+1};
      });
    },
    refreshLoadingFeed() {
      try{
        const key='aeon-loading-feed-choice-v1';
        const previous=localStorage.getItem(key);
        const id=JSON.parse(previous)?.id;
        if(!id)return;
        const picks=this.loadingFeedPicks(id);
        if(picks===null){localStorage.removeItem(key);return;}
        const value=JSON.stringify({id,picks});
        if(value!==previous)localStorage.setItem(key,value);
      }catch{}
    },
    orderMyLists(lists) {
      const positions=new Map(this.layouts.myListOrder.map((id,index)=>[id,index]));
      const createdAt=new Map(this.customCollections().map(feed=>[feed.id,feed.createdAt]));
      const created=id=>Date.parse(this.feedOverrides[id]?.createdAt ?? createdAt.get(id))||0;
      return [...lists].sort((a,b)=>{
        const aPosition=positions.get(a.id),bPosition=positions.get(b.id);
        if(aPosition===undefined&&bPosition===undefined)return created(b.id)-created(a.id);
        return (aPosition??-1)-(bPosition??-1);
      });
    },
    availableLayoutFeeds(personal) {
      if(personal)return this.orderMyLists(data.collections||[]);
      const defaults=window.AEON_DISCOVERY_DEFAULTS?.feeds;
      if(!defaults)return Object.values(feeds);
      const used=new Set(this.layouts.sections.flatMap(section=>section.feedIds));
      return Object.values(feeds).filter(feed=>defaults[feed.id]||used.has(feed.id)||this.feedOverrides[feed.id]||feed.id.startsWith('layout-feed-'));
    },
    conflictingFeed(page,feedIds,sectionId) {
      const placed=new Set(this.layouts.order[page]);
      return this.layouts.sections.find(section=>section.id!==sectionId&&placed.has(section.id)&&
        section.feedIds.some(id=>feedIds.includes(id)));
    },
    removeLayoutFeed(id) {
      const group=groups.get(feeds[id]?.family);
      if(group)group.feeds=group.feeds.filter(feedId=>feedId!==id);
      delete feeds[id];
    },
    sectionFitsPage(section) {
      return section.feedIds.some(id=>!this.layouts.deletedFeeds.includes(id)&&this.layoutFeed(id));
    },
    layoutFeedPicker(onPick,{manage=false,draft,personal=false}={}) {
      const wrapper=el('section','layout-feed-picker');
      const kind=personal?'list':'feed';
      const search=el('label','reading-local-search'),input=el('input');input.type='search';input.placeholder='Find a '+kind;
      input.setAttribute('aria-label','Find a saved '+kind);search.append(icon('Search'),input,this.clearSearchButton(input));wrapper.append(search);
      if(manage&&!personal){
        const name=el('input','layout-name');name.placeholder='Folder name';name.maxLength=80;name.setAttribute('aria-label','Folder name');
        wrapper.append(el('div','layout-folder-tools',[name,button('New folder',()=>{
          const label=name.value.trim();if(!label)return;
          this.layouts.folders.unshift({id:'folder-'+navigationKey(),name:label});this.saveLayouts();name.value='';render();
        },'small-btn')]));
      }
      const route=this.route;
      const results=el('div','layout-folders'),openFolders=new Set(route.openFeedFolders||[]);wrapper.append(results);
      const searchKey=personal?'listFolderSearch':'folderSearch';
      input.value=route[searchKey]||'';
      const render=()=>{
        const words=input.value.toLowerCase().trim().split(/\s+/).filter(Boolean),buckets=new Map();
        const names=new Map(this.layouts.folders.map(folder=>[folder.id,folder.name]));
        if(manage&&!personal&&!words.length)for(const folder of this.layouts.folders)buckets.set(folder.id,[]);
        for(const feed of this.availableLayoutFeeds(personal)){
          const key=personal?'my-lists':this.layouts.feedFolders[feed.id]||feed.family||'unsorted';
          const label=names.get(key)||groups.get(key)?.name||(personal?'My lists':'Saved feeds');
          if(!words.every(word=>(feed.name+' '+label).toLowerCase().includes(word)))continue;
          if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(feed);
        }
        results.replaceChildren();
        for(const [key,items] of buckets){
          const folder=el('details','layout-folder');folder.open=words.length>0||openFolders.has(key)||personal;
          folder.addEventListener('toggle',()=>{
            if(!folder.isConnected||words.length||personal)return;
            if(folder.open)openFolders.add(key);else openFolders.delete(key);
            route.openFeedFolders=[...openFolders];
          });
          folder.append(el('summary','',[el('strong','',names.get(key)||groups.get(key)?.name||(personal?'My lists':'Saved feeds')),el('small','',String(items.length))]));
          const customFolder=manage&&!personal&&this.layouts.folders.find(item=>item.id===key);
          if(customFolder){
            const name=el('input','layout-name');name.value=customFolder.name;name.maxLength=80;name.setAttribute('aria-label','Rename '+customFolder.name);
            const form=el('form','layout-folder-tools',[name]);
            const save=el('button','small-btn','Save name');save.type='submit';form.append(save);
            const reveal=el('div','layout-folder-reveal',el('div','layout-folder-clip',form));reveal.inert=true;
            const rename=button('Rename',()=>{
              const expanded=reveal.classList.toggle('is-open');reveal.inert=!expanded;
              rename.setAttribute('aria-expanded',String(expanded));
              if(expanded)name.focus();
            },'small-btn');rename.setAttribute('aria-expanded','false');
            form.onsubmit=event=>{
              event.preventDefault();const value=name.value.trim();if(!value)return;
              customFolder.name=value;openFolders.add(key);this.saveLayouts();render();
            };
            const remove=button('Delete folder',()=>{
              this.confirmLayoutDelete('Delete folder?',customFolder.name+' will be removed. Its feeds will return to their original folders.','Delete folder',()=>{
                this.layouts.folders=this.layouts.folders.filter(item=>item.id!==key);
                for(const [id,folderId] of Object.entries(this.layouts.feedFolders))if(folderId===key)delete this.layouts.feedFolders[id];
                openFolders.delete(key);route.openFeedFolders=[...openFolders];this.saveLayouts();render();
              });
            },'small-btn');
            folder.append(el('div','layout-folder-admin',[el('div','layout-folder-tools',[rename,remove]),reveal]));
          }
          const grid=el('div','home-topics layout-topic-grid');
          const reorderable=manage&&personal&&!words.length;
          if(reorderable)grid.classList.add('layout-order-list');
          for(const feed of items){
            const pill=this.layoutFeedPill(feed.id,()=>this.openLayoutFeed(feed.id,manage),false);if(!pill)continue;
            pill.setAttribute('aria-label','Preview '+feed.name);
            const add=button('Add',()=>{
              onPick(feed);
              if(!draft)return;
              refreshSelection();
              const motion=animateOwned(add,[{transform:'scale(.9)'},{transform:'scale(1)'}],{duration:180,easing:DETAIL_EASING});
              motion.onfinish=()=>motion.cancel();
            },'layout-saved-add');
            add.dataset.layoutPickId=feed.id;
            add.setAttribute('aria-label','Add '+feed.name);
            const edit=button('Edit',()=>this.openFeedSettings(feed.id),'layout-picker-edit');
            edit.setAttribute('aria-label','Edit '+feed.name);
            const row=el('div',reorderable?'layout-folder-item layout-order-row layout-my-list-row':'layout-folder-item',
              [pill,el('div','layout-picker-actions',[edit,add])]);
            grid.append(row);
            if(reorderable){
              row.dataset.orderId=feed.id;
              this.reorderControls(row,grid,ids=>{
                this.layouts.myListOrder=ids;
                this.saveLayouts();
              },feed.name,{numbered:true});
            }
          }
          if(!items.length)grid.append(el('p','small','Move feeds here from their current folder.'));
          folder.append(grid);results.append(folder);
        }
        if(!buckets.size)results.append(el('p','summary','No matching '+kind+'s.'));
        refreshSelection();this.fitLayoutNames(results);queueMicrotask(pruneCoverLoads);
      };
      const refreshSelection=()=>{if(!draft)return;for(const add of results.querySelectorAll('[data-layout-pick-id]')){
        const selected=draft.feedIds.includes(add.dataset.layoutPickId);add.classList.toggle('is-selected',selected);
        add.setAttribute('aria-pressed',String(selected));add.textContent=selected?'Added':'Add';
      }};
      input.oninput=()=>{route[searchKey]=input.value;render();};render();
      return {wrapper,refreshSelection};
    },
    layoutSourceBrowser(onPick,{manage=false,draft,personal=false,initialOpen=true}={}) {
      const browser=el('div','layout-source-browser'),tabs=el('div','chips layout-source-tabs');
      const content=el('div','layout-source-content');
      const route=this.route;
      let picker;
      const select=list=>{
        personal=list;
        route.layoutSource=personal?'lists':'feeds';
        for(const tab of tabs.children){
          const active=(tab.dataset.source==='lists')===personal;
          tab.classList.toggle('active',active);tab.setAttribute('aria-pressed',String(active));
        }
        picker=this.layoutFeedPicker(onPick,{manage,draft,personal});
        const create=manage?button(personal?'New list':'New feed',()=>this.createLayoutFeed(null,personal),'small-btn','Plus'):null;
        content.replaceChildren(...[create,picker.wrapper].filter(Boolean));
      };
      for(const [id,label] of [['feeds','Feeds'],['lists','My Lists']]){
        const tab=button(label,()=>select(id==='lists'));
        tab.dataset.source=id;tabs.append(tab);
      }
      browser.append(tabs,content);
      select(route.layoutSource?route.layoutSource==='lists':personal);
      if(initialOpen)return {wrapper:browser,refreshSelection:()=>picker.refreshSelection()};
      const reveal=el('details','layout-source-reveal',[el('summary','','Add existing feeds or lists'),browser]);
      const refreshSelection=()=>picker.refreshSelection();
      return {wrapper:reveal,refreshSelection};
    },
    layoutFeed(id) { return feeds[id]||(data.collections||[]).find(list=>list.id===id); },
    openLayoutFeed(id,manage=false) { this.go(feeds[id]?{type:'feed',feed:id,manageFeed:manage}:{type:'collection',collection:id}); },
    layoutFeedActions(feed) {
      const row=el('div','layout-feed-view-actions');
      const choices=el('div','chips layout-folder-choices');
      const reveal=el('div','layout-folder-reveal',el('div','layout-folder-clip',choices));
      reveal.inert=true;
      const move=button('Move to folder',()=>{
        const expanded=reveal.classList.toggle('is-open');
        reveal.inert=!expanded;
        move.setAttribute('aria-expanded',String(expanded));
      },'small-btn');
      move.setAttribute('aria-expanded','false');
      const original={id:'',name:groups.get(feed.family)?.name||'Original folder'};
      for(const folder of [original,...this.layouts.folders]){
        const selected=(this.layouts.feedFolders[feed.id]||'')===folder.id;
        const choice=button(folder.name,()=>{
          if(folder.id)this.layouts.feedFolders[feed.id]=folder.id;else delete this.layouts.feedFolders[feed.id];
          this.saveLayouts();
          for(const option of choices.children){
            const active=option===choice;
            option.classList.toggle('active',active);option.setAttribute('aria-pressed',String(active));
          }
          reveal.classList.remove('is-open');reveal.inert=true;move.setAttribute('aria-expanded','false');
          this.toast('Moved to '+folder.name);
        },selected?'active':'');
        choice.setAttribute('aria-pressed',String(selected));choices.append(choice);
      }
      const remove=button('Delete feed',()=>this.confirmLayoutFeedDeletion(feed.id),'small-btn');
      row.append(move,remove,reveal);return row;
    },
    confirmLayoutFeedDeletion(id,closeEditor) {
      const feed=this.layoutFeed(id);
      if(!feed||!this.runtime?.deleteFeed)return;
      const personal=!feeds[id],kind=personal?'list':'feed';
      const remove=()=>{
        this.layouts.deletedFeeds.push(id);this.removeLayoutFeed(id);delete this.feedOverrides[id];delete this.layouts.feedFolders[id];
        if(personal){data.collections=data.collections.filter(list=>list.id!==id);this.collectionVersion++;}
        this.runtime.deleteFeed(id);
        localStorage.setItem('aeon-preview-feed-overrides',JSON.stringify(this.feedOverrides));
        const draft=this.route.layoutDraft;
        if(draft)draft.feedIds=draft.feedIds.filter(feedId=>feedId!==id);
        for(const section of this.layouts.sections)section.feedIds=section.feedIds.filter(feedId=>feedId!==id);
        const empty=new Set(this.layouts.sections.filter(section=>!section.feedIds.length).map(section=>section.id));
        this.layouts.sections=this.layouts.sections.filter(section=>!empty.has(section.id));
        for(const target of PAGES)this.layouts.order[target]=this.layouts.order[target].filter(sectionId=>!empty.has(sectionId));
        this.saveLayouts();
        if((this.route.type==='feed'&&this.route.feed===id)||(this.route.type==='collection'&&this.route.collection===id))this.back();
        else this.renderBody();
      };
      this.confirmLayoutDelete('Delete '+kind+'?',feed.name+(personal?' and its saved entries will be removed from My Lists.':' will be removed from your feeds and sections.'),'Delete '+kind,()=>{
        if(closeEditor&&this.nativeModalHistoryActive){this.afterRuntimeModal=remove;closeEditor.click();}
        else {closeEditor?.click();remove();}
      });
    },
    confirmLayoutDelete(title,message,label,onDelete) {
      if(this.phone.querySelector('.layout-delete-dialog'))return;
      const dialog=el('dialog','layout-delete-dialog');
      const heading=el('h3','',title);heading.id='layout-delete-title';
      const description=el('p','',message);description.id='layout-delete-description';
      dialog.setAttribute('aria-labelledby',heading.id);
      dialog.setAttribute('aria-describedby',description.id);
      let closing=false;
      const close=remove=>{
        if(closing)return;closing=true;
        const exit=animateOwned(dialog,[{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(16px)'}],{duration:170,easing:'ease-in',fill:'both'});
        exit.onfinish=()=>{dialog.close();dialog.remove();if(remove)onDelete();};
      };
      const cancel=button('Cancel',()=>close(false),'small-btn');
      dialog.append(heading,description,el('div','layout-delete-actions',[cancel,button(label,()=>close(true),'small-btn layout-delete-confirm')]));
      dialog.addEventListener('cancel',event=>{event.preventDefault();close(false);});
      this.phone.append(dialog);dialog.showModal();cancel.focus();
      animateOwned(dialog,[{opacity:0,transform:'translateY(16px)'},{opacity:1,transform:'translateY(0)'}],{duration:210,easing:DETAIL_EASING});
    },
    layoutFeedPill(id,action,selected=false) {
      const feed=this.layoutFeed(id);if(!feed)return null;
      const pill=button('',action,'topic-card layout-feed-pill'+(selected?' is-selected':''));pill.dataset.feedId=id;
      const title=titles[this.matched(feed.ids||[])[0]];
      pill.append(title?image(title,'thumb'):el('span','thumb empty-thumb',icon('Library')),el('span','topic-name',feed.name));
      const mark=icon(selected?'Check':'ChevronRight');mark.classList.add('topic-arrow');pill.append(mark);pill.title=feed.name;
      pill.setAttribute('aria-label',feed.name);return pill;
    },
    fitLayoutNames(root) {
      requestAnimationFrame(()=>{if(!root.isConnected)return;for(const name of root.querySelectorAll('.layout-feed-pill .topic-name')){
        name.style.fontSize='16px';let size=16;while(size>12&&name.scrollWidth>name.clientWidth+1){size--;name.style.fontSize=size+'px';}
      }});
    },
    warmPeerLayout(page) {
      const peer=page==='home'?'explore':page==='explore'?'home':null;
      if(!peer)return;
      if(warmCover&&window.AeonCoverStore.cdnMode?.()){
        const ids=[],addFeed=(id,count)=>{
          const feed=this.layoutFeed(id);if(!feed)return;
          for(const titleId of this.matched(feed.ids||[]).slice(0,count)){
            if(titles[titleId]&&!ids.includes(titleId))ids.push(titleId);
            if(ids.length>=24)return;
          }
        };
        for(const sectionId of this.layouts.order[peer]||[]){
          const section=this.layouts.sections.find(item=>item.id===sectionId);
          if(!section||!this.sectionFitsPage(section,peer))continue;
          if(section.type==='group'){
            for(const feedId of section.feedIds||[])addFeed(feedId,1);
          }else addFeed(section.feedIds?.[0],4);
          if(ids.length>=24)break;
        }
        // Begin warming while the current tab is visible. A long idle timeout
        // made the other tab's first covers compete with its first paint.
        ids.slice(0,12).forEach(id=>warmCover(id,2));
        const warmRest=()=>ids.slice(12).forEach(id=>warmCover(id,2));
        if(window.requestIdleCallback)window.requestIdleCallback(warmRest,{timeout:650});
        else setTimeout(warmRest,120);
      }
      this.preparePeerLayout(peer);
    },
    preparePeerLayout(page,{urgent=false}={}) {
      if(!['home','explore'].includes(page))return;
      const targetRoute={...this.route,type:page,query:''},signature=this.pageSignature(targetRoute);
      let cached=this.layoutPages.get(page);
      if(cached?.signature===signature)return;
      const previous=layoutPreparations.get(page);
      if(previous?.signature===signature){if(urgent&&!previous.count)previous.step();return;}
      if(previous)this.cancelLayoutPreparation(page);
      const body=cached?.body&&!cached.body.childElementCount?cached.body:el('main','surface layout-page');
      body.hidden=false;
      body.classList.add('layout-page');
      body.replaceChildren();
      Object.assign(body.style,{position:'absolute',left:'110%',top:'0',width:'100%',visibility:'hidden',pointerEvents:'none'});
      if(!body.isConnected)this.phone.insertBefore(body,this.nav);
      cached=cached||{body,type:page};
      Object.assign(cached,{signature:null,type:page,preparing:true,prepareSignature:signature,prepareBody:body});
      if(!cached.body)cached.body=body;
      this.layoutPages.set(page,cached);
      const prep={page,body,cached,signature,route:targetRoute,sections:(this.layouts.order[page]||[]).filter(id=>{
        const section=this.layouts.sections.find(item=>item.id===id);return section&&this.sectionFitsPage(section,page);
      }),position:0,count:0,cancelled:false,step:null};
      layoutPreparations.set(page,prep);
      const priorRoute=this.route,priorBody=this.body;
      this.route=targetRoute;this.body=body;
      const customize=button('Customize',()=>this.go({type:'customize',customPage:page}),'small-btn layout-customize','SlidersHorizontal');
      this.heading(pretty(page),customize);
      this.route=priorRoute;this.body=priorBody;
      const done=()=>{
        if(prep.cancelled||layoutPreparations.get(page)!==prep)return;
        const oldBody=cached.body;
        if(this.navigationTransition?.records?.some(record=>record.node===oldBody)||this.sharedFlight){
          requestAnimationFrame(done);
          return;
        }
        if(this.pageSignature(prep.route)!==signature){this.cancelLayoutPreparation(page);return;}
        if(!prep.count){
          const empty=el('div','layout-empty',[icon('Grid2X2'),el('h4','','Make this page yours'),el('p','summary',page==='library'?'Choose a feed or a list to showcase.':'Choose a feed to showcase.'),button('Add a section',()=>this.go({type:'customize',customPage:page}),'small-btn','Plus')]);
          body.append(empty);
        }
        const active=this.body===oldBody&&this.route.type===page&&!this.route.query;
        const scrollTop=active?oldBody.scrollTop:0;
        const top=active?oldBody.getBoundingClientRect().top:0;
        const anchor=active&&oldBody!==body
          ? [...oldBody.querySelectorAll('[data-layout-id]')].find(section=>section.getBoundingClientRect().bottom>top)
          : null;
        const offset=anchor?anchor.getBoundingClientRect().top-top:0;
        const rails=active?new Map([...oldBody.querySelectorAll('[data-rail]')].map(rail=>[rail.dataset.rail,rail.scrollLeft])):null;
        cached.body=body;cached.preparing=false;cached.signature=signature;cached.prepareSignature=null;cached.prepareBody=null;
        body.hidden=this.route.type!==page||Boolean(this.route.query);
        for(const property of ['position','left','top','width','visibility','pointer-events'])body.style.removeProperty(property);
        if(oldBody!==body){
          if(active){
            this.body=body;
            const replacement=anchor&&[...body.querySelectorAll('[data-layout-id]')].find(section=>section.dataset.layoutId===anchor.dataset.layoutId);
            body.scrollTop=replacement
              ? replacement.getBoundingClientRect().top-body.getBoundingClientRect().top+body.scrollTop-offset
              : scrollTop;
            for(const rail of body.querySelectorAll('[data-rail]'))rail.scrollLeft=rails.get(rail.dataset.rail)||0;
            this.capture();
            this.writeHistory();
          }
          if(this.navigationTransition?.body===oldBody)this.finishNavigationTransition();
          oldBody?.remove();
        }
        layoutPreparations.delete(page);
        queueMicrotask(()=>this.warmPeerLayout(page));
      };
      prep.step=()=>{
        if(prep.cancelled||layoutPreparations.get(page)!==prep)return;
        if(this.pageSignature(prep.route)!==signature){this.cancelLayoutPreparation(page);return;}
        const id=prep.sections[prep.position++];
        if(id){
          const oldRoute=this.route,oldBody=this.body;this.route=prep.route;this.body=body;
          try{const block=this.layoutSection(page,id);if(block){body.append(block);prep.count++;}}
          finally{this.route=oldRoute;this.body=oldBody;}
        }
        if(prep.position>=prep.sections.length){done();return;}
        const schedule=()=>{
          if(prep.cancelled||layoutPreparations.get(page)!==prep)return;
          requestAnimationFrame(()=>prep.step());
        };
        schedule();
      };
      if(urgent)prep.step();
      else requestAnimationFrame(()=>prep.step());
    },
    cancelLayoutPreparation(page) {
      const prep=layoutPreparations.get(page);if(!prep)return;
      prep.cancelled=true;layoutPreparations.delete(page);
      if(prep.cached){prep.cached.preparing=false;prep.cached.prepareSignature=null;prep.cached.prepareBody=null;}
      if(prep.body!==prep.cached?.body){prep.body?.remove();return;}
      prep.body?.style.removeProperty('position');prep.body?.style.removeProperty('left');prep.body?.style.removeProperty('top');
      prep.body?.style.removeProperty('width');prep.body?.style.removeProperty('visibility');prep.body?.style.removeProperty('pointer-events');
    },
    layoutSection(page,id) {
      const section=this.layouts.sections.find(s=>s.id===id);if(!section||!this.sectionFitsPage(section,page))return null;
      if(section.type==='group'){
        const block=el('section','layout-group');block.dataset.layoutId=id;
        const heading=el('div','section-title',el('h4','',section.name));
        block.append(heading);
        if(section.rowDesign==='shared-window'){
          block.append(this.sharedFeedWindowLayout(section.feedIds,'layout:'+id,section.name,
            resultCount(section.resultCount,defaultFeedWindowDepth)));
        }else if(section.rowDesign==='feed-pair'){
          block.append(this.feedPairLayout(section.feedIds));
        }else{
          const grid=el('div','home-topics layout-topic-grid');
          for(const feedId of section.feedIds){const pill=this.layoutFeedPill(feedId,()=>this.openLayoutFeed(feedId));if(pill)grid.append(pill);}
          block.append(grid);this.fitLayoutNames(block);
        }
        return block;
      }
      const feed=this.layoutFeed(section.feedIds[0]);if(!feed)return null;
      const ids=this.matched(feed.ids||[]),block=el('section','feed-block');block.dataset.layoutId=id;
      if(feeds[feed.id])block.dataset.feed=feed.id;else block.dataset.collection=feed.id;
      block.append(el('div','section-title',[this.linkedSectionTitle(section.name,()=>this.openLayoutFeed(feed.id)),button('Show all',()=>this.openLayoutFeed(feed.id),'text-link show-all')]));
      const rank=feed.isCollection||!feeds[feed.id]?Boolean(feed.showRank):feed.showRank!==false;
      const shown=usesAllResults(section)?ids:ids.slice(0,resultCount(section.resultCount));
      const key='layout:'+id;
      if(section.rowDesign==='cover-window'&&shown.length)block.append(this.coverWindowLayout(shown,key));
      else if(section.rowDesign==='showcase'&&shown.length)block.append(this.showcaseLayoutRow(shown,key));
      else if(section.rowDesign==='cover-fan'&&shown.length)block.append(this.coverFanLayout(shown,key));
      else if(ROW_DESIGNS.some(([design])=>design===section.rowDesign&&design!=='static')&&shown.length)block.append(this.dynamicLayoutRow(shown,section.rowDesign,key,rank));
      else block.append(this.rail(shown,key,rank?ids:[],shown.length));
      if(!ids.length)block.append(el('p','small empty-feed',this.feedSnapshotPending(feed.id)?'Restoring feed…':this.englishOnly?'No official English releases in this feed.':'This feed is empty.'));
      return block;
    },
    layoutPage(page) {
      const customize=button('Customize',()=>this.go({type:'customize',customPage:page}),'small-btn layout-customize','SlidersHorizontal');
      this.heading(pretty(page),customize);
      const order=this.layouts.order[page];let count=0;
      for(const id of order){
        const block=this.layoutSection(page,id);if(!block)continue;
        this.body.append(block);count++;
      }
      if(!count){const empty=el('div','layout-empty',[icon('Grid2X2'),el('h4','','Make this page yours'),el('p','summary',page==='library'?'Choose a feed or a list to showcase.':'Choose a feed to showcase.'),button('Add a section',()=>this.go({type:'customize',customPage:page}),'small-btn','Plus')]);this.body.append(empty);}
      this.warmPeerLayout(page);
    },
    createWindowSurface(key) {
      const frame=el('div','shared-feed-window'),backdrop=el('div','feed-showcase-backdrop');
      backdrop.setAttribute('aria-hidden','true');
      frame.dataset.rail=key;
      const feature=el('div','shared-window-feature');
      frame.append(backdrop,feature);
      let card,currentId,previous,finishSwap;
      const fitTitle=()=>fitWindowLabel(card?.querySelector('.book-title'));
      const resize=new ResizeObserver(fitTitle);
      resize.observe(feature);
      const setTitle=(id,animate=true,prepared=null)=>{
        if(card&&currentId===id)return;
        currentId=id;
        finishSwap?.();
        previous=card;
        if(previous){previous.inert=true;previous.classList.add('is-leaving');}
        card=prepared||(id?this.card(id):el('div','shared-window-empty',[
          el('span','poster empty-thumb',icon('Library')),
          el('span','book-title','No matching titles')
        ]));
        feature.append(card);
        fitTitle();
        const current=card,img=card.querySelector('img');
        if(!img){backdrop.replaceChildren();frame.style.removeProperty('--showcase-accent');}
        const syncArtwork=()=>{
          const src=img?.currentSrc;
          if(current!==card||!src||!img.naturalWidth)return;
          if(backdrop.lastElementChild?.dataset.src!==src)swapFeedArtwork(backdrop,src,{animate});
          void prepareCoverAccent(img,id).then(color=>{
            if(color&&current===card)frame.style.setProperty('--showcase-accent',color);
          });
        };
        img?.addEventListener('load',syncArtwork);
        if(img?.naturalWidth)queueMicrotask(syncArtwork);
        if(previous&&animate){
          const outgoing=previous;
          const poster=card.querySelector('.poster');
          const title=card.querySelector('.book-title');
          const timing={duration:340,easing:DETAIL_EASING};
          let timer, motions=[];
          current.inert=true;
          current.classList.add('is-awaiting-cover');
          const finish=()=>{
            clearTimeout(timer);
            img?.removeEventListener('load',reveal);
            outgoing.remove();
            for(const motion of motions)motion.cancel();
            current.classList.remove('is-awaiting-cover');
            current.inert=false;
            previous=null;
            finishSwap=null;
          };
          const reveal=()=>{
            clearTimeout(timer);
            img?.removeEventListener('load',reveal);
            current.classList.remove('is-awaiting-cover');
            current.inert=false;
            motions=[
              animateOwned(poster,[
                {opacity:0,transform:'translateX(9px) scale(.985)'},
                {opacity:1,transform:'translateX(0) scale(1)'}
              ],timing),
              animateOwned(outgoing.querySelector('.poster'),[
                {opacity:1,transform:'translateX(0)'},{opacity:0,transform:'translateX(-7px)'}
              ],timing),
              animateOwned(title,[{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],timing)
            ];
            motions[0].onfinish=finish;
          };
          finishSwap=finish;
          if(!img||img.naturalWidth)reveal();
          else{
            img.addEventListener('load',reveal,{once:true});
            timer=setTimeout(reveal,1100);
          }
        }else{previous?.remove();previous=null;}
      };
      return {frame,feature,setTitle};
    },
    windowThumb(title) {
      const thumb=title?image(title,'thumb'):el('span','thumb empty-thumb',icon('Library'));
      if(title)thumb.alt='';
      return thumb;
    },
    windowTitleChoice(title,label,action) {
      const choice=button('',action,'shared-window-choice');
      const name=el('span',/\s/.test(label.trim())?'':'is-single-word',label);
      choice.append(el('span','shared-window-thumb',this.windowThumb(title)),name);
      windowLabelObserver.observe(name);
      requestAnimationFrame(()=>{if(name.isConnected)fitWindowLabel(name);});
      return choice;
    },
    sharedFeedWindowLayout(feedIds,key,name,depth=defaultFeedWindowDepth) {
      const surface=this.body;
      const entries=feedIds.map(id=>{
        const feed=this.layoutFeed(id);
        return feed&&{id,label:feed.name,ids:this.matched(feed.ids||[]).slice(0,depth)};
      }).filter(Boolean);
      const {frame,setTitle}=this.createWindowSurface(key);
      const viewport=el('div','feed-window-pages');
      frame.append(viewport);
      const pageSize=5,requiresAuto=entries.length>pageSize;
      const autoEnabled=()=>requiresAuto||this.sharedWindowAuto.has(key);
      const cycle=requiresAuto?entries:entries.filter(entry=>entry.ids.length);
      const maxRounds=Math.max(1,...cycle.map(entry=>entry.ids.length));
      const width=Math.max(1,cycle.length),positions=width*maxRounds;
      const clock=layoutClock('feed-window:'+key);
      const startingPosition=autoEnabled()?visibleMountPosition(clock,positions,surface):clock.position%positions;
      let round=Math.floor(startingPosition/width);
      const titleAt=entry=>entry.ids[round%entry.ids.length];
      const warmNextRound=(background=false)=>{
        if(positions<2||page<0||!autoEnabled())return;
        const start=rotationSnapshot(clock,positions).position;
        const ids=new Set();
        for(let n=0;n<=rotationLookAhead;n++){
          const position=(start+n)%positions,entry=cycle[position%width];
          if(entry?.ids.length)ids.add(entry.ids[Math.floor(position/width)%entry.ids.length]);
        }
        for(const id of ids)warmCover?.(id,2,background?'background':'low');
      };
      let active,visible=false,timer,list,page=-1,pageMotion;
      const choices=new Map();
      const pageFor=entry=>Math.floor(entries.indexOf(entry)/pageSize);
      const drawPage=(nextPage,animate)=>{
        const outgoing=list;
        list=el('div','shared-window-list');
        list.setAttribute('role','group');
        list.setAttribute('aria-label',name+' feeds');
        page=nextPage;
        choices.clear();
        for(const entry of entries.slice(page*pageSize,(page+1)*pageSize)){
          const choice=this.windowTitleChoice(titles[titleAt(entry)],entry.label,()=>{
            select(entry,true,true);
            schedule();
          });
          choices.set(entry,choice);
          const open=button('',()=>this.openLayoutFeed(entry.id),'shared-window-open','ChevronRight');
          open.setAttribute('aria-label','Open '+name+' '+entry.label);
          list.append(el('div','shared-window-row',[choice,open]));
        }
        viewport.append(list);
        if(outgoing&&animate)pageMotion=transitionWindowRows(outgoing,list,()=>{
          pageMotion=null;
          if(visible&&autoEnabled()){markRotationVisible(clock,shownPosition(),positions,false,visibleTitle());schedule();}
        });
        else outgoing?.remove();
      };
      const select=(entry,animate=true,manual=false)=>{
        if(pageMotion)return;
        const nextPage=pageFor(entry);
        if(nextPage!==page)drawPage(nextPage,animate);
        active=entry;
        clock.feedId=entry.id;
        for(const [option,choice] of choices)choice.setAttribute('aria-pressed',String(option===entry));
        setTitle(titleAt(entry),animate);
        if(manual){markRotationVisible(clock,shownPosition(),positions,true,visibleTitle());this.writeHistory();}
      };
      const changeRound=(nextRound,updateThumbs)=>{
        if(nextRound===round)return;
        const previous=new Map([...choices.keys()].map(entry=>[entry,titleAt(entry)]));
        round=nextRound;
        if(!updateThumbs){warmNextRound();return;}
        for(const [entry,choice] of choices){
          const id=titleAt(entry);
          if(id===previous.get(entry))continue;
          const slot=choice.firstElementChild;
          slot.querySelector('.is-next')?.remove();
          const thumb=this.windowThumb(titles[id]);
          thumb.classList.add('is-next');
          thumb.addEventListener('load',()=>{
            if(thumb.parentElement!==slot)return;
            thumb.classList.remove('is-next');
            slot.replaceChildren(thumb);
          },{once:true});
          slot.append(thumb);
        }
        warmNextRound();
      };
      const showPosition=(position,animate,manual=false)=>{
        if(!cycle.length||pageMotion)return;
        const entry=cycle[position%width];
        changeRound(Math.floor(position/width),pageFor(entry)===page);
        select(entry,animate,manual);
      };
      const schedule=(retry=false)=>{
        clearTimeout(timer);
        if(!visible||!autoEnabled()||clock.detailPause)return;
        timer=setTimeout(()=>{
          if(!frame.isConnected){observer.disconnect();return;}
          if(document.hidden||this.body!==surface||this.navigationTransition||this.sharedFlight||pageMotion){schedule(true);return;}
          if(rotationTime()<clock.nextAt){schedule();return;}
          const {position:next}=advanceRotationClock(clock,positions);
          if(next!==shownPosition())showPosition(next,true);
          markRotationVisible(clock,next,positions,false,visibleTitle());
          schedule();
        },retry?250:Math.max(16,clock.nextAt-rotationTime()));
      };
      const initial=(autoEnabled()?cycle[startingPosition%width]:entries.find(entry=>entry.id===clock.feedId))||cycle[0]||entries[0];
      addWindowArrows(viewport,positions,direction=>{
        if(pageMotion)return;
        showPosition((shownPosition()+direction+positions)%positions,true,true);
        schedule();
      });
      if(initial)select(initial,false);
      else setTitle(null,false);
      const shownPosition=()=>round*width+Math.max(0,cycle.indexOf(active));
      const visibleTitle=()=>active?active.id+':'+(titleAt(active)||''):'';
      bindLayoutClock(frame,clock,{pause:()=>{clearTimeout(timer);timer=null;},resume:()=>schedule(),capture:shownPosition});
      warmNextRound();
      const stopApproach=watchLayoutApproach(frame,surface,()=>{
        if(visible||this.navigationTransition||!autoEnabled())return;
        const position=advanceRotationClock(clock,positions).position;
        if(position!==shownPosition())showPosition(position,false);
      },{clock,enabled:autoEnabled});
      const observer=new IntersectionObserver(([entry])=>{
        if(!frame.isConnected){clearTimeout(timer);stopApproach();observer.disconnect();return;}
        const inView=entry.isIntersecting;
        if(visible===inView)return;
        if(inView&&!this.navigationTransition&&autoEnabled())syncPosition();
        visible=inView;
        if(visible&&autoEnabled()){
          rememberVisibleFrame(surface,frame,syncPosition);
          markRotationVisible(clock,shownPosition(),positions,false,visibleTitle());
        }
        schedule();
      });
      const syncPosition=()=>{
        if(pageMotion||!autoEnabled())return;
        const {position}=advanceRotationClock(clock,positions);
        if(position!==shownPosition())showPosition(position,false);
      };
      if(positions>1&&autoEnabled()){
        rememberVisibleFrame(surface,frame,syncPosition,warmNextRound);
        observer.observe(frame);
      }
      return frame;
    },
    dynamicLayoutRow(ids,design,key,showRank=false) {
      const pool=ids;
      const width=design==='feature'?1:3;
      const interval=design==='rolling'?4600:6000,step=design==='window'?width:1;
      const clock=layoutClock('dynamic-row:'+key,interval,step);
      const rail=el('div','dynamic-feed-row dynamic-feed-'+design);
      rail.dataset.rail=key;
      let position=advanceRotationClock(clock,pool.length).position,visible=false,timer;
      const displayed=()=>{
        if(pool.length<=width)return pool;
        if(design==='spotlight')return [pool[0],...Array.from({length:width-1},(_,i)=>pool[1+(position+i)%(pool.length-1)])];
        return Array.from({length:width},(_,i)=>pool[(position+i)%pool.length]);
      };
      const warmUpcoming=(background=false)=>{
        if(pool.length<=width)return;
        const current=rotationSnapshot(clock,pool.length).position,ids=new Set();
        for(let round=0;round<=rotationLookAhead;round++){
          const next=(current+round*step)%pool.length;
          if(design==='spotlight'){
            ids.add(pool[0]);
            for(let offset=0;offset<width-1;offset++)ids.add(pool[1+(next+offset)%(pool.length-1)]);
          }else for(let offset=0;offset<width;offset++)ids.add(pool[(next+offset)%pool.length]);
        }
        for(const id of [...ids].slice(0,12))warmCover?.(id,2,background?'background':'low');
      };
      const draw=animate=>{
        const before=animate?this.resultPoses(rail):null;
        const cards=new Map([...rail.children].map(card=>[Number(card.dataset.titleId),card]));
        rail.replaceChildren(...displayed().map(id=>cards.get(Number(id))||this.card(id,showRank?pool.indexOf(id)+1:null)));
        if(before)this.animateResultChanges(before,rail);
        warmUpcoming();
      };
      const schedule=()=>{
        clearTimeout(timer);
        if(!visible||!rail.isConnected||pool.length<=width||clock.detailPause)return;
        timer=setTimeout(()=>{
          if(!rail.isConnected){stopApproach();visibility.disconnect();return;}
          if(!document.hidden&&!rail.closest('[hidden]')&&
            PAGES.includes(this.route.type)&&!this.navigationTransition&&!this.sharedFlight){
            const next=advanceRotationClock(clock,pool.length).position;
            if(next!==position){position=next;draw(true);}
          }
          schedule();
        },Math.max(this.navigationTransition||this.sharedFlight||document.hidden?180:16,clock.nextAt-rotationTime()));
      };
      const surface=this.body;
      const syncPosition=()=>{
        if(pool.length<=width)return;
        const next=advanceRotationClock(clock,pool.length).position;
        if(next!==position){position=next;draw(false);}
      };
      const catchUp=()=>{
        if(!visible&&!this.navigationTransition&&rail.isConnected)syncPosition();
      };
      bindLayoutClock(rail,clock,{pause:()=>{clearTimeout(timer);timer=null;},resume:()=>schedule(),capture:()=>position});
      const stopApproach=watchLayoutApproach(rail,this.body,catchUp,{clock});
      const visibility=new IntersectionObserver(([entry])=>{
        if(!rail.isConnected){clearTimeout(timer);stopApproach();visibility.disconnect();return;}
        const inView=entry.isIntersecting;
        if(inView&&!visible){
          rememberVisibleFrame(surface,rail,syncPosition);
          if(!this.navigationTransition)syncPosition();
        }
        visible=inView;schedule();
      });
      draw(false);rememberVisibleFrame(surface,rail,syncPosition,warmUpcoming);visibility.observe(rail);
      return rail;
    },
    feedPairLayout(feedIds) {
      const pair=el('div','feed-pair');
      for(const id of feedIds.slice(0,2)){
        const feed=this.layoutFeed(id);
        if(!feed)continue;
        const leadId=this.matched(feed.ids||[])[0],lead=titles[leadId];
        const tile=button('',()=>this.openLayoutFeed(id),'feed-pair-tile');
        tile.setAttribute('aria-label','Open feed '+feed.name);
        const heading=el('span','feed-pair-heading',[el('strong','',feed.name),icon('ChevronRight')]);
        const poster=el('span','poster',lead?image(lead):icon('Library'));
        const art=poster.querySelector('img');
        const syncAccent=()=>{void prepareCoverAccent(art,leadId).then(color=>{
          if(color)tile.style.setProperty('--feed-pair-accent',color);
        });};
        art?.addEventListener('load',syncAccent);
        if(art?.complete)queueMicrotask(syncAccent);
        tile.append(heading,poster,el('span','book-title',lead?.name||'No matching titles'));
        pair.append(tile);
      }
      return pair;
    },
    coverWindowLayout(pool,key) {
      const surface=this.body;
      const {frame,feature,setTitle}=this.createWindowSurface(key);
      frame.classList.add('cover-window');
      const viewport=el('div','cover-window-viewport');
      const size=5;
      const clock=layoutClock('cover-window:'+key);
      const covers=adjacentCovers(feature,pool.length,position=>this.card(pool[position]));
      let index=visibleMountPosition(clock,pool.length,surface),shownPage=-1,timer,visible=false,list,pageMotion;
      const warmNeighborhood=(background=false)=>{
        if(!background)covers.warm(index);
        warmRotation(pool,rotationSnapshot(clock,pool.length).position,1,background,true);
      };
      const schedule=(retry=false)=>{
        clearTimeout(timer);
        if(!visible||pool.length<2||clock.detailPause)return;
        timer=setTimeout(()=>{
          if(!frame.isConnected){observer.disconnect();return;}
          if(document.hidden||this.body!==surface||this.navigationTransition||this.sharedFlight||pageMotion){schedule(true);return;}
          if(rotationTime()<clock.nextAt){schedule();return;}
          const {position}=advanceRotationClock(clock,pool.length);
          if(position!==index)show(position);
          markRotationVisible(clock,index,pool.length,false,pool[index]);
          schedule();
        },retry?250:Math.max(16,clock.nextAt-rotationTime()));
      };
      frame.append(viewport);
      const show=(position,manual=false,animate=true)=>{
        if(pageMotion)return;
        const changed=position!==index||shownPage<0;
        index=position;
        if(manual)markRotationVisible(clock,index,pool.length,true,pool[index]);
        const page=Math.floor(index/size);
        if(page!==shownPage){
          shownPage=page;
          const start=page*size;
          const outgoing=list;
          list=el('div','shared-window-list cover-window-list');
          list.setAttribute('role','group');
          list.setAttribute('aria-label','Titles in this feed');
          list.replaceChildren(...pool.slice(start,start+size).map((id,offset)=>{
            const choice=this.windowTitleChoice(titles[id],titles[id].name,()=>{
              show(start+offset,true);schedule();
            });
            return el('div','shared-window-row',choice);
          }));
          viewport.append(list);
          if(outgoing&&animate)pageMotion=transitionWindowRows(outgoing,list,()=>{
            pageMotion=null;
            if(visible){markRotationVisible(clock,index,pool.length,false,pool[index]);schedule();}
          });
          else outgoing?.remove();
        }
        for(const [offset,row] of [...list.children].entries()){
          row.firstElementChild.setAttribute('aria-pressed',String(page*size+offset===index));
        }
        if(changed)setTitle(pool[index],animate,covers.take(index));
        if(visible)covers.warm(index);
        if(manual)this.writeHistory();
      };
      show(index);
      addWindowArrows(viewport,pool.length,direction=>{
        if(pageMotion)return;
        show((index+direction+pool.length)%pool.length,true);
        schedule();
      });
      warmNeighborhood();
      bindLayoutClock(frame,clock,{pause:()=>{clearTimeout(timer);timer=null;},resume:()=>schedule(),capture:()=>index});
      const stopApproach=watchLayoutApproach(frame,surface,()=>{
        if(visible||pageMotion||this.navigationTransition)return;
        warmNeighborhood();
        const position=advanceRotationClock(clock,pool.length).position;
        if(position===index)return;
        prepareCatchUp(covers,position,()=>{
          if(!frame.isConnected||visible||pageMotion||this.navigationTransition||position!==advanceRotationClock(clock,pool.length).position||!outsideSurface(frame,surface))return;
          show(position,false,false);
          warmNeighborhood();
        });
      },{clock});
      const observer=new IntersectionObserver(([entry])=>{
        if(!frame.isConnected){clearTimeout(timer);stopApproach();observer.disconnect();return;}
        const inView=entry.isIntersecting;
        if(visible===inView)return;
        if(inView&&!this.navigationTransition)syncPosition();
        visible=inView;
        if(visible){
          rememberVisibleFrame(surface,frame,syncPosition);
          markRotationVisible(clock,index,pool.length,false,pool[index]);
          warmNeighborhood();
        }
        schedule();
      });
      const syncPosition=()=>{
        if(pageMotion)return;
        const {position}=advanceRotationClock(clock,pool.length);
        if(position!==index)show(position,false,false);
      };
      rememberVisibleFrame(surface,frame,syncPosition,warmNeighborhood);
      observer.observe(frame);
      return frame;
    },
    showcaseLayoutRow(pool,key) {
      const surface=this.body;
      const carousel=el('div','feed-showcase'),viewport=el('div','feed-showcase-viewport');
      const pageCount=pool.length;
      const fill=el('span','feed-showcase-progress-fill');
      const progress=el('div','feed-showcase-progress',fill);
      progress.setAttribute('aria-hidden','true');
      const backdrop=el('div','feed-showcase-backdrop');backdrop.setAttribute('aria-hidden','true');
      carousel.dataset.rail=key;
      carousel.setAttribute('aria-label','Detail View');
      const clock=layoutClock('showcase:'+key);
      let index=visibleMountPosition(clock,pageCount,surface),nextAt=rotationTime()+rotationSnapshot(clock,pageCount).remaining;
      let visible=false,timer,progressMotion,motion,touch,openAfterTurn=false;
      const restart=()=>{markRotationVisible(clock,index,pageCount,true,pool[index]);nextAt=clock.nextAt;};
      const getSlide=position=>{
        const id=pool[position],title=titles[id];
        const cover=this.card(id);cover.classList.add('feed-showcase-cover');
        cover.querySelector('.book-title')?.remove();
        const fields=[title.year,title.status&&title.status!=='unknown'&&pretty(title.status.replace(/[_-]+/g,' ')),title.chapters&&title.chapters+' chapters'].filter(Boolean);
        const meta=el('div','feed-showcase-copy',[el('strong','feed-showcase-title',title.name)]);
        if(title.creator)meta.append(el('span','feed-showcase-creator',title.creator));
        if(fields.length)meta.append(el('span','feed-showcase-publication',el('span','',fields.join(' · '))));
        const slide=el('article','feed-showcase-slide',el('div','feed-showcase-identity',[cover,meta]));
        const artwork=cover.querySelector('img');
        const syncArtwork=()=>{
          const src=artwork?.currentSrc;
          if(!src||!artwork.naturalWidth)return;
          const isCurrent=()=>slide.isConnected&&!slide.matches('.is-leaving,.is-cover-ahead')&&artwork.currentSrc===src;
          if(!isCurrent())return;
          if(backdrop.lastElementChild?.dataset.src===src)return;
          swapFeedArtwork(backdrop,src,{animate:slide.dataset.instantArtwork!=='true'});
          void prepareCoverAccent(artwork,id).then(color=>{
            if(color&&isCurrent())carousel.style.setProperty('--showcase-accent',color);
          });
        };
        artwork?.addEventListener('load',syncArtwork);
        slide.addEventListener('showcaseactivate',syncArtwork);
        if(artwork?.complete)queueMicrotask(syncArtwork);
        const item=this.runtime?.catalog?.find(entry=>Number(entry.id)===Number(id));
        if(item&&window.AeonDetailInsights&&this.runtime.fanResponseScore&&this.runtime.fanResponseTiers){
          const insight=window.AeonDetailInsights.build(item,Date.now(),{
            history:this.runtime.history?.[id],score:this.runtime.fanResponseScore(item),levels:this.runtime.fanResponseTiers
          });
          if(insight.eligible){
            const card=el('section','feed-showcase-insight');
            window.AeonDetailInsights.render(card,{...insight,original:''});
            slide.append(card);
          }
        }
        slide.addEventListener('click',event=>{
          if(event.defaultPrevented||event.target.closest('button,a,details'))return;
          cover.click();
        });
        return slide;
      };
      const covers=adjacentCovers(viewport,pageCount,getSlide);
      const warmNeighborhood=(background=false)=>{
        if(!background)covers.warm(index);
        warmRotation(pool,rotationSnapshot(clock,pageCount).position,1,background,true);
      };
      const fitSlide=()=>{
        const slide=viewport.querySelector('.feed-showcase-slide:not(.is-leaving,.is-cover-ahead)');
        const title=slide?.querySelector('.feed-showcase-title');
        if(title?.clientWidth){
          title.style.removeProperty('font-size');
          const base=parseFloat(getComputedStyle(title).fontSize);
          title.style.whiteSpace='nowrap';
          const range=document.createRange();
          range.selectNodeContents(title);
          const width=range.getBoundingClientRect().width;
          title.style.removeProperty('white-space');
          const maxSize=Math.min(26,base*1.16);
          if(width>0&&width<title.clientWidth-1){
            const size=Math.min(maxSize,base*(title.clientWidth-1)/width);
            if(size>base+.25)title.style.fontSize=size+'px';
          }else{
            title.style.webkitLineClamp='unset';
            const lines=()=>[...range.getClientRects()].filter(rect=>rect.width>0);
            const wrapped=lines();
            if(wrapped.length===2||wrapped.length===3){
              const widest=Math.max(...wrapped.map(rect=>rect.width));
              const candidate=Math.min(maxSize,base*(title.clientWidth-1)/widest);
              for(let size=candidate;size>base+.25;size-=1){
                title.style.fontSize=size+'px';
                if(lines().length<=wrapped.length)break;
                title.style.removeProperty('font-size');
              }
            }
            title.style.removeProperty('-webkit-line-clamp');
          }
        }
        const pill=slide?.querySelector('.feed-showcase-publication');
        const text=pill?.firstElementChild;
        if(!text||!pill.clientWidth)return;
        text.style.removeProperty('font-size');
        const style=getComputedStyle(pill);
        const available=pill.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
        const required=text.getBoundingClientRect().width;
        if(available>0&&required>available)text.style.fontSize=(parseFloat(style.fontSize)*available/required)+'px';
      };
      const canRotate=()=>visible&&!document.hidden&&carousel.isConnected&&
        this.body===surface&&!this.navigationTransition&&!this.sharedFlight&&!clock.detailPause;
      const stopCountdown=()=>{
        clearTimeout(timer);
        progressMotion?.cancel();progressMotion=null;
      };
      const schedule=(retry=false)=>{
        stopCountdown();
        if(!visible||pageCount<2||motion||clock.detailPause)return;
        const duration=Math.max(0,nextAt-rotationTime());
        if(!retry&&canRotate()&&duration)progressMotion=animateOwned(fill,[{transform:'scaleX('+(1-duration/clock.interval)+')'},{transform:'scaleX(1)'}],{duration,easing:'linear',fill:'forwards'});
        timer=setTimeout(()=>{
          if(!carousel.isConnected){stopCountdown();visibility.disconnect();return;}
          if(!canRotate()){schedule(true);return;}
          if(rotationTime()<nextAt){schedule();return;}
          const {position}=advanceRotationClock(clock,pageCount);
          nextAt=clock.nextAt;
          if(position!==index)moveTo(position,1,true,false);
          else schedule();
        },retry?(this.navigationTransition?180:clock.interval):duration);
      };
      const moveTo=(target,direction,animate=true,resetClock=true)=>{
        if(target===index||motion)return;
        stopCountdown();
        const old=viewport.querySelector('.feed-showcase-slide:not(.is-leaving,.is-cover-ahead)');
        const height=animate?viewport.getBoundingClientRect().height:0;
        if(height)viewport.style.height=height+'px';
        index=target;
        const next=covers.take(index);
        if(!animate)next.dataset.instantArtwork='true';
        old.inert=true;old.classList.add('is-leaving');viewport.append(next);fitSlide();
        if(!animate){
          old.remove();next.dispatchEvent(new Event('showcaseactivate'));return;
        }
        viewport.classList.add('is-moving');
        const targetHeight=next.getBoundingClientRect().height,turnClock={start:null};
        const timing={duration:320,easing:DETAIL_EASING,fill:'both'};
        const heightMotion=Math.abs(height-targetHeight)>1
          ? animateOwned(viewport,[{height:height+'px'},{height:targetHeight+'px'}],timing,turnClock)
          : null;
        const slideDistance=22*direction;
        const outgoing=animateOwned(old,[{opacity:1,transform:'translateX(0)'},{opacity:0,transform:'translateX('+(-slideDistance)+'px)'}],timing,turnClock);
        const incoming=motion=animateOwned(next,[{opacity:0,transform:'translateX('+slideDistance+'px)'},{opacity:1,transform:'translateX(0)'}],timing,turnClock);
        requestAnimationFrame(()=>next.dispatchEvent(new Event('showcaseactivate')));
        incoming.onfinish=()=>{
          old.remove();outgoing.cancel();incoming.cancel();heightMotion?.cancel();
          viewport.style.removeProperty('height');viewport.classList.remove('is-moving');
          motion=null;if(resetClock)restart();schedule();
          if(openAfterTurn){
            openAfterTurn=false;
            if(carousel.isConnected&&this.body===surface)next.querySelector('.cover-card')?.click();
          }
          if(visible&&carousel.isConnected)requestAnimationFrame(()=>{
            if(visible&&!motion&&carousel.isConnected)warmNeighborhood();
          });
        };
      };
      const move=direction=>moveTo((index+direction+pageCount)%pageCount,direction);
      const arrow=(label,direction,symbol)=>{
        const control=button('',()=>move(direction),'feed-showcase-arrow',symbol);
        control.setAttribute('aria-label',label);control.hidden=pageCount<2;return control;
      };
      const arrows=el('div','feed-showcase-arrows',[arrow('Previous title',-1,'ChevronLeft'),arrow('Next title',1,'ChevronRight')]);
      carousel.addEventListener('touchstart',event=>{
        const point=event.touches[0];
        touch=event.touches.length===1?{
          x:point.clientX,y:point.clientY,at:performance.now(),duringTurn:Boolean(motion),
          onCard:viewport.contains(event.target)&&!event.target.closest('details,a,button:not(.cover-card)')
        }:null;
      },{passive:true});
      carousel.addEventListener('touchend',event=>{
        if(!touch)return;
        const gesture=touch;touch=null;
        const point=event.changedTouches[0],dx=point.clientX-gesture.x,dy=point.clientY-gesture.y;
        if(Math.abs(dx)>36&&Math.abs(dx)>Math.abs(dy)*1.3){
          if(event.cancelable)event.preventDefault();
          move(dx<0?1:-1);
          return;
        }
        if(!event.cancelable||!gesture.onCard||this.selection||!(motion||gesture.duringTurn)||
          Math.hypot(dx,dy)>12||performance.now()-gesture.at>300)return;
        event.preventDefault();
        if(motion)openAfterTurn=true;
        else viewport.querySelector('.feed-showcase-slide:not(.is-leaving,.is-cover-ahead) .cover-card')?.click();
      },{passive:false});
      carousel.addEventListener('touchcancel',()=>{touch=null;},{passive:true});
      viewport.addEventListener('click',event=>{
        if(!motion||event.target.closest('details,a,button:not(.cover-card)'))return;
        event.preventDefault();
        event.stopImmediatePropagation();
        openAfterTurn=true;
      },true);
      carousel.addEventListener('toggle',event=>{
        if(event.target.matches('.feed-showcase-slide:not(.is-leaving,.is-cover-ahead) details')){
          restart();schedule();
        }
      },true);
      viewport.append(getSlide(index));
      carousel.append(backdrop,viewport,arrows);
      if(pageCount>1)carousel.append(progress);
      warmNeighborhood();
      let fitWidth=0;
      const resize=new ResizeObserver(([entry])=>{
        const width=entry.contentRect.width;
        if(!width||width===fitWidth)return;
        fitWidth=width;fitSlide();
      });
      const catchUp=()=>{
        if(clock.detailPause||visible||motion||this.navigationTransition||pageCount<2||!outsideSurface(carousel,surface))return;
        warmNeighborhood();
        if(rotationTime()>=nextAt){
          const target=advanceRotationClock(clock,pageCount).position,deadline=clock.nextAt;
          nextAt=clock.nextAt;
          if(target===index)return;
          prepareCatchUp(covers,target,()=>{
            if(!carousel.isConnected||visible||motion||this.navigationTransition||clock.nextAt!==deadline||!outsideSurface(carousel,surface))return;
            nextAt=clock.nextAt;
            moveTo(target,1,false);
          });
        }
      };
      bindLayoutClock(carousel,clock,{pause:stopCountdown,resume:()=>{nextAt=clock.nextAt;schedule();},capture:()=>index});
      const stopApproach=watchLayoutApproach(carousel,surface,catchUp,{clock});
      const visibility=new IntersectionObserver(([entry])=>{
        if(!carousel.isConnected){resize.disconnect();stopApproach();visibility.disconnect();stopCountdown();return;}
        const inView=entry.isIntersecting;
        if(visible!==inView){
          if(inView){
            if(!this.navigationTransition)syncPosition();
            rememberVisibleFrame(surface,carousel,syncPosition);
            markRotationVisible(clock,index,pageCount,false,pool[index]);
            nextAt=clock.nextAt;
          }
          visible=inView;if(visible&&!this.navigationTransition)warmNeighborhood();schedule();
        }
      });
      const syncPosition=()=>{
        if(motion)return;
        const {position}=advanceRotationClock(clock,pageCount);
        nextAt=clock.nextAt;
        if(position!==index)moveTo(position,1,false);
      };
      rememberVisibleFrame(surface,carousel,syncPosition,warmNeighborhood);
      resize.observe(viewport);
      visibility.observe(carousel);
      return carousel;
    },
    coverFanLayout(ids,key) {
      const surface=this.body;
      const panel=el('div','cover-spotlight');
      panel.dataset.rail=key;
      const backdrop=el('div','feed-showcase-backdrop');
      backdrop.setAttribute('aria-hidden','true');
      const stage=el('div','cover-spotlight-stage');
      const caption=el('div','book-title cover-spotlight-caption');
      const fill=el('span','feed-showcase-progress-fill');
      const progress=el('div','feed-showcase-progress',fill);
      progress.setAttribute('aria-hidden','true');
      panel.append(backdrop,stage,caption);
      if(ids.length>1)panel.append(progress);
      const clock=layoutClock('cover-fan:'+key);
      let index=visibleMountPosition(clock,ids.length,surface),lead,timer,progressMotion,waitingCover,waitingCoverTimer,visible=false,moving=false,openAfterTurn=false,swipedAt=-Infinity,touch;
      let artworkTimer=null;
      const at=offset=>ids[((index+offset)%ids.length+ids.length)%ids.length];
      const warmBeyond=(background=false)=>{
        warmRotation(ids,rotationSnapshot(clock,ids.length).position,1,background,true);
      };
      const usable=()=>panel.isConnected&&visible&&!document.hidden&&this.body===surface&&!this.navigationTransition&&!this.sharedFlight&&!clock.detailPause;
      const pose=slot=>({
        transform:'translateX(calc(-50% + '+slot+' * (100% + 4px)))',
        opacity:Math.abs(slot)>1?0:slot===0?1:.9,
        filter:slot===0?'brightness(1) saturate(1) blur(0px)':'brightness(.87) saturate(.93) blur(.65px)'
      });
      const syncArtwork=card=>{
        if(card!==lead||moving||artworkTimer!==null||!panel.isConnected)return;
        const img=card.querySelector('img'),src=img?.currentSrc;
        if(!img?.naturalWidth||!src||backdrop.lastElementChild?.dataset.src===src)return;
        swapFeedArtwork(backdrop,src,{className:'cover-fan-art',animate:!surface.hidden&&!this.navigationTransition});
        void prepareCoverAccent(img,Number(card.dataset.titleId)).then(color=>{
          if(color&&card===lead&&!moving&&artworkTimer===null)panel.style.setProperty('--showcase-accent',color);
        });
      };
      const makeCard=slot=>{
        const id=at(slot),card=this.card(id),name=card.querySelector('.book-title');
        name?.remove();
        card.dataset.spotlightSlot=slot;
        card.inert=Math.abs(slot)>1;
        Object.assign(card.style,pose(slot));
        card.querySelector('img')?.addEventListener('load',()=>syncArtwork(card));
        card.onclick=()=>{
          if(moving){openAfterTurn=true;return;}
          const side=Number(card.dataset.spotlightSlot);
          if(side&&!this.selection)turn(Math.sign(side));
          else this.openCard(id,card);
        };
        return card;
      };
      const draw=()=>{
        clearTimeout(artworkTimer);
        artworkTimer=null;
        const cards=(ids.length>1?[-1,0,1]:[0]).map(makeCard);
        stage.replaceChildren(...cards);
        lead=cards.find(card=>card.dataset.spotlightSlot==='0');
        caption.textContent=titles[at(0)].name;
        queueMicrotask(()=>syncArtwork(lead));
      };
      const schedule=()=>{
        clearTimeout(timer);
        progressMotion?.cancel();
        if(!visible||moving||ids.length<2||clock.detailPause)return;
        if(!usable()){timer=setTimeout(schedule,180);return;}
        const remaining=Math.max(16,clock.nextAt-rotationTime());
        progressMotion=animateOwned(fill,[
          {transform:'scaleX('+Math.max(0,1-remaining/clock.interval)+')'},
          {transform:'scaleX(1)'}
        ],{duration:remaining,easing:'linear',fill:'forwards'});
        const advance=()=>{
          if(!panel.isConnected){observer.disconnect();return;}
          if(!visible||moving)return;
          if(!usable()){timer=setTimeout(advance,180);return;}
          if(rotationTime()<clock.nextAt){schedule();return;}
          const {position}=advanceRotationClock(clock,ids.length);
          if(position===(index+1)%ids.length){turn(1,false);return;}
          if(position!==index){index=position;draw();}
          schedule();
        };
        timer=setTimeout(advance,remaining);
      };
      const turn=(direction,manual=true)=>{
        if(moving||waitingCover||ids.length<2)return;
        const nextLead=stage.querySelector('[data-spotlight-slot="'+direction+'"]');
        const image=nextLead?.querySelector('img');
        if(image&&!image.naturalWidth){
          const pending={image,direction};
          waitingCover=pending;
          const ready=()=>{
            if(waitingCover!==pending||!image.naturalWidth)return;
            clearTimeout(waitingCoverTimer);image.removeEventListener('load',ready);waitingCover=null;
            if(this.navigationTransition||!visible){schedule();return;}
            if(!manual&&rotationSnapshot(clock,ids.length).position!==(index+direction+ids.length)%ids.length){syncPosition();schedule();return;}
            turn(direction,manual);
          };
          pending.ready=ready;
          image.addEventListener('load',ready);
          waitingCoverTimer=setTimeout(()=>{
            if(waitingCover!==pending)return;
            image.removeEventListener('load',ready);waitingCover=null;
            if(visible&&!clock.detailPause){syncPosition();schedule();}
          },12000);
          return;
        }
        moving=true;
        clearTimeout(artworkTimer);
        artworkTimer=null;
        clearTimeout(timer);
        progressMotion?.cancel();
        stage.classList.add('is-moving');
        const move=()=>{
          if(!panel.isConnected)return;
          stage.append(makeCard(direction*2));
          index=(index+direction+ids.length)%ids.length;
          warmBeyond();
          const motionClock={start:null};
          const motions=[...stage.children].map(card=>{
            const from=Number(card.dataset.spotlightSlot),to=from-direction;
            card.dataset.spotlightSlot=to;
            card.inert=Math.abs(to)>1;
            const end=pose(to);
            const motion=animateOwned(card,[pose(from),end],{duration:460,easing:DETAIL_EASING,fill:'both'},motionClock);
            Object.assign(card.style,end);
            return motion;
          });
          lead=nextLead;
          const titleMotion=animateOwned(caption,[{opacity:1},{opacity:.65}],{duration:160,easing:'ease-out',fill:'both'},motionClock);
          titleMotion.onfinish=()=>{
            caption.textContent=titles[at(0)].name;
            titleMotion.cancel();
            const reveal=animateOwned(caption,[{opacity:.65},{opacity:1}],{duration:140,easing:DETAIL_EASING});
            reveal.onfinish=()=>reveal.cancel();
          };
          void Promise.allSettled(motions.map(motion=>motion.finished)).then(()=>{
            for(const card of [...stage.children])if(card.inert)card.remove();
            for(const motion of motions)motion.cancel();
            stage.classList.remove('is-moving');
            moving=false;
            artworkTimer=setTimeout(()=>{
              artworkTimer=null;
              syncArtwork(lead);
            },120);
            markRotationVisible(clock,index,ids.length,manual,at(0));
            schedule();
            if(openAfterTurn){
              openAfterTurn=false;
              if(usable())this.openCard(at(0),lead);
            }
          });
        };
        move();
      };
      if(ids.length>1){
        const arrows=el('div','feed-showcase-arrows cover-spotlight-arrows');
        for(const [direction,name,symbol] of [[-1,'Previous cover','ChevronLeft'],[1,'Next cover','ChevronRight']]){
          const control=button('',()=>turn(direction),'feed-showcase-arrow',symbol);
          control.setAttribute('aria-label',name);
          arrows.append(control);
        }
        panel.append(arrows);
      }
      draw();
      warmBeyond();
      bindLayoutClock(panel,clock,{pause:()=>{clearTimeout(timer);timer=null;progressMotion?.cancel();progressMotion=null;},resume:()=>schedule(),capture:()=>index});
      const stopApproach=watchLayoutApproach(panel,surface,()=>{
        if(visible||moving||this.navigationTransition)return;
        warmBeyond();
        const position=advanceRotationClock(clock,ids.length).position;
        if(position!==index){index=position;draw();}
      },{clock});
      stage.addEventListener('touchstart',event=>{
        const point=event.touches[0];
        touch=event.touches.length===1?{x:point.clientX,y:point.clientY,at:performance.now(),moving}:null;
      },{passive:true});
      stage.addEventListener('touchcancel',()=>{touch=null;},{passive:true});
      stage.addEventListener('touchend',event=>{
        if(!touch)return;
        const gesture=touch;
        touch=null;
        const point=event.changedTouches[0],dx=point.clientX-gesture.x,dy=point.clientY-gesture.y;
        if(Math.abs(dx)>=34&&Math.abs(dx)>Math.abs(dy)*1.3){
          if(event.cancelable)event.preventDefault();
          swipedAt=performance.now();
          turn(dx<0?1:-1);
          return;
        }
        if(!event.cancelable||this.selection||Math.hypot(dx,dy)>=12||performance.now()-gesture.at>=300||
          !(moving||gesture.moving||gesture.at-swipedAt<750))return;
        const bounds=stage.getBoundingClientRect();
        if(point.clientX<bounds.left+bounds.width*.25||point.clientX>bounds.right-bounds.width*.25)return;
        event.preventDefault();
        if(moving)openAfterTurn=true;
        else if(usable())this.openCard(at(0),lead);
      },{passive:false});
      const observer=new IntersectionObserver(([entry])=>{
        if(!panel.isConnected){clearTimeout(timer);clearTimeout(waitingCoverTimer);if(waitingCover)waitingCover.image.removeEventListener('load',waitingCover.ready);waitingCover=null;progressMotion?.cancel();stopApproach();observer.disconnect();return;}
        const inView=entry.isIntersecting;
        if(visible!==inView){
          if(inView){
            if(!this.navigationTransition)syncPosition();
            rememberVisibleFrame(surface,panel,syncPosition);
            markRotationVisible(clock,index,ids.length,false,at(0));
          }
          visible=inView;
        }
        schedule();
      });
      const syncPosition=()=>{
        if(moving)return;
        if(waitingCover){clearTimeout(waitingCoverTimer);waitingCover.image.removeEventListener('load',waitingCover.ready);waitingCover=null;}
        const {position}=advanceRotationClock(clock,ids.length);
        if(position!==index){index=position;draw();}
      };
      rememberVisibleFrame(surface,panel,syncPosition,warmBeyond);
      observer.observe(panel);
      return panel;
    },
    reorderControls(row,list,commit,label,{numbered=false}={}) {
      let dragging=null;
      const updatePositions=()=>Array.from(list.children,(node,index)=>{
        const field=node.querySelector('.reorder-position');
        if(field)field.value=String(index+1);
      });
      const saveOrder=()=>commit([...list.children].map(node=>node.dataset.orderId));
      const shift=(target)=>{
        if(!target||target===row)return;
        const nodes=[...list.children],from=nodes.indexOf(row),to=nodes.indexOf(target);
        const before=new Map(nodes.map(node=>[node,node.getBoundingClientRect().top]));
        for(const node of nodes)node.layoutMove?.cancel();
        list.insertBefore(row,from<to?target.nextSibling:target);
        if(numbered)updatePositions();
        if(numbered&&dragging)dragging.changed=true;
        else saveOrder();
        for(const node of nodes){if(dragging&&node===row)continue;const dy=before.get(node)-node.getBoundingClientRect().top;if(!dy)continue;const motion=node.layoutMove=animateOwned(node,[{transform:`translateY(${dy}px)`},{transform:'translateY(0)'}],{duration:200,easing:DETAIL_EASING});motion.onfinish=()=>{motion.cancel();if(node.layoutMove===motion)node.layoutMove=null;};}
      };
      const handle=button('',()=>{},'layout-drag','GripVertical');if(!window.AEON_ICONS.GripVertical)handle.textContent='⋮⋮';handle.setAttribute('aria-label','Drag '+label);handle.title='Drag to reorder';
      const updateDrag=()=>{
        if(!dragging||!row.isConnected){stop();return;}
        const surface=list.closest('.surface'),surfaceBounds=surface.getBoundingClientRect(),bounds={top:surfaceBounds.top,bottom:Math.min(surfaceBounds.bottom,this.nav.getBoundingClientRect().top)},phone=this.phone.getBoundingClientRect();
        const top=Math.max(bounds.top,Math.min(dragging.y-dragging.offset,bounds.bottom-dragging.height));
        dragging.ghost.style.transform=`translateY(${top-phone.top-dragging.origin}px)`;
        const middle=top+dragging.height/2;
        const others=[...list.children].filter(n=>n!==row);
        // Use layout positions, not the other rows' in-progress visual transforms.
        const target=others.find(n=>middle<n.offsetTop+list.getBoundingClientRect().top+n.offsetHeight/2);
        const current=[...list.children].indexOf(row),desired=target?[...list.children].indexOf(target):list.children.length;
        if(target&&desired<current)shift(target);else if(target&&desired>current+1)shift(target.previousElementSibling);else if(!target&&row!==list.lastElementChild)shift(list.lastElementChild);
        if(dragging.y<bounds.top+48)surface.scrollTop-=Math.min(14,(bounds.top+48-dragging.y)/3);
        else if(dragging.y>bounds.bottom-100)surface.scrollTop+=Math.min(14,(dragging.y-(bounds.bottom-100))/3);
        dragging.frame=requestAnimationFrame(updateDrag);
      };
      const stop=()=>{
        if(!dragging)return;const state=dragging;dragging=null;cancelAnimationFrame(state.frame);
        window.removeEventListener('pointermove',movePointer);window.removeEventListener('pointerup',stop);window.removeEventListener('pointercancel',stop);
        if(this.phone.hasPointerCapture(state.pointer))this.phone.releasePointerCapture(state.pointer);
        row.classList.remove('is-drag-placeholder');
        const phone=this.phone.getBoundingClientRect(),target=row.getBoundingClientRect(),current=state.ghost.getBoundingClientRect();
        const motion=animateOwned(state.ghost,[{transform:`translateY(${current.top-phone.top-state.origin}px)`},{transform:`translateY(${target.top-phone.top-state.origin}px)`}],{duration:180,easing:DETAIL_EASING,fill:'both'});
        row.style.opacity='0';motion.onfinish=()=>{state.ghost.remove();row.style.opacity='';motion.cancel();};
        if(state.changed)saveOrder();
      };
      handle.onpointerdown=event=>{
        if(event.button!==0||dragging)return;event.preventDefault();this.phone.setPointerCapture(event.pointerId);window.addEventListener('pointermove',movePointer);window.addEventListener('pointerup',stop);window.addEventListener('pointercancel',stop);
        row.layoutMove?.cancel();const rect=row.getBoundingClientRect(),phone=this.phone.getBoundingClientRect(),ghost=row.cloneNode(true);
        ghost.removeAttribute('data-order-id');ghost.classList.add('layout-drag-ghost');ghost.setAttribute('aria-hidden','true');ghost.style.cssText=`position:absolute;top:${rect.top-phone.top}px;left:${rect.left-phone.left}px;width:${rect.width}px;height:${rect.height}px;pointer-events:none;z-index:32;`;
        this.phone.append(ghost);row.classList.add('is-drag-placeholder');dragging={ghost,pointer:event.pointerId,origin:rect.top-phone.top,offset:event.clientY-rect.top,height:rect.height,y:event.clientY,frame:0};dragging.frame=requestAnimationFrame(updateDrag);
      };
      const movePointer=event=>{if(dragging&&event.pointerId===dragging.pointer)dragging.y=event.clientY;};
      handle.onpointerup=handle.onpointercancel=stop;
      row.prepend(handle);
      if(numbered){
        const field=el('input','reorder-position');
        field.type='text';field.inputMode='numeric';
        field.setAttribute('aria-label','Position of '+label);
        field.value=String(list.children.length);
        field.onfocus=()=>field.select();
        field.onblur=()=>{
          const value=field.value.trim(),position=Number(value);
          if(/^\d+$/.test(value)&&Number.isSafeInteger(position)){
            const target=list.children[Math.min(list.children.length,Math.max(1,position))-1];
            shift(target);
          }
          updatePositions();
        };
        field.onkeydown=event=>{
          if(event.key==='Escape')updatePositions();
          if(event.key==='Enter'||event.key==='Escape'){event.preventDefault();field.blur();}
        };
        row.append(field);
        return;
      }
    },
    customizePage() {
      const page=PAGES.includes(this.route.customPage)?this.route.customPage:'home';
      this.heading('Customize '+pretty(page),button('Done',()=>this.back(),'small-btn'));
      const tabs=el('div','chips layout-page-tabs');for(const target of PAGES){const tab=button(pretty(target),()=>{if(target===page)return;this.route.customPage=target;this.route.y=0;this.renderBody();this.writeHistory();},target===page?'active':'');tab.setAttribute('aria-pressed',String(target===page));tabs.append(tab);}this.body.append(tabs);
      const sections=this.layouts.sections.filter(section=>this.sectionFitsPage(section,page));
      const arrange=el('section','layout-arrangement');arrange.append(el('div','section-title',[el('h4','','On this page'),button('Add to page',()=>this.go({type:'layout-add',customPage:page}),'small-btn layout-add-action','Plus')]));
      const list=el('div','layout-order-list');
      const rebuild=()=>{this.capture();this.renderBody();};
      for(const id of this.layouts.order[page]){
        const section=sections.find(s=>s.id===id),name=section?.name;if(!name)continue;
        const row=el('div','layout-order-row');row.dataset.orderId=id;
        const title=button('',()=>this.go({type:'layout-edit',customPage:page,layoutId:id}),'layout-section-label');
        const style=section.rowDesign==='shared-window'?'Feed List':section.type==='group'?'Grouped feeds':ROW_DESIGNS.find(([id])=>id===section.rowDesign)?.[1]||'Cover row';
        const names=section.feedIds.map(feedId=>this.layoutFeed(feedId)?.name).filter(Boolean);
        const detail=names.length===1&&names[0]!==name?names[0]:names.length>1?names.length+' feeds':'';
        title.setAttribute('aria-label','Edit section '+name);
        title.append(el('strong','',name),el('small','',[style,detail].filter(Boolean).join(' · ')),icon('ChevronRight'));
        row.append(title);
        const remove=button('',()=>{this.layouts.order[page]=this.layouts.order[page].filter(x=>x!==id);this.saveLayouts();rebuild();},'layout-remove','X');remove.setAttribute('aria-label','Remove '+name+' from '+pretty(page));row.append(remove);list.append(row);
        this.reorderControls(row,list,ids=>{this.layouts.order[page]=ids;this.saveLayouts();},name);
      }
      if(!list.children.length)arrange.append(el('p','summary','No sections added yet.'));
      arrange.append(list);this.body.append(arrange);
      this.body.append(button('Export layout',()=>this.openLayoutTransfer('export',page),'small-btn layout-export'));
    },
    layoutAddPage() {
      const page=this.route.customPage||'home';
      this.heading('Add to '+pretty(page),button('New section',()=>this.go({type:'layout-edit',customPage:page}),'small-btn','Plus'));
      const browser=this.layoutSourceBrowser(feed=>{
        const conflict=this.conflictingFeed(page,[feed.id]);
        if(conflict){this.toast(feed.name+' is already on '+pretty(page)+'.');return;}
        this.go({
          type:'layout-edit',customPage:page,layoutPersonal:!feeds[feed.id],
          layoutDraft:{id:'section-'+navigationKey(),name:feed.name,type:'row',feedIds:[feed.id]},layoutPlacements:[page]
        });
      },{manage:true,personal:page==='library'});
      this.body.append(browser.wrapper);
    },
    exportDiscoveryLayout(pages,includeSaved) {
      const sections=this.layouts.sections.filter(section=>pages.some(page=>this.layouts.order[page].includes(section.id)));
      const ids=new Set(sections.flatMap(section=>section.feedIds));
      if(includeSaved){
        for(const id of Object.keys(this.feedOverrides))if(feeds[id])ids.add(id);
        for(const feed of this.runtime?.feeds||[])if(feed.kind==='custom')ids.add(feed.id);
      }
      const definitions=Object.fromEntries([...ids].flatMap(id=>{
        const definition=this.feedOverrides[id]||window.AEON_NAV_RULES.feeds[id]||this.runtime?.feeds.find(feed=>feed.id===id);
        return definition?[ [id,definition] ]:[];
      }));
      const sectionIds=new Set(sections.map(section=>section.id));
      const payload={
        format:'aeon-discovery-layout',version:1,
        sections,order:Object.fromEntries(pages.map(page=>[page,this.layouts.order[page].filter(id=>sectionIds.has(id))])),
        feedWindowAuto:sections.filter(section=>section.rowDesign==='shared-window'&&this.sharedWindowAuto.has('layout:'+section.id)).map(section=>section.id),
        feeds:definitions,folders:this.layouts.folders,feedFolders:this.layouts.feedFolders,deletedFeeds:this.layouts.deletedFeeds
      };
      const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)+'\n'],{type:'application/json'}));
      const link=el('a');link.href=url;link.download='aeon-layouts-and-feeds.json';
      document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    },
    openLayoutTransfer(mode,page='home') {
      const dialog=el('dialog','layout-delete-dialog layout-transfer-dialog');
      const heading=el('h3','',mode==='export'?'Export feeds and layouts':'Import feeds and layouts');
      heading.id='aeon-transfer-title';
      dialog.setAttribute('aria-labelledby',heading.id);
      const fields=el('div','layout-transfer-fields');
      const status=el('p','summary');status.setAttribute('role','status');
      const close=()=>dialog.close();
      dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      const run=button(mode==='export'?'Export JSON':'Import',()=>{},'small-btn');
      dialog.append(heading,fields,status,el('div','layout-delete-actions',[button('Cancel',close,'small-btn'),run]));
      if(mode==='export'){
        const options=PAGES.map(key=>{
          const check=el('input');check.type='checkbox';check.checked=key===page;
          fields.append(el('label','',[check,pretty(key)+' layout']));
          return {key,check};
        });
        const saved=el('input');saved.type='checkbox';
        fields.append(el('label','',[saved,'Saved feeds and My Lists']));
        run.onclick=()=>{
          const pages=options.filter(option=>option.check.checked).map(option=>option.key);
          if(!pages.length&&!saved.checked){status.textContent='Choose something to export.';return;}
          this.exportDiscoveryLayout(pages,saved.checked);close();
        };
      }else{
        const file=el('input');file.type='file';file.accept='.json,application/json';file.hidden=true;
        const filename=el('span','layout-transfer-filename','No file selected');
        const choose=button('Choose file',()=>file.click(),'small-btn','Import');
        const destinations=el('div','layout-transfer-destinations');
        destinations.setAttribute('role','group');destinations.setAttribute('aria-label','Save to');
        let destination='home';
        for(const [id,label] of [['home','Home'],['explore','Explore'],['library','Library'],['original','Original pages'],['saved','Saved feeds only']]){
          const option=button(label,()=>{
            destination=id;
            for(const control of destinations.children)control.setAttribute('aria-pressed',String(control===option));
          },'small-btn');
          option.setAttribute('aria-pressed',String(id===destination));
          destinations.append(option);
        }
        const review=el('ul','layout-transfer-review');
        fields.append(file,el('div','layout-transfer-file',[choose,filename]),el('strong','','Save to'),destinations,
          el('p','summary','My List sections go to Library when the selected page does not support them.'),review);
        let data=null;
        run.disabled=true;
        file.onchange=async()=>{
          const selected=file.files?.[0];data=null;run.disabled=true;review.replaceChildren();status.textContent='';
          filename.textContent=selected?.name||'No file selected';
          if(!selected)return;
          try{
            const parsed=JSON.parse(await selected.text());
            if(file.files?.[0]!==selected)return;
            const definitions=Array.isArray(parsed.feeds)?parsed.feeds:Object.values(parsed.feeds||{});
            if(!definitions.length)throw Error('This file contains no feeds.');
            if(definitions.some(feed=>!feed||typeof feed.id!=='string'||typeof feed.name!=='string'||!['logic','custom'].includes(feed.kind)||!feed.view))throw Error('This file contains an invalid feed.');
            const sections=Array.isArray(parsed.sections)?parsed.sections.filter(section=>section&&typeof section.id==='string'&&typeof section.name==='string'&&['row','group'].includes(section.type)&&Array.isArray(section.feedIds)):[];
            data={definitions,sections,order:parsed.order||{},auto:Array.isArray(parsed.feedWindowAuto)?parsed.feedWindowAuto:[]};
            for(const section of sections)review.append(el('li','',section.name+' · '+(ROW_DESIGNS.find(([id])=>id===section.rowDesign)?.[1]|| (section.rowDesign==='shared-window'?'Feed List':'Group'))));
            for(const feed of definitions)review.append(el('li','',feed.name));
            status.textContent=definitions.length+' feeds or lists · '+sections.length+' layout sections';
            run.disabled=false;
          }catch(error){status.textContent=error.message;}
        };
        run.onclick=()=>{
          if(!data||!this.runtime?.ready){status.textContent='Wait for the library to finish loading.';return;}
          try{this.importLayoutTransfer(data,destination);close();this.toast('Import complete');}
          catch(error){status.textContent=error.message;}
        };
      }
      this.phone.append(dialog);dialog.showModal();
    },
    importLayoutTransfer(data,destination,{restoreDefaults=false}={}) {
      const mapped=new Map();
      const plans=data.definitions.map(source=>{
        const id=restoreDefaults?source.id:'layout-feed-'+navigationKey();
        const definition={...source,id};
        const ids=this.runtime.queryFeed(definition,window.AEON_NAV_RULES.settings).items.map(title=>title.id);
        mapped.set(source.id,id);
        return {definition,ids};
      });
      for(const {definition,ids} of plans){
        if(definition.kind==='custom'){
          this.runtime.upsertFeed(definition);
          if(!this.layoutFeed(definition.id))window.AEON_NAV_DATA.collections.push({id:definition.id,name:definition.name,ids});
        }else{
          if(feeds[definition.id]){
            window.AEON_NAV_RULES.feeds[definition.id]=definition;
            this.feedMetadata(definition);
          }else this.registerLayoutFeed(definition);
          this.feedOverrides[definition.id]=definition;
          feeds[definition.id].ids=ids;
        }
      }
      localStorage.setItem('aeon-preview-feed-overrides',JSON.stringify(this.feedOverrides));
      const included=new Set(data.sections.flatMap(section=>section.feedIds));
      const sections=[...data.sections];
      if(!restoreDefaults)sections.push(...data.definitions.filter(feed=>!included.has(feed.id)).map(feed=>({name:feed.name,type:'row',rowDesign:'cover-window',feedIds:[feed.id]})));
      if(restoreDefaults){
        const preset=window.AEON_DISCOVERY_DEFAULTS;
        const restoredIds=new Set(plans.map(({definition})=>definition.id));
        this.layouts.deletedFeeds=this.layouts.deletedFeeds.filter(id=>!restoredIds.has(id));
        for(const folder of preset?.folders||[]){
          if(!this.layouts.folders.some(item=>item.id===folder.id))this.layouts.folders.push({...folder});
        }
        Object.assign(this.layouts.feedFolders,preset?.feedFolders||{});
        this.layouts.order.home=[];
        this.layouts.order.explore=[];
      }
      const placements=new Map();
      if(destination!=='saved')for(const source of sections){
        const feedIds=[...new Set(source.feedIds.map(id=>mapped.get(id)).filter(Boolean))];
        if(!feedIds.length)continue;
        const section={...source,id:'section-'+navigationKey(),feedIds};
        const pages=destination==='original'?PAGES.filter(page=>Array.isArray(data.order[page])&&data.order[page].includes(source.id)):[destination];
        const targets=pages.length?pages:['home'];
        const compatible=targets.filter(page=>this.sectionFitsPage(section)&&!this.conflictingFeed(page,feedIds));
        if(!compatible.length)continue;
        this.layouts.sections.push(section);
        placements.set(section.id,source.id);
        for(const page of compatible)this.layouts.order[page].push(section.id);
        if(data.auto.includes(source.id))this.setSharedWindowAuto('layout:'+section.id,true);
      }
      if(destination==='original')for(const page of PAGES){
        const original=Array.isArray(data.order[page])?data.order[page]:[];
        const order=this.layouts.order[page];
        const imported=order.filter(id=>placements.has(id));
        const rank=id=>{const index=original.indexOf(placements.get(id));return index<0?Infinity:index;};
        imported.sort((a,b)=>rank(a)-rank(b));
        this.layouts.order[page]=[...order.filter(id=>!placements.has(id)),...imported];
      }
      this.saveLayouts();
    },
    installSettingsAndLearn(doc) {
      const settings=doc.querySelector('.settings-page');
      if(settings){
        for(const section of settings.querySelectorAll('.settings-section')){
          const heading=section.querySelector('h2');
          if(heading?.textContent==='Sensitive content')section.classList.add('aeon-legacy-settings');
          const list=section.querySelector('.settings-list');
          if(heading?.textContent!=='Backup & Help'||!list||list.querySelector('.aeon-transfer-settings'))continue;
          const actions=el('div','aeon-transfer-settings');
          const add=(label,action,symbol)=>actions.append(button(label,action,'button',symbol));
          add('Export feeds and layouts',()=>this.openLayoutTransfer('export'),'Download');
          add('Import feeds and layouts',()=>this.openLayoutTransfer('import'),'Import');
          const preset=window.AEON_DISCOVERY_DEFAULTS;
          if(preset)add('Restore Home and Explore defaults',()=>{
            if(!this.runtime?.ready){this.toast('Wait for the library to finish loading.');return;}
            this.confirmLayoutDelete('Restore Home and Explore?','This replaces the sections on Home and Explore with Aeon’s defaults. Your saved feeds and lists stay available.','Restore defaults',()=>{
              try{
                const sections=preset.sections;
                const ids=new Set(sections.flatMap(section=>section.feedIds));
                const definitions=[...ids].map(id=>preset.feeds[id]||window.AEON_NAV_RULES.feeds[id]).filter(Boolean);
                this.importLayoutTransfer({definitions,sections,order:preset.order,auto:preset.feedWindowAuto||[]},'original',{restoreDefaults:true});
                this.toast('Home and Explore defaults restored');
              }catch(error){this.toast(error.message);}
            });
          },'RotateCcw');
          for(const control of list.querySelectorAll('button')){
            if(/^(Export|Import) Feeds JSON Backup$/.test(control.textContent.trim()))control.classList.add('aeon-legacy-settings');
          }
          list.prepend(actions);
        }
      }
    },
    learnPage() {
      const guide=el('div','aeon-learn-guide');
      guide.append(el('h1','','Learn Aeon'));
      for(const [title,copy] of [
        ['Build a feed','Use feed settings to choose filters and sorting rules. Open Customize on Home, Explore, or Library to place and arrange sections.'],
        ['Choose a layout','Detail View highlights one title and its details. Showcase puts the cover in focus. Feed View previews titles in one feed, and Feed List puts several feeds together.'],
        ['Organize My Lists','Save titles to a list, then drag them or enter a position number in Arrange.'],
        ['Read the signals','Fan Rank compares favorites with the number of readers and adjusts for small samples. Growth compares available history snapshots. Some titles have limited data.'],
        ['Where the data comes from','MangaBaka supplies the catalog, covers, and tags. Linked AniList records supply audience and engagement data where available.'],
        ['Share a setup','Export selected feeds and layouts in App settings. Import a JSON file to preview its contents and choose where to save it.']
      ]){
        guide.append(el('section','aeon-learn-card',[el('h2','',title),el('p','',copy)]));
      }
      const link=el('a','small-btn aeon-guide-button',['Open the full user guide',icon('ChevronRight')]);
      link.href='https://github.com/zerodox9000-eng/Manhwa_pwa/wiki';
      link.target='_blank';
      link.rel='noopener noreferrer';
      guide.append(link);
      this.body.append(guide);
    },
    createLayoutFeed(groupId=null,personal=false) {
      if(!this.runtime?.ready){this.toast('Wait for the library to finish loading.');return;}
      if(!this.runtime.createFeed){this.toast('Reload to use the updated feed editor.');return;}
      const definition=personal?this.runtime.createCustomFeed('New list'):this.runtime.createFeed('New feed');
      if(!personal)definition.id='layout-feed-'+navigationKey();
      this.pendingLayoutFeed={id:definition.id,groupId,personal,definition};
      if(!personal)this.registerLayoutFeed(definition);
      this.openFeedSettings(definition.id);

    },
    addListToLibrary(list) {
      const order=this.layouts.order.library;
      if(this.layouts.sections.some(section=>order.includes(section.id)&&section.feedIds.includes(list.id)))return;
      const id='section-'+navigationKey();
      this.layouts.sections.push({id,name:list.name,type:'row',rowDesign:'cover-window',feedIds:[list.id]});
      order.unshift(id);
      this.saveLayouts();
    },
    finishLayoutFeedCreation(definition) {
      const pending=this.pendingLayoutFeed;if(pending?.id!==definition.id)return;
      this.pendingLayoutFeed=null;
      if(pending.personal)this.addListToLibrary(definition);
      if(!pending.groupId)return;
      const section=this.layouts.sections.find(s=>s.id===pending.groupId),draft=this.route.layoutDraft;
      const add=target=>{
        const auto=target.autoRotate??this.sharedWindowAuto.has('layout:'+target.id);
        if(target.type==='row')target.feedIds=[definition.id];
        else if(!target.feedIds.includes(definition.id)&&target.feedIds.length<feedLimit(target.rowDesign,auto))target.feedIds.push(definition.id);
      };
      if(section&&draft?.id!==pending.groupId){add(section);this.saveLayouts();}
      if(draft?.id===pending.groupId){add(draft);this.newLayoutFeedId=definition.id;this.writeHistory();}
    },
    discardPendingLayoutFeed() {
      const pending=this.pendingLayoutFeed;if(!pending)return;
      this.pendingLayoutFeed=null;delete feeds[pending.id];delete window.AEON_NAV_RULES.feeds[pending.id];
      const group=groups.get('layout-user-feeds');group.feeds=group.feeds.filter(id=>id!==pending.id);
      for(const entry of this.pages.values())entry.signature=null;
      for(const entry of this.layoutPages.values())entry.signature=null;
      this.renderBody();
    },
    layoutEditor() {
      const page=this.route.customPage||'home',existing=this.layouts.sections.find(s=>s.id===this.route.layoutId);
      const draft=this.route.layoutDraft||(this.route.layoutDraft=existing?structuredClone(existing):{id:'section-'+navigationKey(),name:'',type:'row',feedIds:[]});
      migrateDesign(draft);
      const personal=draft.feedIds.length?draft.feedIds.every(id=>!feeds[id]):this.route.layoutPersonal??(page==='library');
      const layoutKey='layout:'+draft.id;
      draft.autoRotate??=!existing||this.sharedWindowAuto.has(layoutKey)||(draft.rowDesign==='shared-window'&&draft.feedIds.length>5);
      if(!existing&&!draft.rowDesign){draft.type='row';draft.rowDesign=page==='library'?'cover-window':'showcase';}
      const placements=this.route.layoutPlacements||(this.route.layoutPlacements=existing?PAGES.filter(p=>this.layouts.order[p].includes(existing.id)):[page]);
      const save=()=>{
        const name=nameInput.value.trim();if(!name){status.textContent='Give this section a name.';return;}
        if(draft.rowDesign==='feed-pair'&&draft.feedIds.length!==2){status.textContent='Choose two feeds.';return;}
        if(draft.rowDesign==='shared-window'&&draft.feedIds.length<3){status.textContent='Choose at least three feeds.';return;}
        if(draft.feedIds.length>feedLimit(draft.rowDesign,draft.autoRotate)){status.textContent='Turn on Auto to use more than five feeds.';return;}
        if(!draft.feedIds.length){status.textContent='Choose at least one feed.';return;}
        if(!placements.length){status.textContent='Choose where to show this section.';return;}
        const duplicatePage=placements.find(target=>this.conflictingFeed(target,draft.feedIds,draft.id));
        if(duplicatePage){
          const conflict=this.conflictingFeed(duplicatePage,draft.feedIds,draft.id);
          status.textContent='A selected feed or list is already on '+pretty(duplicatePage)+' in '+conflict.name+'.';
          return;
        }
        draft.name=name;if(draft.type==='row')draft.feedIds=draft.feedIds.slice(0,1);
        if(draft.rowDesign==='shared-window')this.setSharedWindowAuto(layoutKey,draft.autoRotate);
        const section=structuredClone(draft);
        delete section.autoRotate;
        const index=this.layouts.sections.findIndex(s=>s.id===draft.id);if(index<0)this.layouts.sections.push(section);else this.layouts.sections[index]=section;
        for(const target of PAGES){const order=this.layouts.order[target];if(placements.includes(target)){if(!order.includes(draft.id))order.push(draft.id);}else this.layouts.order[target]=order.filter(id=>id!==draft.id);}
        this.saveLayouts();this.back();
      };
      this.heading(existing?'Edit section':'New section',button('Save',save,'small-btn'));
      const form=el('div','layout-editor-form'),nameInput=el('input','layout-name');nameInput.value=draft.name;nameInput.placeholder='Section header';nameInput.setAttribute('aria-label','Section header');nameInput.maxLength=100;nameInput.oninput=()=>{draft.name=nameInput.value;this.writeHistory();};
      form.append(el('label','layout-field-label','Header'),nameInput);
      const types=el('div','layout-type-choices');
      const choices=[['row','Detail View','One title with its insight','Library','showcase'],['row','Feed View','Browse titles in one feed','List','cover-window'],['row','Showcase','Rotating cover spotlight','Library','cover-fan'],['group','Feed List','Group three or more feeds','Grid2X2','shared-window']];
      if(page!=='library'&&existing&&!isCoverPreviewDesign(existing.rowDesign)&&existing.rowDesign!=='shared-window')choices.push([
        existing.type,'Current layout',existing.type==='group'?'Grouped feeds':'Existing cover layout','Grid2X2',existing.rowDesign
      ]);
      for(const [type,title,description,symbol,design] of choices){
        const selected=()=>draft.type===type&&draft.rowDesign===design;
        const choice=button('',()=>{
          if(selected())return;
          draft.type=type;if(draft.rowDesign!==design)delete draft.showAllResults;draft.rowDesign=design;if(type==='row')draft.feedIds=draft.feedIds.slice(0,1);
          if(type==='group')draft.feedIds=draft.feedIds.slice(0,feedLimit(design,draft.autoRotate));
          status.textContent='';
          for(const option of types.children){
            const selected=option===choice;
            option.classList.toggle('is-selected',selected);option.setAttribute('aria-pressed',String(selected));
          }
          updateDesignOptions();renderChosen();refreshSelection();this.writeHistory();
          for(const animation of chosen.getAnimations())animation.cancel();
          const motion=animateOwned(chosen,[{opacity:.25,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],{duration:210,easing:DETAIL_EASING});
          motion.onfinish=()=>motion.cancel();
        },'layout-type'+(selected()?' is-selected':''));choice.setAttribute('aria-pressed',String(selected()));choice.append(icon(symbol),el('strong','',title),el('small','',description));types.append(choice);
      }form.append(types);
      const designOptions=el('div','layout-row-designs');
      const countLabel=el('span','layout-field-label');
      const draftCount=()=>resultCount(draft.resultCount,20);
      const updateDesignOptions=()=>{
        const shared=draft.rowDesign==='shared-window';
        designOptions.hidden=draft.type!=='row'&&!shared;
        countLabel.textContent=shared?'Top results per feed':'Top results';
        count.setAttribute('aria-label',countLabel.textContent);
        count.value=String(draftCount());
        all.hidden=!supportsAllResults(draft.rowDesign);
        const showsAll=!all.hidden&&usesAllResults(draft);
        all.classList.toggle('active',showsAll);
        all.setAttribute('aria-pressed',String(showsAll));
        count.disabled=showsAll;
      };
      const count=el('input','layout-name');count.type='number';count.min=1;count.max=50;count.inputMode='numeric';
      count.oninput=()=>{if(count.value)draft.resultCount=resultCount(count.value,20);this.writeHistory();};
      count.onblur=()=>{count.value=String(draftCount());};
      const all=button('All',()=>{
        draft.showAllResults=!usesAllResults(draft);
        updateDesignOptions();this.writeHistory();
      },'small-btn');
      all.setAttribute('aria-label','Use all feed results');
      designOptions.append(el('div','layout-result-count',[countLabel,el('div','layout-result-controls',[count,all])]));
      form.append(designOptions);updateDesignOptions();
      form.append(el('span','layout-field-label','Show on'));
      const places=el('div','chips layout-placement');for(const target of PAGES){const enabled=placements.includes(target),control=button(pretty(target),()=>{const index=placements.indexOf(target);if(index<0)placements.push(target);else placements.splice(index,1);control.classList.toggle('active',placements.includes(target));control.setAttribute('aria-pressed',String(placements.includes(target)));this.writeHistory();},enabled?'active':'');control.setAttribute('aria-pressed',String(enabled));places.append(control);}form.append(places);
      const status=el('p','layout-editor-status');status.setAttribute('role','status');form.append(status);this.body.append(form);
      const chosen=el('section','layout-chosen');this.body.append(chosen);
      const renderChosen=(animate=false)=>{
        const before=animate?this.resultPoses(chosen):null;
        const window=draft.rowDesign==='shared-window';
        const heading=window||draft.rowDesign==='feed-pair'?(personal?'Selected lists':'Selected feeds'):draft.type==='group'?(personal?'Lists in this group':'Feeds in this group'):(personal?'List for this row':'Selected feed');
        const create=button(personal?'New list':'New feed',()=>this.createLayoutFeed(draft.id,personal),'text-link','Plus');
        create.disabled=draft.feedIds.length>=feedLimit(draft.rowDesign,draft.autoRotate);
        const actions=el('div','layout-feed-actions');
        if(window){
          const auto=button('Auto',()=>{
            if(draft.autoRotate&&draft.feedIds.length>5){status.textContent='Remove feeds until five remain before turning off Auto.';return;}
            draft.autoRotate=!draft.autoRotate;
            status.textContent='';
            create.disabled=draft.feedIds.length>=feedLimit(draft.rowDesign,draft.autoRotate);
            auto.classList.toggle('active',draft.autoRotate);
            auto.setAttribute('aria-pressed',String(draft.autoRotate));
            this.writeHistory();
          },'small-btn shared-window-auto'+(draft.autoRotate?' active':''));
          auto.setAttribute('aria-label','Auto-rotate feeds');
          auto.setAttribute('aria-pressed',String(draft.autoRotate));
          actions.append(auto);
        }
        actions.append(create);
        chosen.replaceChildren(el('div','section-title',[el('h4','',heading),actions]));const list=el('div','layout-order-list');
        for(const id of draft.feedIds){const feed=this.layoutFeed(id);if(!feed)continue;const row=el('div','layout-order-row');row.dataset.orderId=id;row.dataset.resultKey=id;
          const lead=titles[this.matched(feed.ids||[])[0]];if(lead)row.append(image(lead,'thumb'));row.append(el('strong','layout-chosen-name',feed.name));
          const settings=button('Edit',()=>this.openFeedSettings(id),'small-btn');settings.setAttribute('aria-label','Edit '+feed.name);row.append(settings);
          const remove=button('',()=>{removeChosen(id);},'layout-remove','X');remove.setAttribute('aria-label','Remove '+feed.name);row.append(remove);list.append(row);
          if(draft.type==='group')this.reorderControls(row,list,ids=>{draft.feedIds=ids;this.writeHistory();},feed.name);
        }
        chosen.append(list);
        if(before)this.animateResultChanges(before,chosen);
        if(this.newLayoutFeedId){
          const row=[...list.children].find(item=>item.dataset.orderId===this.newLayoutFeedId);
          if(row){
            this.newLayoutFeedId=null;
            const motion=animateOwned(row,[{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],{duration:200,easing:DETAIL_EASING});
            motion.onfinish=()=>motion.cancel();
          }
        }
      };
      const removeChosen=id=>{
        status.textContent='';
        draft.feedIds=draft.feedIds.filter(feedId=>feedId!==id);
        refreshSelection();this.writeHistory();
        const row=[...chosen.querySelectorAll('[data-order-id]')].find(item=>item.dataset.orderId===id);
        if(!row){renderChosen(true);return;}
        row.inert=true;
        const motion=animateOwned(row,[{opacity:1,transform:'translateX(0)'},{opacity:0,transform:'translateX(-8px)'}],{duration:160,easing:'ease-in',fill:'both'});
        motion.onfinish=()=>{if(row.isConnected)renderChosen(true);motion.cancel();};
      };
      const picker=this.layoutSourceBrowser(feed=>{
        if(draft.type==='row')draft.feedIds=[feed.id];
        else if(draft.feedIds.includes(feed.id)){removeChosen(feed.id);return;}
        else if(draft.feedIds.length>=feedLimit(draft.rowDesign,draft.autoRotate)){
          status.textContent=draft.rowDesign==='shared-window'?'Turn on Auto to add more than five feeds.':'Remove a selected feed before adding another.';
          return;
        }
        else draft.feedIds.push(feed.id);
        status.textContent='';
        renderChosen(true);this.writeHistory();
      },{draft,personal,initialOpen:!draft.feedIds.length});
      const refreshSelection=picker.refreshSelection;
      this.body.append(picker.wrapper);renderChosen();
      if(existing)this.body.append(button('Delete section',()=>{this.layouts.sections=this.layouts.sections.filter(s=>s.id!==existing.id);for(const target of PAGES)this.layouts.order[target]=this.layouts.order[target].filter(id=>id!==existing.id);this.saveLayouts();this.back();},'small-btn layout-delete','X'));
    },
    resultPoses(container) {
      const result=new Map();if(!container)return result;const bounds=this.body.getBoundingClientRect();
      for(const node of container.querySelectorAll('.cover-card,[data-result-key]')){const rect=node.getBoundingClientRect();if(rect.bottom<=bounds.top||rect.top>=bounds.bottom)continue;const key=node.dataset.resultKey||'title:'+node.dataset.titleId;result.set(key,{rect,node});}return result;
    },
    animateResultChanges(before,container) {
      const after=this.resultPoses(container);for(const [key,{rect,node}] of after){const old=before.get(key)?.rect;if(old&&Math.abs(old.top-rect.top)<.5&&Math.abs(old.left-rect.left)<.5)continue;for(const motion of node.getAnimations())if(motion.id==='aeon-app-clock')motion.cancel();const dx=old?old.left-rect.left:0,dy=old?old.top-rect.top:6;const motion=animateOwned(node,[{opacity:old?1:0,transform:`translate(${dx}px,${dy}px)`},{opacity:1,transform:'translate(0,0)'}],{duration:200,easing:DETAIL_EASING});motion.onfinish=()=>motion.cancel();}
    },
    localFeedResults(container,feed,isCollection=false) {
      const search=el('label','reading-local-search feed-local-search'),input=el('input');input.type='search';input.placeholder='Search this feed';input.setAttribute('aria-label','Search '+feed.name);input.value=this.route.feedQuery||'';
      const clear=button('',()=>{input.value='';apply();input.focus();},'reading-search-clear','X');clear.setAttribute('aria-label','Clear feed search');search.append(icon('Search'),input,clear);
      const controls=el('div','feed-page-controls',[this.feedSettingsButton(feed.id),this.columnsControl()]);
      container.append(el('div','feed-page-toolbar',[search,controls]));
      const results=el('div','local-feed-results'),cards=new Map();container.append(results);let lastIds;
      const apply=(motion=true)=>{
        this.route.feedQuery=input.value;clear.hidden=!input.value;const base=this.matched(feed.ids||[]),ids=this.searchTitleIds(base,input.value),signature=ids.join('|');this.writeHistory();if(signature===lastIds)return;
        const before=this.resultPoses(results);if(lastIds!==undefined)this.route.limit=60;lastIds=signature;results.replaceChildren();results.append(el('p','summary local-feed-count',ids.length.toLocaleString()+' titles'+(!isCollection?' · '+this.sortLabel(feed):'')));
        const grid=el('div','title-grid');grid.style.setProperty('--columns',this.feedColumns);
        const make=index=>{const id=ids[index];let card=cards.get(id);if(!card){const rank=isCollection?feed.showRank:feed.showRank!==false;card=this.card(id,rank?base.indexOf(id)+1:undefined);cards.set(id,card);}return card;};
        ids.slice(0,this.route.limit||60).forEach((id,index)=>grid.append(make(index)));results.append(grid);if(!ids.length)results.append(el('p','empty','No matching titles in this feed.'));this.appendMoreButton(results,grid,ids.length,make);
        grid.querySelectorAll('img').forEach(observeCover);if(motion)this.animateResultChanges(before,results);queueMicrotask(pruneCoverLoads);const cached=this.pages.get(this.historyKey);if(cached)cached.signature=this.pageSignature();
      };
      input.oninput=()=>{clearTimeout(input.feedSearchTimer);input.feedSearchTimer=setTimeout(()=>{if(input.isConnected)apply();},90);};apply(false);
    }
  });
};
