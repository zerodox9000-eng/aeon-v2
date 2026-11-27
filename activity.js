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
  let queue=Promise.resolve();
  const readBudget=()=>{try{return JSON.parse(localStorage.getItem('aeon-activity-budget')||'{}');}catch{return {};}};
  const writeBudget=value=>{try{localStorage.setItem('aeon-activity-budget',JSON.stringify(value));}catch{}};
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const budgetUsage=()=>{
    const budget=readBudget(),now=Date.now(),limit=Math.max(1,Math.floor(Math.min(30,Number(budget.limit)||30)*.8));
    const sent=(Array.isArray(budget.sent)?budget.sent:[]).filter(t=>Number.isFinite(t)&&t>now-60000).sort((a,b)=>a-b);
    const available=Math.max(0,limit-sent.length);
    const nextAt=Math.max(budget.blockedUntil||0,budget.nextAt||0,budget.completedAt?budget.completedAt+3000:sent.length?sent[sent.length-1]+3000:0,available?0:sent[sent.length-limit]+60001);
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
    get blockedUntil(){return readBudget().blockedUntil||0;},
    get nextAt(){return budgetUsage().nextAt;},
    get usage(){const {used,available,limit,nextAt}=budgetUsage();return {used,available,limit,nextAt};},
    request(query,variables,options={}){
      const task=async()=>{
        let token;
        const timeout=Math.max(1000,Math.min(60000,Number(options.timeoutMs)||20000));
        for(;;){
          const slot=await withBudgetLock(()=>{
            const usage=budgetUsage(),now=Date.now(),flight=usage.budget.inFlight;
            if(flight?.until>now)return {wait:Math.min(250,flight.until-now)};
            if(usage.nextAt>now)return {wait:usage.nextAt-now};
            const token=now+':'+Math.random();writeBudget({...usage.budget,sent:[...usage.sent,now],inFlight:{token,until:now+timeout+3000}});return {token};
          });
          if(slot.token){token=slot.token;break;}
          if(slot.wait>61000)throw Error('AniList is busy. Please try again later.');
          await delay(slot.wait);
        }
        try{
          const response=await fetch(window.AeonLocalActivityEnabled ? '/aeon-data/activity' : 'https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(timeout)});
          const advertised=Number(response.headers.get('X-RateLimit-Limit')),reset=Number(response.headers.get('X-RateLimit-Reset'))*1000,remaining=response.headers.get('X-RateLimit-Remaining');
          await withBudgetLock(()=>{const latest=readBudget();if(advertised>0)latest.limit=Math.min(30,advertised);if(response.status===429||(remaining!==null&&Number(remaining)<=Math.ceil((latest.limit||30)*.2)))latest.blockedUntil=Math.max(latest.blockedUntil||0,reset,Date.now()+Math.max(60,Number(response.headers.get('Retry-After'))||60)*1000);writeBudget(latest);});
          if(response.status===429)throw Object.assign(Error('AniList is busy. Try again in a minute.'),{status:429,retryable:true});
          if(!response.ok)throw Object.assign(Error(response.status===404?'No AniList user found with that name.':'Could not reach AniList. Please try again.'),{status:response.status,retryable:response.status===408||response.status>=500});
          const result=await response.json();
          if(result.errors?.length)throw Object.assign(Error(result.errors.some(e=>e.status===404)?'No AniList user found with that name.':'AniList could not load this. Please try again.'),{status:result.errors[0]?.status,retryable:result.errors.every(e=>!e.status||e.status===429||e.status>=500)});
          return result.data;
        }finally{
          await withBudgetLock(()=>{const latest=readBudget(),now=Date.now(),limit=Math.max(1,Math.floor(Math.min(30,Number(latest.limit)||30)*.8));if(latest.inFlight?.token===token)delete latest.inFlight;latest.completedAt=now;latest.nextAt=Math.max(latest.nextAt||0,now+Math.max(3000,Math.ceil(60000/limit)));writeBudget(latest);});
        }
      };
      const result=queue.then(task,task);queue=result.catch(()=>{});return result;
    },
    async findUser(name){
      const numeric=/^\d+$/.test(String(name));
      const data=await this.request(numeric?'query AeonActivityUser($id:Int!){User(id:$id){id name}}':'query AeonActivityUser($name:String!){User(name:$name){id name}}',numeric?{id:Number(name)}:{name});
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
