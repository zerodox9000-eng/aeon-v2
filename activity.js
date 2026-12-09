/* Public AniList activity. All requests share a paced, conservative budget. */
(() => {
  const activityFields='id siteUrl status progress createdAt user{id name avatar{medium}} media{id type countryOfOrigin isAdult title{english romaji} coverImage{large} siteUrl}';
  function activityQuery(user,title,following,before,page){
    const declarations=['$page:Int!'],filters=['sort:ID_DESC'],variables={page};
    const titleScope=Boolean(title||following?.kind==='titles');
    if(!titleScope){declarations.push('$before:Int!');filters.push('type:MANGA_LIST','createdAt_lesser:$before');variables.before=before;}
    if(user){declarations.push('$userId:Int');filters.push('userId:$userId');variables.userId=user.id;}
    else if(following?.kind==='users'){declarations.push('$userIds:[Int]');filters.push('userId_in:$userIds');variables.userIds=following.ids;}
    if(title){declarations.push('$mediaId:Int');filters.push('mediaId:$mediaId');variables.mediaId=title.mediaId;}
    else if(following?.kind==='titles'){declarations.push('$mediaIds:[Int]');filters.push('mediaId_in:$mediaIds');variables.mediaIds=following.ids;}
    return {query:`query AeonActivity(${declarations.join(',')}){Page(page:$page,perPage:50){pageInfo{hasNextPage} activities(${filters.join(',')}){... on ListActivity{${activityFields}}}}}`,variables};
  }
  const DEFAULT_REQUEST_GAP_MS=3000;
  const REQUESTS_PER_MINUTE=30;
  let queue=Promise.resolve();
  const readBudget=()=>{try{return JSON.parse(localStorage.getItem('aeon-activity-budget')||'{}');}catch{return {};}};
  const writeBudget=value=>{try{localStorage.setItem('aeon-activity-budget',JSON.stringify(value));}catch{}};
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const COOLDOWN_FALLBACK_MS = [10000,30000,60000];
  const providerRetryAt = (headers,now) => {
    const retry = headers.get('Retry-After');
    const retryAt = retry && /^\d+$/.test(retry) ? now+Number(retry)*1000 : Date.parse(retry || '');
    const resetAt = Number(headers.get('X-RateLimit-Reset'))*1000;
    const validReset = resetAt > now && resetAt <= now+86400000 ? resetAt : 0;
    const next = Math.max(retryAt || 0,validReset);
    return next > now ? next : 0;
  };
  const rateLimitError = () => Object.assign(Error('AniList rate limit reached (HTTP 429). Try again after the cooldown.'),{status:429,retryable:true});
  const budgetUsage=()=>{
    const budget=readBudget(),now=Date.now(),limit=Math.max(1,Math.min(REQUESTS_PER_MINUTE,Number(budget.limit)||REQUESTS_PER_MINUTE));
    const sent=(Array.isArray(budget.sent)?budget.sent:[]).filter(t=>Number.isFinite(t)&&t>now-60000).sort((a,b)=>a-b);
    const available=Math.max(0,limit-sent.length);
    const pace=Math.ceil(60000/limit)+50;
    const nextAt=Math.max(budget.providerCooldownUntil||0,budget.nextAt||0,sent.length?sent.at(-1)+pace:0,available?0:sent[sent.length-limit]+60001);
    return {used:sent.length,available,limit,nextAt,sent,budget};
  };
  async function withBudgetLock(action){
    if(navigator.locks)return navigator.locks.request('aeon-activity-budget',action);
    const owner=Date.now()+':'+Math.random();
    // LAN HTTP does not expose Web Locks. A short storage lease coordinates tabs there.
    for(;;){
      let lease=null;try{lease=JSON.parse(localStorage.getItem('aeon-activity-budget-lock')||'null');}catch{}
      if(!lease||lease.expires<Date.now()){
        try{localStorage.setItem('aeon-activity-budget-lock',JSON.stringify({owner,expires:Date.now()+2000}));}catch{return action();}
        await delay(20);
        let current=null;try{current=JSON.parse(localStorage.getItem('aeon-activity-budget-lock')||'null');}catch{}
        if(current?.owner===owner){try{return action();}finally{try{if(JSON.parse(localStorage.getItem('aeon-activity-budget-lock')||'null')?.owner===owner)localStorage.removeItem('aeon-activity-budget-lock');}catch{}}}
      }
      await delay(35);
    }
  }
  const api={
    isEligibleMedia(media){return media?.type==='MANGA'&&(this.isCatalogueManhwa?this.isCatalogueManhwa(Number(media.id)):media.countryOfOrigin==='KR');},
    get blockedUntil(){return readBudget().providerCooldownUntil||0;},
    get nextAt(){return budgetUsage().nextAt;},
    get usage(){const {used,available,limit,nextAt}=budgetUsage();return {used,available,limit,nextAt};},
    request(query,variables,options={}){
      const cost=options.cost||1;
      const signal=options.signal;
      const cancelledError=()=>Object.assign(Error('Request cancelled.'),{name:'AbortError',code:'AEON_CANCELLED',retryable:false});
      const waitMs=ms=>new Promise((resolve,reject)=>{
        if(signal?.aborted)return reject(cancelledError());
        const onAbort=()=>{clearTimeout(timer);reject(cancelledError());};
        const timer=setTimeout(()=>{signal?.removeEventListener('abort',onAbort);resolve();},ms);
        signal?.addEventListener('abort',onAbort,{once:true});
      });
      const task=async()=>{
        if(signal?.aborted)throw cancelledError();
        let token;
        const timeout=Math.max(1000,Math.min(60000,Number(options.timeoutMs)||20000));
        for(;;){
          if(signal?.aborted)throw cancelledError();
          const slot=await withBudgetLock(()=>{
            const usage=budgetUsage(),now=Date.now(),flight=usage.budget.inFlight;
            if(flight?.until>now)return {wait:Math.min(250,flight.until-now)};
            if(cost>usage.limit)throw Error('This AniList query exceeds the current request budget.');
            const quotaAt=usage.available<cost ? usage.sent[usage.sent.length-usage.limit+cost-1]+60001 : 0;
            const nextAt=Math.max(usage.nextAt,quotaAt,!options.liveZone&&usage.budget.completedAt?usage.budget.completedAt+DEFAULT_REQUEST_GAP_MS:0);
            if(nextAt>now)return {wait:nextAt-now};
            const token=now+':'+Math.random();writeBudget({...usage.budget,sent:[...usage.sent,...Array(cost).fill(now)],inFlight:{token,until:now+timeout+3000}});return {token};
          });
          if(slot.token){token=slot.token;break;}
          if(!options.liveZone && slot.wait>61000)throw Error('Aeon is waiting for the AniList cooldown. Try again in '+Math.ceil(slot.wait/1000)+' seconds.');
          await waitMs(Math.min(slot.wait,60000));
        }
        const controller=new AbortController();
        const timeoutTimer=setTimeout(()=>controller.abort(Object.assign(Error('TimeoutError'),{name:'TimeoutError'})),timeout);
        const onAbort=()=>controller.abort(cancelledError());
        if(signal){
          if(signal.aborted)onAbort();
          else signal.addEventListener('abort',onAbort,{once:true});
        }
        try{
          const response=await fetch(window.AeonLocalActivityEnabled ? '/aeon-data/activity' : 'https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({query,variables}),signal:controller.signal});
          const advertised=Number(response.headers.get('X-RateLimit-Limit')),remaining=response.headers.get('X-RateLimit-Remaining');
          const updateRateLimit = throttled => withBudgetLock(()=>{
            const latest=readBudget();
            if(advertised>0)latest.limit=Math.min(30,advertised);
            if(throttled || remaining==='0'){
              const now=Date.now(),retryAt=providerRetryAt(response.headers,now);
              const step=Math.min(latest.cooldownFallbackStep||0,COOLDOWN_FALLBACK_MS.length-1);
              latest.providerCooldownUntil=Math.max(latest.providerCooldownUntil||0,retryAt||now+COOLDOWN_FALLBACK_MS[step]);
              if(!retryAt)latest.cooldownFallbackStep=Math.min(step+1,COOLDOWN_FALLBACK_MS.length-1);
            }else if(response.ok){
              delete latest.cooldownFallbackStep;
            }
            writeBudget(latest);
          });
          if(!response.ok){
            await updateRateLimit(response.status===429);
            if(response.status===429)throw rateLimitError();
            throw Object.assign(Error(response.status===404?'No AniList user found with that name.':'Could not reach AniList. Please try again.'),{status:response.status,retryable:response.status===408||response.status>=500});
          }
          const result=await response.json();
          const throttled=result.errors?.some(error=>error.status===429);
          await updateRateLimit(throttled);
          if(throttled)throw rateLimitError();
          if(result.errors?.length)throw Object.assign(Error(result.errors.some(e=>e.status===404)?'No AniList user found with that name.':'AniList could not load this. Please try again.'),{status:result.errors[0]?.status,retryable:result.errors.every(e=>!e.status||e.status===429||e.status>=500)});
          return result.data;
        }catch(error){
          if(signal?.aborted || error.code==='AEON_CANCELLED')throw cancelledError();
          if(options.liveZone && (['TimeoutError','AbortError','TypeError'].includes(error.name) || error instanceof SyntaxError)){
            const interrupted=error.name==='TypeError' || error instanceof SyntaxError;
            throw Object.assign(Error(interrupted?'The connection to AniList was interrupted.':'AniList took too long to respond.'),{
              code:'ANILIST_TRANSPORT',retryable:true,cause:error
            });
          }
          throw error;
        }finally{
          clearTimeout(timeoutTimer);
          signal?.removeEventListener('abort',onAbort);
          await withBudgetLock(()=>{const latest=readBudget(),now=Date.now();if(latest.inFlight?.token===token)delete latest.inFlight;latest.completedAt=now;if(!options.liveZone)latest.nextAt=Math.max(latest.nextAt||0,now+DEFAULT_REQUEST_GAP_MS);writeBudget(latest);});
        }
      };
      const result=queue.then(task,task);queue=result.catch(()=>{});return result;
    },
    async findUser(name,options){
      const numeric=/^\d+$/.test(String(name));
      const data=await this.request(numeric?'query AeonActivityUser($id:Int!){User(id:$id){id name}}':'query AeonActivityUser($name:String!){User(name:$name){id name}}',numeric?{id:Number(name)}:{name},options);
      if(!data?.User)throw Error('No AniList user found with that name.');return data.User;
    }
  };
  class ActivityFeed {
    constructor(user=null,title=null,following=null){
      this.user=user;this.title=title;this.following=following;try{this.refreshFinishedAt=user&&!title&&!following?Number(localStorage.getItem('aeon-activity-refresh-finished:'+user.id))||0:0;}catch{this.refreshFinishedAt=0;}this.cacheKey=following?'aeon-following-activity-v1:'+following.kind:'aeon-public-activity-'+(title&&!user?'v7':'v5')+':'+ (user?.id||'global')+':'+(title?.mediaId||'all');
      this.items=[];this.page=1;this.before=Math.floor(Date.now()/1000)+1;this.hasMore=true;this.loaded=false;this.loading=false;this.error='';this.retryAt=0;this.refreshAt=0;this.version=0;
      try{const cached=JSON.parse(sessionStorage.getItem(this.cacheKey));if(Array.isArray(cached?.items)&&Date.now()-cached.savedAt<15*60*1000){Object.assign(this,{loaded:true,continuousFromHead:cached.continuousFromHead===true,items:cached.items,page:cached.page,before:cached.before,hasMore:cached.hasMore,refreshAt:cached.refreshAt||0,updatedAt:cached.updatedAt||cached.savedAt,refreshedAt:cached.refreshedAt||cached.savedAt});if(following&&(cached.scopeIds||[]).join(',')!==following.ids.join(',')){this.items=this.items.filter(item=>following.ids.includes(following.kind==='users'?item.user?.id:item.media.id));this.needsRefresh=Boolean(following.ids.length);this.page=1;this.hasMore=Boolean(following.ids.length);}}}catch{}
    }
    async load(reset=false){
      if(this.loading||Date.now()<Math.max(this.retryAt,api.blockedUntil)||(reset&&Date.now()<this.refreshAt))return;
      this.loading=true;this.error='';this.version++;this.refreshAt=Date.now()+5000;
      const headRequest=reset||!this.loaded;
      const next=reset?{items:[],page:1,before:Math.floor(Date.now()/1000)+1,hasMore:true}:{items:[...this.items],page:this.page,before:this.before,hasMore:this.hasMore};
      const seen=new Set(next.items.map(x=>x.id));const start=next.items.length,followingAtStart=this.following;
      const target=this.title&&!this.user&&(reset||!this.loaded)?50:30,scanLimit=this.title?1:4;
      try{
        for(let scan=0;scan<scanLimit&&next.hasMore&&next.items.length-start<target;scan++){
          if(this.following!==followingAtStart)break;
          const request=activityQuery(this.user,this.title,this.following,next.before,next.page);
          const data=await api.request(request.query,request.variables);
          if(this.following!==followingAtStart)break;
          const page=data?.Page;if(!page)throw Error('Activity is unavailable right now.');
          for(const item of page.activities||[])if(api.isEligibleMedia(item?.media)&&(!this.user||item.user?.id===this.user.id)&&(!this.title||item.media.id===this.title.mediaId)&&(!this.following||this.following.ids.includes(this.following.kind==='users'?item.user?.id:item.media.id))&&!seen.has(item.id)){seen.add(item.id);next.items.push(item);}
          next.page++;next.hasMore=Boolean(page.pageInfo?.hasNextPage);
        }
        if(this.following!==followingAtStart)return;
        if(reset||!this.loaded)this.refreshedAt=Date.now();
        Object.assign(this,next);this.continuousFromHead=headRequest||this.continuousFromHead===true;this.needsRefresh=false;this.loaded=true;this.updatedAt=Date.now();
        try{sessionStorage.setItem(this.cacheKey,JSON.stringify({...next,continuousFromHead:this.continuousFromHead,scopeIds:this.following?.ids,savedAt:Date.now(),updatedAt:this.updatedAt,refreshedAt:this.refreshedAt,refreshAt:this.refreshAt}));}catch{}
      }catch(error){this.retryAt=api.blockedUntil;this.error=error.name==='TimeoutError'?'AniList took too long. Please try again.':error.message;}
      finally{if(headRequest){this.refreshFinishedAt=Date.now();if(this.user&&!this.title&&!this.following)try{localStorage.setItem('aeon-activity-refresh-finished:'+this.user.id,String(this.refreshFinishedAt));}catch{}}this.loading=false;this.version++;}
    }
  }
  class UserFavourites {
    constructor(user){
      this.user=user;this.items=[];this.page=1;this.hasMore=true;this.loaded=false;this.loading=false;this.error='';this.refreshAt=0;this.retryAt=0;this.version=0;
      this.cacheKey='aeon-user-favourites:'+user.id;
      try{const cached=JSON.parse(sessionStorage.getItem(this.cacheKey));if(cached&&Date.now()-cached.savedAt<15*60*1000)Object.assign(this,cached,{loaded:true});}catch{}
    }
    async load(reset=false){
      if(this.loading||Date.now()<api.blockedUntil||(reset&&Date.now()<this.refreshAt))return;
      this.loading=true;this.error='';this.refreshAt=Date.now()+5000;this.version++;
      try{
        const page=reset?1:this.page;
        const data=await api.request('query AeonUserFavourites($id:Int!,$page:Int!){User(id:$id){favourites{manga(page:$page,perPage:25){pageInfo{hasNextPage} nodes{id type countryOfOrigin isAdult}}}}}',{id:this.user.id,page});
        const result=data?.User?.favourites?.manga;if(!result)throw Error('Could not load this user\'s favourites.');
        const merged=reset?[]:[...this.items],seen=new Set(merged.map(t=>t.id));
        for(const media of result.nodes||[])if(api.isEligibleMedia(media)&&!seen.has(media.id)){seen.add(media.id);merged.push(media);}
        this.items=merged;this.page=page+1;this.hasMore=Boolean(result.pageInfo?.hasNextPage);this.loaded=true;
        try{sessionStorage.setItem(this.cacheKey,JSON.stringify({items:this.items,page:this.page,hasMore:this.hasMore,refreshAt:this.refreshAt,savedAt:Date.now()}));}catch{}
      }catch(error){this.retryAt=api.blockedUntil;this.error=error.message;}
      finally{this.loading=false;this.version++;}
    }
  }
  window.AeonUserFavourites=UserFavourites;
  window.AeonActivityApi=api;
  window.AeonActivityFeed=ActivityFeed;
})();
