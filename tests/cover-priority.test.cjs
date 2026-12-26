const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const current=fs.readFileSync('cover-loader.js','utf8'),baseline=execFileSync('git',['show','97a08db5df6495b2a8e362942ba0d7436deab220:cover-loader.js'],{encoding:'utf8'});
const scale=30;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,Math.max(1,ms/scale)));
const title=id=>({id,cover:'https://images.mangabaka.dev/cover/'+id});
const img=()=>({isConnected:true});
function harness(code,{response=()=>({delay:4000,status:200}),disk=new Map()}={}){
  const realStart=performance.now(),now=()=>Math.round((performance.now()-realStart)*scale);
  const clock=class extends Date{static now(){return 1700000000000+now();}};
  const starts=[],completed=[],aborted=[];
  const timer=(f,d)=>setTimeout(f,Math.max(1,d/scale));
  const cache={match:async u=>disk.has(u)?new Response(disk.get(u)):undefined,
    put:async(u,r)=>disk.set(u,await r.blob()),delete:async u=>disk.delete(u),keys:async()=>[...disk.keys()]};
  const window={AEON_CDN_COVERS_MODE:true};
  const fetch=(url,{signal,priority})=>{
    const path=new URL(url).pathname,encoded=path.split('/').at(-1);
    const raw=path.includes('imgproxy')?Buffer.from(encoded,'base64url').toString():url;
    const id=Number(raw.match(/\/cover\/(\d+)$/)?.[1]),density=Number(path.match(/@([23])\//)?.[1])||0;
    const call={id,density,priority,at:now(),url};starts.push(call);
    const {delay=4000,status=200,retryAfter}=response(call);
    return new Promise((resolve,reject)=>{
      const t=timer(()=>{completed.push({...call,at:now(),status});resolve({ok:status===200,status,headers:{get:n=>n==='Retry-After'?retryAfter:null},blob:async()=>new Blob(['image'])});},delay);
      const abort=()=>{clearTimeout(t);aborted.push({...call,at:now()});reject(new DOMException('cancel','AbortError'));};
      if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
    });
  };
  vm.runInNewContext(code,{window,location:{href:'https://example.com/aeon-v2/'},URL,Blob,Response,createImageBitmap:async()=>({width:460,height:660,close(){}}),caches:{open:async()=>cache},setTimeout:timer,clearTimeout,fetch,AbortController,DOMException,document:{images:[]},btoa,atob,Date:clock,console});
  return {store:window.AeonCoverStore,now,starts,completed,aborted,disk};
}
async function scrollScenario(code){
 const h=harness(code),loaded=[];
 const enqueue=(id,priority)=>h.store.load(title(id),img(),2,priority).then(()=>loaded.push({id,at:h.now()}),()=>{});
 for(let i=1;i<=45;i++)enqueue(i,'high');
 await sleep(1000);const scrollAt=h.now();
 for(let i=46;i<=57;i++)enqueue(i,'high');
 await sleep(15000);
 const newStarts=h.starts.filter(x=>x.id>=46),newLoaded=loaded.filter(x=>x.id>=46);
 return {started:new Set(newStarts.map(x=>x.id)).size,loaded:newLoaded.length,
   firstStartMs:newStarts.length?newStarts[0].at-scrollAt:null,
   firstLoadedMs:newLoaded.length?newLoaded[0].at-scrollAt:null,
   lastLoadedMs:newLoaded.length?newLoaded.at(-1).at-scrollAt:null};
}
async function main(){
 const old=await scrollScenario(baseline),fixed=await scrollScenario(current);
 assert.equal(old.loaded,0);assert.equal(fixed.started,12);assert.equal(fixed.loaded,12);
 console.log('Rapid scroll, 12 visible covers, simulated 4s CDN latency:',JSON.stringify({before:old,after:fixed},null,2));
 {
   const h=harness(current),a=img(),b=img();
   for(let i=1;i<=20;i++)h.store.warm(title(i),2,'low');
   const waiting=h.store.load(title(80),a,2,'low');
   await sleep(300);
   assert.equal(h.starts.filter(x=>x.priority==='low').length,4);
   const promoted=h.store.load(title(80),b,2,'high');
   h.store.setPriority(80,a,2,'high');
   await sleep(300);
   assert.equal(h.starts.filter(x=>x.id===80&&x.density===2).length,1);
   assert.equal(h.starts.find(x=>x.id===80).priority,'high');
   h.store.release(80,a,2);
   const [one,two]=await Promise.all([waiting,promoted]);assert.equal(one,two);
   console.log('PASS: background capped; queued cover promoted; duplicate consumers share one request and cover survives one consumer leaving.');
 }
 {
   const h=harness(current),a=img();
   const p=h.store.load(title(91),a,2,'high').catch(e=>e.name);
   await sleep(300);h.store.release(91,a,2);
   assert.equal(await p,'AbortError');await sleep(1500);
   assert.equal(h.starts.filter(x=>x.id===91).length,1);
   assert.equal(h.aborted.filter(x=>x.id===91).length,1);
   console.log('PASS: offscreen obsolete demand cancels, without creating fallback requests.');
 }
 {
   const h=harness(current,{response:call=>({delay:call.density===2?8000:100,status:200})});
   const result=await h.store.load(title(92),img(),2,'high');
   assert.equal(h.store.source(result).includes('@3/'),true);
   const primary=h.starts.find(x=>x.density===2),fallback=h.starts.find(x=>x.density===3);
   assert.ok(fallback.at-primary.at>=800&&fallback.at-primary.at<=1500);
   console.log('PASS: 2x primary, ~1s 3x hedge, first valid wins; no repeated same URL.');
 }
 {
   const h=harness(current,{response:()=>({delay:100,status:200})});
   assert.equal(await h.store.warm(title(93),2,'low'),true);
   const before=h.starts.length;await h.store.load(title(93),img(),2,'high');
   assert.equal(h.starts.length,before);
   await sleep(500);assert.ok(h.disk.size>0);const fresh=harness(current,{disk:h.disk});
   await fresh.store.load(title(93),img(),2,'high');
   assert.equal(fresh.starts.length,0);
   console.log('PASS: warmed cover reuses memory; new document reuses persistent cache without a network request.');
 }
 {
   let limited=false;const h=harness(current,{response:c=>{if(c.id===94&&!limited){limited=true;return{delay:100,status:429,retryAfter:'2'};}return{delay:100,status:200};}});
   h.store.load(title(94),img(),2,'high').catch(()=>{});
   await sleep(300);
   const next=h.store.load(title(95),img(),2,'high');
   await sleep(500);assert.equal(h.starts.some(x=>x.id===95),false);
   await next;
   const limit=h.completed.find(x=>x.status===429);
   assert.ok(h.starts.find(x=>x.id===95).at>=limit.at+1800);
   console.log('PASS: Retry-After delays new network jobs; no bypass of the throttle.');
 }
 console.log('ALL COVER SCHEDULER TESTS PASSED');
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});
