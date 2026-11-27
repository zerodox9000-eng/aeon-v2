(() => {
  'use strict';
  const DAY=86400,MAX_AGE=60*60*1000,BATCH=50,CATEGORY_GAP=15000,RETRY_GAPS=[15000,30000,60000,120000,180000];
  function readingQuery(ids){
    const activity=ids.map((id,i)=>`a${i}:Page(page:1,perPage:30){activities(mediaId:${id},sort:ID_DESC){... on ListActivity{id status progress createdAt user{id name}}}}`);
    const daily=Array.from({length:Math.ceil(ids.length/50)},(_,i)=>`d${i}:Page(page:${i+1},perPage:50){media(id_in:$ids,type:MANGA){id countryOfOrigin isAdult type trending trends(perPage:15,sort:DATE_DESC){nodes{date trending}}}}`);
    return {query:'query AeonHomeReading($ids:[Int]){'+activity.join(' ')+daily.join(' ')+'}',variables:{ids}};
  }
  function topupQuery(refs){
    return {query:'query AeonReadingTopup{'+refs.map((ref,i)=>`a${i}:Page(page:${ref.page},perPage:50){pageInfo{hasNextPage} activities(mediaId:${ref.mediaId},sort:ID_DESC){... on ListActivity{id status progress createdAt user{id name}}}}`).join(' ')+'}',variables:{}};
  }
  function cacheDatabase(){return new Promise(resolve=>{if(!window.indexedDB){resolve(null);return;}const request=indexedDB.open('aeon-preview-reading',1);request.onupgradeneeded=()=>request.result.createObjectStore('latest');request.onsuccess=()=>resolve(request.result);request.onerror=()=>resolve(null);});}
  async function readCache(){const db=await cacheDatabase();if(!db)return null;return new Promise(resolve=>{const tx=db.transaction('latest','readonly'),request=tx.objectStore('latest').get('snapshot');request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>resolve(null);tx.oncomplete=()=>db.close();});}
  async function writeCache(value){const db=await cacheDatabase();if(!db)return;await new Promise(resolve=>{const tx=db.transaction('latest','readwrite');tx.objectStore('latest').put(value,'snapshot');tx.oncomplete=tx.onerror=()=>{db.close();resolve();};});}
  class ReadingFeed {
    constructor(ids,finalChapters={},groups=null){
      this.ids=[...new Set(ids.map(Number).filter(Number.isSafeInteger))].slice(0,650);this.key=this.ids.join(',');this.finalChapters=finalChapters;
      Object.assign(this,{items:[],media:[],activities:[],loaded:false,loading:false,error:'',version:0,dataVersion:0,savedAt:0,updatedAt:0,refreshAt:0,retryAt:0,completed:0,retryTimer:null,attempted:false,stopped:false,categoryGapAt:0});
      const assigned=new Set(),layout=groups?.length?groups:Array.from({length:Math.ceil(this.ids.length/BATCH)},(_,i)=>({id:String(i),ids:this.ids.slice(i*BATCH,(i+1)*BATCH)}));
      this.batches=[];for(const group of layout){const picked=group.ids.map(Number).filter(id=>this.ids.includes(id)&&!assigned.has(id)&&(assigned.add(id),true));for(let i=0;i<picked.length;i+=BATCH)this.batches.push({category:group.id,ids:picked.slice(i,i+BATCH),done:false,firstPassFinished:false,retryRound:0,retryPending:false,attempts:0,nextAt:0,completedAt:0,data:null,error:'',terminal:false});}
      const remaining=this.ids.filter(id=>!assigned.has(id));for(let i=0;i<remaining.length;i+=BATCH)this.batches.push({category:'remaining',ids:remaining.slice(i,i+BATCH),done:false,firstPassFinished:false,retryRound:0,retryPending:false,attempts:0,nextAt:0,completedAt:0,data:null,error:'',terminal:false});
      this.total=this.batches.length;this.topups=[];this.nextTopupAt=0;this.lastTopupAt=0;this.cacheQueue=Promise.resolve();
      this.ready=readCache().then(cache=>{
        let prior=Array.isArray(cache?.batches)?cache.batches:[];
        for(const batch of prior.filter(batch=>batch.manualOnly&&this.ids.length>0))if(!this.batches.some(existing=>existing.category===batch.category&&existing.ids.join(',')===batch.ids.join(',')))this.batches.push({...batch,inFlight:false,enabled:!batch.done&&Boolean(batch.enabled)});
        this.ids=[...new Set(this.batches.flatMap(batch=>batch.ids))];this.total=this.batches.length;
        if(cache?.schema===1&&Array.isArray(cache.media)&&Array.isArray(cache.activities))prior=[{ids:cache.media.map(m=>m.id),done:true,data:{media:cache.media,activities:cache.activities,receivedAt:cache.updatedAt||cache.savedAt}}];
        if([1,2,3,4,5].includes(cache?.schema)&&(prior.some(batch=>Array.isArray(batch.data?.media))||(cache.key===this.key&&prior.some(batch=>batch.attempts>0||batch.finishedAt>0)))){
          const media=new Map(),activities=new Map(),completed=new Set(),received=new Map(),overrides={};
          for(const batch of prior){const stamp=batch.data?.receivedAt||cache.updatedAt||cache.savedAt||0;for(const row of batch.data?.media||[])if(!received.has(row.id)||stamp>=received.get(row.id)){media.set(row.id,row);received.set(row.id,stamp);}for(const row of batch.data?.activities||[])if(!activities.has(row.mediaId)||(row.receivedAt||stamp)>=(activities.get(row.mediaId).receivedAt||0))activities.set(row.mediaId,{...row,receivedAt:row.receivedAt||stamp});if(batch.done)for(const id of batch.ids||[])completed.add(id);for(const [id,row] of Object.entries(batch.titleUpdates||{}))if(!overrides[id]||row.receivedAt>=overrides[id].receivedAt)overrides[id]=row;}
          this.savedAt=cache.savedAt||0;this.updatedAt=cache.updatedAt||this.savedAt;
          this.batches=this.batches.map(batch=>{const exact=prior.find(old=>(old.ids||[]).join(',')===batch.ids.join(','));if(exact){return {...batch,...exact,category:batch.category,inFlight:false,...(!Object.hasOwn(exact,'retryPending')&&!exact.done&&exact.error&&exact.finishedAt?{retryPending:true,retryRound:0,nextAt:Math.min(exact.nextAt||Infinity,exact.finishedAt+RETRY_GAPS[0])}:{}),firstPassFinished:exact.firstPassFinished??(exact.done||Boolean(exact.finishedAt)),completedAt:exact.completedAt||(exact.done?(exact.data?.receivedAt||cache.savedAt||0):0)};}
            const covered=batch.ids.filter(id=>media.has(id)),stamp=covered.length?Math.min(...covered.map(id=>received.get(id))):0,category=cache.schema===5?prior.find(old=>old.category===batch.category):null,done=batch.ids.every(id=>completed.has(id));
            return {...batch,...(category&&done?{attempts:category.attempts,nextAt:category.nextAt,error:category.error,terminal:category.terminal,finishedAt:category.finishedAt,firstPassFinished:true,retryRound:category.retryRound||0,retryPending:Boolean(category.retryPending)}:{}),done,completedAt:done?(category?.completedAt||stamp||cache.savedAt||0):0,titleUpdates:Object.fromEntries(batch.ids.filter(id=>overrides[id]).map(id=>[id,overrides[id]])),data:covered.length?{receivedAt:stamp,media:covered.map(id=>media.get(id)),activities:covered.filter(id=>activities.has(id)).map(id=>activities.get(id))}:null};});
          this.attempted=this.batches.some(batch=>batch.data!==null||batch.attempts>0||batch.finishedAt>0)&&!cache.starterOnly;
          this.categoryGapAt=cache.categoryGapAt||0;
          this.topups=(cache.topups||[]).map(job=>({...job,inFlight:false}));this.nextTopupAt=cache.nextTopupAt||0;this.lastTopupAt=cache.lastTopupAt||0;
          const first=this.batches.findIndex(batch=>!batch.done);if(first>0&&this.batches[first].category!==this.batches[first-1].category)this.batches[first].nextAt=Math.max(this.batches[first].nextAt,this.batches[first-1].completedAt+CATEGORY_GAP);
          this.rebuild();
        }
        this.restored=true;
      }).catch(()=>{this.restored=true;});
      this.wake=()=>{if(window.AeonLocalActivityEnabled)return;if(this.attempted&&!this.stopped&&this.canRun())void this.resume();};
      window.addEventListener?.('online',this.wake);if(typeof document!=='undefined')document.addEventListener('visibilitychange',this.wake);
    }
    get stale(){return this.batches.some(batch=>!batch.manualOnly&&this.batches.filter(b=>b.category===batch.category).every(b=>b.done)&&Date.now()>=batch.completedAt+MAX_AGE);}
    get incomplete(){return this.batches.some(batch=>!batch.done&&(!batch.manualOnly||batch.enabled))||this.topups.some(job=>!job.done);}
    nextBatch(){
      const candidates=this.batches.filter(batch=>(!batch.manualOnly||batch.enabled)&&(!batch.done||this.batches.filter(part=>part.category===batch.category).every(part=>part.done)));
      const manual=candidates.filter(batch=>!batch.done&&batch.category===this.manualCategory);
      if(manual.length)return manual.sort((a,b)=>this.batchAt(a)-this.batchAt(b))[0];
      const firstPass=candidates.filter(batch=>!batch.done&&!batch.firstPassFinished);
      return (firstPass.length?firstPass:candidates).sort((a,b)=>this.batchAt(a)-this.batchAt(b))[0];
    }
    batchAt(batch){return Math.max(this.categoryGapAt,batch.done?(batch.finishedAt||batch.completedAt)+MAX_AGE:batch.nextAt);}
    get canRetry(){const batch=this.nextBatch();return Boolean(batch)||(this.batches.filter(batch=>!batch.manualOnly||batch.enabled||batch.done).every(item=>item.done)&&this.topups.some(job=>!job.done&&!job.terminal&&job.attempts<6));}
    get refining(){return this.batches.filter(batch=>!batch.manualOnly||batch.enabled||batch.done).every(batch=>batch.done)&&this.topups.some(job=>!job.done);}
    get sampleReady(){return this.activities.filter(entry=>!this.needsTopup(entry)).length;}
    canRun(){return (typeof navigator==='undefined'||navigator.onLine!==false)&&(typeof document==='undefined'||!document.hidden);}
    notify(){this.version++;this.onChange?.();}
    ensureScope(category,ids,finalChapters={}){
      Object.assign(this.finalChapters,finalChapters);
      if(this.batches.some(batch=>batch.category===category))return category;
      const unique=[...new Set(ids.map(Number))].slice(0,100);
      for(let i=0;i<unique.length;i+=BATCH)this.batches.push({category,ids:unique.slice(i,i+BATCH),manualOnly:true,enabled:false,done:false,firstPassFinished:false,retryRound:0,retryPending:false,attempts:0,nextAt:0,completedAt:0,data:null,error:'',terminal:false});
      this.ids=[...new Set([...this.ids,...unique])];this.total=this.batches.length;return category;
    }
    async refreshScope(categories,{force=false}={}){
      await this.ready;
      if(this.loading||Date.now()<Math.max(this.refreshAt,window.AeonActivityApi.blockedUntil))return;
      const selected=this.batches.filter(batch=>categories.includes(batch.category));if(!selected.length)return;
      const missing=selected.filter(batch=>!batch.done),targets=!force&&missing.length?missing:selected;
      for(const batch of targets)Object.assign(batch,{done:false,enabled:true,firstPassFinished:false,retryRound:0,retryPending:false,attempts:0,nextAt:0,error:'',terminal:false});
      this.manualCategory=categories.length===1?categories[0]:null;
      this.categoryGapAt=0;this.refreshAt=Date.now()+5000;this.attempted=true;this.stopped=false;
      clearTimeout(this.retryTimer);this.retryTimer=null;this.persist();return this.run();
    }
    rebuild(){
      const records=new Map(),activities=new Map();this.mediaReceived=new Map();
      for(const batch of this.batches){
        const stamp=batch.data?.receivedAt||this.updatedAt||0;
        for(const row of batch.data?.media||[])if(!records.has(row.id)||stamp>=(this.mediaReceived.get(row.id)||0)){records.set(row.id,{...row,trends:{...row.trends,nodes:(row.trends?.nodes||[]).filter(n=>n.date+DAY<=Math.floor(stamp/1000))}});this.mediaReceived.set(row.id,stamp);}
        for(const row of [...(batch.data?.activities||[]),...Object.values(batch.titleUpdates||{})])if(!activities.has(row.mediaId)||(row.receivedAt||stamp)>=(activities.get(row.mediaId).receivedAt||0))activities.set(row.mediaId,{...row,receivedAt:row.receivedAt||stamp});
      }
      this.media=[...records.values()];this.activities=[...activities.values()];this.activityRecords=activities;this.loaded=records.size>0;this.completed=this.batches.filter(batch=>batch.done).length;
      const now=Math.floor(Date.now()/1000);this.anchor=Math.max(0,...this.media.flatMap(m=>(m.trends?.nodes||[]).map(n=>n.date).filter(date=>date+DAY<=now)))||null;
      const media=new Map(this.media.map(m=>[m.id,m]));this.items=[];this.insightExpiresAt=Infinity;
      for(const entry of this.activities){const summary=window.AeonChapterActivitySummary(entry.items,entry.mediaId,this.finalChapters[entry.mediaId],now),hourly=media.get(entry.mediaId)?.trending;if(summary.oldest!==null)this.insightExpiresAt=Math.min(this.insightExpiresAt,(summary.oldest+DAY+1)*1000);if(summary.chapter!==null)this.items.push({mediaId:entry.mediaId,chapter:summary.chapter,readers:summary.readers,sampleSize:summary.sampleSize,hourlyActivity:Number.isFinite(hourly)?hourly:0});}
      this.items.sort((a,b)=>b.hourlyActivity-a.hourlyActivity||a.mediaId-b.mediaId);this.dataVersion++;this.queueTopups();
    }
    entryFor(mediaId){return this.activityRecords?.get(Number(mediaId));}
    needsTopup(){return false;}
    validRef(ref){const entry=this.entryFor(ref.mediaId);return this.batches.some(batch=>batch.done&&batch.ids.includes(ref.mediaId))&&entry&&this.needsTopup(entry)&&(entry.nextPage||2)===ref.page&&(entry.receivedAt||0)===ref.stamp;}
    queueTopups(){
      for(const job of this.topups)if(!job.done&&!job.inFlight){job.refs=job.refs.filter(ref=>this.validRef(ref));if(!job.refs.length)job.done=true;}
      const reserved=new Set(this.topups.filter(job=>!job.done).flatMap(job=>job.refs.map(ref=>ref.mediaId)));
      const waiting=this.activities.filter(entry=>this.batches.some(batch=>batch.done&&batch.ids.includes(entry.mediaId))&&this.needsTopup(entry)&&!reserved.has(entry.mediaId));
      for(const job of this.topups)if(!job.done&&!job.inFlight&&!job.attempts&&job.refs.length<45&&waiting.length){job.refs.push(...waiting.splice(0,45-job.refs.length).map(entry=>({mediaId:entry.mediaId,page:entry.nextPage||2,stamp:entry.receivedAt||0})));}
      const settled=this.batches.filter(batch=>!batch.manualOnly||batch.enabled||batch.done).every(batch=>batch.done||batch.terminal||batch.attempts>=6);
      while(waiting.length>=45||(settled&&waiting.length)){
        const refs=waiting.splice(0,45).map(entry=>({mediaId:entry.mediaId,page:entry.nextPage||2,stamp:entry.receivedAt||0}));this.topups.push({refs,done:false,attempts:0,nextAt:0,error:'',terminal:false});
        if(!this.nextTopupAt)this.nextTopupAt=Date.now()+30000;
      }
    }
    async topupWorker(){
      if(this.stopped||this.batches.some(batch=>!batch.done&&(!batch.manualOnly||batch.enabled))||!this.canRun()||Date.now()<Math.max(this.nextTopupAt,window.AeonActivityApi.blockedUntil))return;
      this.queueTopups();const job=this.topups.filter(job=>!job.done&&!job.terminal&&job.attempts<6&&job.nextAt<=Date.now()).sort((a,b)=>a.attempts-b.attempts)[0];if(!job)return;
      job.refs=job.refs.filter(ref=>this.validRef(ref));if(!job.refs.length){job.done=true;return;}
      job.inFlight=true;job.attempts++;this.lastTopupAt=Date.now();this.nextTopupAt=this.lastTopupAt+30000;this.persist();this.notify();
      try{
        const request=topupQuery(job.refs),data=await window.AeonActivityApi.request(request.query,request.variables,{concurrent:true,timeoutMs:12000}),changes=[];
        for(let i=0;i<job.refs.length;i++){
          const ref=job.refs[i],page=data?.['a'+i];if(!Array.isArray(page?.activities))throw Error('More title activity is unavailable.');
          if(!this.validRef(ref))continue;const entry=this.entryFor(ref.mediaId),meta=entry.items[0]?.media||this.media.find(m=>m.id===ref.mediaId);if(!meta)continue;
          const merged=new Map(entry.items.map(row=>[row.id,row]));for(const row of page.activities)if(row?.id&&row.user?.id)merged.set(row.id,{...row,media:{id:ref.mediaId,type:meta.type,countryOfOrigin:meta.countryOfOrigin,isAdult:meta.isAdult}});
          changes.push({...entry,receivedAt:Date.now(),nextPage:ref.page+1,hasMore:typeof page.pageInfo?.hasNextPage==='boolean'?page.pageInfo.hasNextPage:null,items:[...merged.values()].sort((a,b)=>b.createdAt-a.createdAt||b.id-a.id)});
        }
        if(this.stopped)return;
        for(const entry of changes)for(const batch of this.batches.filter(batch=>batch.ids.includes(entry.mediaId))){if(batch.data)batch.data={...batch.data,activities:batch.data.activities.map(old=>old.mediaId===entry.mediaId?entry:old)};if(batch.titleUpdates?.[entry.mediaId])batch.titleUpdates={...batch.titleUpdates,[entry.mediaId]:entry};}
        Object.assign(job,{done:true,error:'',inFlight:false});this.rebuild();this.persist();this.notify();
      }catch(error){job.error=error.message;job.terminal=error.retryable===false;const delay=job.attempts<3?0:job.attempts===3?10000:job.attempts===4?30000:120000;job.nextAt=Math.max(Date.now()+delay,window.AeonActivityApi.blockedUntil);this.persist();this.notify();}
      finally{job.inFlight=false;}
    }
    updateTitleActivity(mediaId,items,receivedAt=Date.now(),pagination={}){
      const owners=this.batches.filter(b=>b.ids.includes(Number(mediaId)));if(!owners.length)return false;
      const prior=this.entryFor(mediaId);
      if((prior?.receivedAt||0)>receivedAt)return false;
      const unique=new Map();for(const item of items)if(Number(item.media?.id)===Number(mediaId))unique.set(item.id,item);
      const entry={mediaId:Number(mediaId),receivedAt,nextPage:pagination.nextPage||2,hasMore:pagination.hasMore??false,items:[...unique.values()].sort((a,b)=>b.createdAt-a.createdAt||b.id-a.id)};
      for(const batch of owners){batch.titleUpdates={...batch.titleUpdates,[mediaId]:entry};if(batch.data)batch.data={...batch.data,activities:[...batch.data.activities.filter(item=>item.mediaId!==Number(mediaId)),entry]};}
      this.rebuild();if(!this.loading)this.schedule();this.persist();this.notify();return true;
    }
    persist(){
      const snapshot={schema:5,categoryGapAt:this.categoryGapAt,topups:this.topups.map(({inFlight,...job})=>({...job,refs:[...job.refs]})),nextTopupAt:this.nextTopupAt,lastTopupAt:this.lastTopupAt,key:this.key,savedAt:this.savedAt,updatedAt:this.updatedAt,batches:this.batches.map(({inFlight,...batch})=>({...batch}))};
      this.cacheQueue=this.cacheQueue.then(()=>this.stopped?null:writeCache(snapshot)).catch(()=>{});
    }
    cancel(){this.stopped=true;clearTimeout(this.retryTimer);this.retryTimer=null;}
    async load(reset=false,onChange=()=>{}){
      await this.ready;if(this.loading||!this.ids.length||Date.now()<Math.max(this.refreshAt,window.AeonActivityApi.blockedUntil))return;
      this.onChange=onChange;this.stopped=false;clearTimeout(this.retryTimer);this.retryTimer=null;this.refreshAt=Date.now()+5000;this.attempted=true;
      if(reset){this.categoryGapAt=0;this.topups=[];this.nextTopupAt=0;this.lastTopupAt=0;}else{for(const job of this.topups)if(!job.done)Object.assign(job,{attempts:0,nextAt:0,error:'',terminal:false});}
      for(const batch of this.batches)if(reset||(!batch.done&&batch.error)){Object.assign(batch,{done:false,attempts:0,...(reset?{firstPassFinished:false,retryRound:0,retryPending:false,finishedAt:0}:{}),nextAt:reset?0:Math.max(Date.now(),this.categoryGapAt),error:'',terminal:false});}
      this.completed=this.batches.filter(batch=>batch.done).length;return this.run();
    }
    async resume(onChange){
      await this.ready;if(onChange)this.onChange=onChange;this.stopped=false;if(!this.ids.length||!this.canRetry||this.loading)return;
      this.attempted=true;clearTimeout(this.retryTimer);this.retryTimer=null;return this.run();
    }
    async worker(){
      if(this.stopped||!this.canRun())return;let batch=this.nextBatch();const now=Date.now();
      if(!batch||batch.inFlight||now<Math.max(this.batchAt(batch),window.AeonActivityApi.blockedUntil))return;
      const parts=this.batches.filter(item=>item.category===batch.category);
      if(batch.done||(!batch.retryPending&&batch.firstPassFinished&&now>=(batch.finishedAt||batch.completedAt)+MAX_AGE)){
        for(const part of parts)Object.assign(part,{done:false,firstPassFinished:false,retryRound:0,retryPending:false,attempts:0,nextAt:0,error:'',terminal:false});batch=parts[0];
      }else if(batch.retryPending){
        const round=(batch.retryRound||0)+1;
        for(const part of parts)Object.assign(part,{retryRound:round,retryPending:false,...(!part.done?{nextAt:0}:{} )});
      }
      batch.inFlight=true;batch.attempts++;this.notify();
        try{
          const requestedAt=Date.now(),request=readingQuery(batch.ids),data=await window.AeonActivityApi.request(request.query,request.variables,{concurrent:true,timeoutMs:12000});
          const media=[];for(let i=0;i<Math.ceil(batch.ids.length/50);i++){if(!Array.isArray(data?.['d'+i]?.media))throw Error('Daily activity counts are unavailable.');media.push(...data['d'+i].media);}
          const byId=new Map(media.map(m=>[m.id,m])),activities=[];
          for(let i=0;i<batch.ids.length;i++){
            const meta=byId.get(batch.ids[i]),rows=data?.['a'+i]?.activities;if(!Array.isArray(rows))throw Error('Title activity is unavailable.');if(!(window.AeonActivityApi.isEligibleMedia?.(meta)??(meta?.type==='MANGA'&&meta.countryOfOrigin==='KR')))continue;
            activities.push({mediaId:meta.id,receivedAt:Date.now(),requestedCount:30,returnedCount:rows.length,nextPage:2,hasMore:null,items:rows.filter(row=>row?.id&&row.user?.id).map(row=>({...row,media:{id:meta.id,type:meta.type,countryOfOrigin:meta.countryOfOrigin,isAdult:meta.isAdult}}))});
          }
          if(this.stopped)return;
          const overrides={...batch.titleUpdates};for(let i=0;i<activities.length;i++){const entry=activities[i],override=overrides[entry.mediaId];if(override&&override.receivedAt>=requestedAt)activities[i]=override;else delete overrides[entry.mediaId];}
          const finished=Date.now();Object.assign(batch,{titleUpdates:overrides,data:{media,activities,receivedAt:finished},done:true,error:'',nextAt:0});const category=this.batches.filter(item=>item.category===batch.category);if(category.every(item=>item.done)){if(this.manualCategory===batch.category)this.manualCategory=null;for(const part of category){part.completedAt=finished;part.finishedAt=finished;part.firstPassFinished=true;part.retryRound=0;part.retryPending=false;if(part.manualOnly)part.enabled=false;}this.categoryGapAt=finished+CATEGORY_GAP;const next=this.batches.find(item=>!item.done);if(next)next.nextAt=Math.max(next.nextAt,this.categoryGapAt);}this.updatedAt=finished;if(this.batches.every(b=>b.done))this.savedAt=this.updatedAt;this.rebuild();this.persist();this.notify();
        }catch(error){
          const finished=Date.now();
          const round=batch.retryRound||0,delay=RETRY_GAPS[round]??MAX_AGE;
          for(const part of this.batches.filter(item=>item.category===batch.category))Object.assign(part,{firstPassFinished:true,finishedAt:finished,...(!part.done?{nextAt:finished+delay,error:error.message,terminal:false,retryPending:round<RETRY_GAPS.length}: {})});
          if(round>=RETRY_GAPS.length)for(const part of this.batches.filter(item=>item.category===batch.category&&item.manualOnly))part.enabled=false;
          if(this.manualCategory===batch.category)this.manualCategory=null;
          this.categoryGapAt=finished+CATEGORY_GAP;this.persist();this.notify();
        }finally{batch.inFlight=false;}
    }
    async run(){
      if(this.loading||this.stopped)return;this.loading=true;this.error='';this.waitingOffline=false;this.notify();
      try{await this.worker();await this.topupWorker();}
      finally{
        this.loading=false;this.completed=this.batches.filter(b=>b.done).length;
        const failures=[...this.batches,...this.topups].filter(job=>!job.done&&job.error);this.error=failures.length?'Some activity is unavailable.':'';
        this.schedule();this.notify();await this.cacheQueue;
      }
    }
    schedule(){
      clearTimeout(this.retryTimer);this.retryTimer=null;this.retryAt=0;if(this.stopped||!this.attempted||!this.canRetry)return;
      this.waitingOffline=typeof navigator!=='undefined'&&navigator.onLine===false;if(!this.canRun())return;
      const batch=this.nextBatch(),pending=batch?[this.batchAt(batch)]:[],topups=this.batches.filter(batch=>!batch.manualOnly||batch.enabled||batch.done).every(item=>item.done)?this.topups.filter(job=>!job.done&&!job.terminal&&job.attempts<6).map(job=>Math.max(job.nextAt,this.nextTopupAt)):[];
      this.retryAt=Math.max(Math.min(...pending,...topups),window.AeonActivityApi.blockedUntil,window.AeonActivityApi.nextAt||0,Date.now()+10);

      this.retryTimer=setTimeout(()=>{this.retryTimer=null;void this.run();},Math.max(10,this.retryAt-Date.now()));
    }
  }
  window.AeonReadingFeed=ReadingFeed;
  window.AeonReadingQuery=readingQuery;
  window.AeonReadingTopupQuery=topupQuery;
})();
