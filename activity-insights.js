(() => {
  'use strict';
  const DAY=86400;
  // Daily records describe whole provider buckets. Never fill absent buckets with zero.
  function measure(media,period,anchor){
    if(period==='now')return {current:Number.isFinite(media?.trending)?media.trending:null,previous:null,delta:null,growth:null};
    const days=period==='week'?7:1, records=new Map((media?.trends?.nodes||[]).filter(n=>Number.isFinite(n.trending)).map(n=>[n.date,n.trending]));
    const sum=offset=>{let total=0;for(let i=offset;i<offset+days;i++){const value=records.get(anchor-i*DAY);if(value===undefined)return null;total+=value;}return total;};
    const current=sum(0),previous=sum(days),delta=current!==null&&previous!==null?current-previous:null;
    return {current,previous,delta,growth:delta!==null&&previous>0?delta/previous*100:null};
  }
  function chapterActivitySummary(items,mediaId,finalChapter=null,now=Math.floor(Date.now()/1000)){
    const cutoff=now-DAY;
    const sample=[...new Map(items.filter(item=>Number(item.media?.id)===Number(mediaId)&&Number.isFinite(item.createdAt)&&item.createdAt>=cutoff&&item.createdAt<=now).map(item=>[item.id,item])).values()].sort((a,b)=>b.createdAt-a.createdAt||b.id-a.id).slice(0,30);
    const latest=new Map(),seen=new Set(),timestamps=[];
    for(const item of sample){
      if(seen.has(item.id))continue;seen.add(item.id);
      if(Number.isFinite(item.createdAt))timestamps.push(item.createdAt);
      const completed=/^completed$/i.test((item.status||'').trim())&&Number.isFinite(finalChapter)&&finalChapter>0;
      if(!completed&&!/^(?:read|reread)\s+chapters?$/i.test((item.status||'').trim()))continue;
      const match=String(item.progress??'').trim().match(/^(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*[-\u2010-\u2015\u2212]\s*(\d+(?:,\d{3})*(?:\.\d+)?))?$/);
      if(!completed&&!match)continue;
      const start=completed?finalChapter:Number(match[1].replaceAll(',','')),chapter=completed?finalChapter:Number((match[2]||match[1]).replaceAll(',','')),userId=Number(item.user?.id);
      if(!Number.isFinite(chapter)||chapter<start||!Number.isSafeInteger(userId)||userId<=0||!Number.isFinite(item.createdAt))continue;
      const prior=latest.get(userId);
      if(!prior||item.createdAt>prior.createdAt||(item.createdAt===prior.createdAt&&item.id>prior.id))latest.set(userId,{chapter,createdAt:item.createdAt,id:item.id});
    }
    const counts=new Map();for(const item of latest.values())counts.set(item.chapter,(counts.get(item.chapter)||0)+1);
    const mostReaders=Math.max(0,...counts.values()),leaders=[...counts].filter(([,count])=>count===mostReaders).map(([chapter])=>chapter);
    const chapter=mostReaders>=5&&leaders.length===1?leaders[0]:null;
    const reason=!latest.size?'no-data':mostReaders<5?'no-common-chapter':leaders.length>1?'tied':null;
    return {chapter,readers:chapter===null?0:mostReaders,reason,totalReaders:latest.size,sampleSize:seen.size,oldest:timestamps.length?Math.min(...timestamps):null,newest:timestamps.length?Math.max(...timestamps):null};
  }
  window.AeonFinalChapter=local=>String(local?.status||'').toLowerCase()==='completed'&&Number.isFinite(Number(local.total_chapters))&&Number(local.total_chapters)>0?Number(local.total_chapters):null;
  window.AeonChapterActivitySummary=chapterActivitySummary;
  // A view of the shared records. It has no fetcher, cache or retry clock.
  class ActivityInsights {
    constructor(ids,store,categories){this.ids=ids.slice(0,650);this.store=store;this.categories=categories;}
    get items(){
      if(this.recordsVersion!==this.store.dataVersion){const ids=new Set(this.ids);this.records=this.store.media.filter(row=>ids.has(row.id));this.recordsVersion=this.store.dataVersion;}
      return this.records||[];
    }
    get loaded(){return this.items.length>0;}
    get loading(){return this.store.loading;}
    get version(){return this.store.version;}
    get refreshAt(){return this.store.refreshAt;}
    get retryAt(){return window.AeonActivityApi.blockedUntil||0;}
    get fetchedAt(){return Math.max(0,...this.ids.map(id=>this.store.mediaReceived?.get(id)||0));}
    get anchor(){if(this.anchorVersion!==this.store.dataVersion){const now=Math.floor(Date.now()/1000);this.anchorValue=Math.max(0,...this.items.flatMap(m=>(m.trends?.nodes||[]).map(n=>n.date).filter(date=>date+DAY<=now)))||null;this.anchorVersion=this.store.dataVersion;}return this.anchorValue;}
    get error(){return this.store.batches.some(batch=>this.categories.includes(batch.category)&&batch.error)?'Some title activity is unavailable.':'';}
    async load(reset=false){return this.store.refreshScope(this.categories,{force:reset});}
    measure(media,period){return measure(media,period,this.anchor);}
  }
  window.AeonActivityInsights=ActivityInsights;
  window.AeonMeasureActivity=measure;
})();
