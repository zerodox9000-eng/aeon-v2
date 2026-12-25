/* Public AniList reading data for Live Zone. */
(() => {
  'use strict';

  const LIVE_READER_WINDOW = 86400;
  const RECENT_HISTORY_LIMIT = 200;
  const mediaFields = 'id chapters status siteUrl title{english romaji} coverImage{large}';
  const activityFields = 'id userId status progress createdAt';
  const newest = (a,b) => b.createdAt-a.createdAt || b.id-a.id;
  const uniqueActivities = (rows,limit=100) => [...new Map(rows.map(row=>[row.id,row])).values()].sort(newest).slice(0,limit);
  const validId = id => Number.isInteger(id) && id > 0 && id <= 2147483647;
  async function request(query,variables,cost=1,ensureActive,attempts=3) {
    for (let attempt=0; ;attempt++) {
      try {
        ensureActive?.();
        const result = await window.AeonActivityApi.request(query,variables,{liveZone:true,cost,timeoutMs:attempt ? 40000 : 20000,signal:ensureActive?.signal});
        ensureActive?.(true);
        return result;
      } catch (error) {
        if (error.code === 'AEON_CANCELLED' || !error.retryable || attempt===attempts-1) throw error;
        if (error.status!==429) await new Promise(resolve=>setTimeout(resolve,1000*2**attempt+Math.random()*250));
      }
    }
  }

  function chapterFor(item, finalChapter) {
    const status = (item.status || '').trim();
    if (/^completed$/i.test(status)) return finalChapter > 0 ? finalChapter : null;
    if (!/^(?:read|re-?read)\s+chapters?$/i.test(status)) return null;
    const match = String(item.progress ?? '').trim().match(/^(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*[-\u2010-\u2015\u2212]\s*(\d+(?:,\d{3})*(?:\.\d+)?))?$/);
    if (!match) return null;
    const start = Number(match[1].replaceAll(',',''));
    const end = Number((match[2] || match[1]).replaceAll(',',''));
    return Number.isFinite(end) && end >= start ? end : null;
  }

  function finalChapter(media,local) {
    return window.AeonFinalChapter(local) ?? (media?.status === 'FINISHED' ? media.chapters : null);
  }

  function summarize(rows, final, {recentOnly=true,now=Math.floor(Date.now()/1000)} = {}) {
    const readers = new Set(), counts = new Map();
    const sample = uniqueActivities(rows.filter(item=>
      item.createdAt <= now && (!recentOnly || item.createdAt > now-LIVE_READER_WINDOW)
    ));
    for (const item of sample) {
      const chapter = chapterFor(item,final);
      if (chapter === null || !validId(item.userId) || readers.has(item.userId)) continue;
      readers.add(item.userId);
      const tally = counts.get(chapter) || {readers:0,expiresAt:Infinity};
      tally.readers++;
      tally.expiresAt = Math.min(tally.expiresAt,item.createdAt+LIVE_READER_WINDOW);
      counts.set(chapter,tally);
    }
    const winner = [...counts].filter(([,tally])=>tally.readers>=5).sort(([a],[b])=>b-a)[0];
    return {
      chapter:winner?.[0] ?? null,
      readers:winner?.[1].readers ?? 0,
      sampleSize:sample.length,
      expiresAt:recentOnly ? winner?.[1].expiresAt ?? null : null
    };
  }

  const hasMoreHistory = snapshot => Boolean(snapshot &&
    (snapshot.rows.length > (snapshot.visibleCount ?? Infinity) ||
      (Number.isInteger(snapshot.nextPage) ? snapshot.nextPage > 0 : snapshot.rows.length)));

  async function history(account, previous = null) {
    if (previous && !hasMoreHistory(previous)) return previous;
    const id = typeof account === 'string'
      ? (await window.AeonActivityApi.findUser(account,{liveZone:true})).id
      : account;
    const rows = new Map((previous?.rows || []).map(row=>[row.id,row]));
    let user = previous?.user;
    // Older snapshots have no page cursor. Start at their oldest timestamp and merge overlap.
    const before = previous?.before ?? (previous?.rows.at(-1)?.createdAt ?? Math.floor(Date.now()/1000))+1;
    let page = previous?.nextPage ?? 1;
    for (let calls=0;page>0 && (previous ? calls<2 : rows.size<RECENT_HISTORY_LIMIT);calls++) {
      const profile = user ? '' : 'User(id:$id){id name siteUrl}';
      const data = await request(
        'query AeonLiveHistory($id:Int!,$page:Int!,$before:Int!){'+profile+
        ' Page(page:$page,perPage:50){pageInfo{hasNextPage} activities(userId:$id,createdAt_lesser:$before,type:MANGA_LIST,sort:ID_DESC){... on ListActivity{'+activityFields+' media{'+mediaFields+'}}}}}',
        {id,page,before});
      user ||= data?.User;
      if (!user) throw Error('AniList profile unavailable.');
      if (!Array.isArray(data?.Page?.activities)) throw Error('Reading history is unavailable.');
      for (const row of data.Page.activities) if (row?.media?.id) rows.set(row.id,row);
      page = data.Page.activities.length && data.Page.pageInfo?.hasNextPage && page<100 ? page+1 : 0;
    }
    return {user,rows:[...rows.values()].sort(newest),before,nextPage:page,
      visibleCount:previous ? Infinity : RECENT_HISTORY_LIMIT};
  }

  async function droppedTitles(id) {
    const ids = new Set();
    for (let chunk=1;;chunk++) {
      const data = await request(
        'query AeonLiveDropped($id:Int!,$chunk:Int!){MediaListCollection(userId:$id,type:MANGA,status:DROPPED,chunk:$chunk,perChunk:500){hasNextChunk lists{entries{mediaId status}}}}',
        {id,chunk});
      const collection = data?.MediaListCollection;
      if (!Array.isArray(collection?.lists)) throw Error('The dropped list is unavailable.');
      const entries = collection.lists.flatMap(list=>list.entries || []);
      for (const entry of entries) if (entry.status === 'DROPPED' && validId(entry.mediaId)) ids.add(entry.mediaId);
      if (!entries.length || !collection.hasNextChunk) return ids;
    }
  }

  function completionCutoff(now = new Date()) {
    const cutoff = new Date(now);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear()-1);
    return Math.floor(cutoff.getTime()/1000);
  }

  function isOldCatalogCompletion(title, cutoff) {
    if (title?.status !== 'completed' || title.published?.end_date_is_estimated) return false;
    const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(title.published?.end_date || '');
    if (!match) return false;
    const year = Number(match[1]), month = Number(match[2]) || 12;
    if (!year || month>12) return false;
    // For partial dates, exclude only when the entire known month or year is older.
    const lastDay = new Date(Date.UTC(year,month,0)).getUTCDate();
    const day = Number(match[3]) || lastDay;
    return day<=lastDay && Date.UTC(year,month-1,day)/86400000<Math.floor(cutoff/86400);
  }

  async function oldCompletedTitles(id, ensureActive) {
    const ids = new Set(), cutoff = completionCutoff();
    for (let chunk=1;;chunk++) {
      const data = await request(
        'query AeonLiveCompleted($id:Int!,$chunk:Int!){MediaListCollection(userId:$id,type:MANGA,status:COMPLETED,chunk:$chunk,perChunk:500){hasNextChunk lists{entries{mediaId status completedAt{year month day}}}}}',
        {id,chunk},1,ensureActive);
      const collection = data?.MediaListCollection;
      if (!Array.isArray(collection?.lists)) return null;
      const entries = collection.lists.flatMap(list=>list.entries || []);
      for (const entry of entries) {
        const {year,month,day} = entry.completedAt || {};
        if (entry.status !== 'COMPLETED' || !validId(entry.mediaId) || !year || !month || !day) continue;
        if (Date.UTC(year,month-1,day)/1000 <= cutoff) ids.add(entry.mediaId);
      }
      if (!entries.length || !collection.hasNextChunk) return ids;
    }
  }

  const TITLE_BATCH_SIZE = 50;
  const TITLE_SAMPLE_LIMIT = 20;
  const READING_NOW_SAMPLE_LIMIT = 100;
  const MIN_HOURLY_ACTIVITY = 5;
  const LEGACY_ACTIVITY_BOUNDS = {high:20,low:9};

  function readingNowTier(score, bounds = LEGACY_ACTIVITY_BOUNDS) {
    if (!(score>=MIN_HOURLY_ACTIVITY)) return -1;
    if (score>=bounds.high && score>bounds.low) return 0;
    if (score<=bounds.low && score<bounds.high) return 2;
    return 1;
  }

  function readingNowBounds(scores) {
    const sorted = [...scores].sort((a,b)=>b-a);
    if (!sorted.length) return undefined;
    const quarter = Math.max(1,Math.round(sorted.length/4));
    return {high:sorted[quarter-1],low:sorted.at(-quarter)};
  }

  async function readingNowActivityGroups(ids,ensureActive,onPage) {
    const groups = [[],[],[]], hourlyById = new Map();
    const scores = new Map();
    const unique = [...new Set(ids)].filter(validId);
    for (let page=1;page<=Math.ceil(unique.length/TITLE_BATCH_SIZE);page++) {
      const data = await request(
        'query AeonReadingNowHourly($ids:[Int],$page:Int!){Page(page:$page,perPage:50){pageInfo{hasNextPage} media(id_in:$ids,type:MANGA,sort:TRENDING_DESC){id trending}}}',
        {ids:unique,page},1,ensureActive);
      const result = data?.Page;
      if (!Array.isArray(result?.media)) throw Error('AniList hourly activity is unavailable.');
      let belowCutoff = false;
      const received = [];
      for (const title of result.media) {
        if (!(title.trending>=MIN_HOURLY_ACTIVITY)) belowCutoff = true;
        else if (!scores.has(title.id)) {
          scores.set(title.id,title.trending);
          received.push([title.id,title.trending]);
        }
      }
      onPage?.(received);
      if (belowCutoff || !result.pageInfo?.hasNextPage) break;
    }
    const ordered = [...scores.entries()].sort((a,b)=>b[1]-a[1]);
    const bounds = readingNowBounds(ordered.map(([,score])=>score));
    for (const [id,score] of ordered) {
      const tier = readingNowTier(score,bounds);
      groups[tier].push(id);
      hourlyById.set(id,score);
    }
    return {groups,hourlyById,bounds};
  }

  const batches = function* (ids, size = TITLE_BATCH_SIZE) {
    for (let offset=0;offset<ids.length;offset+=size) {
      yield ids.slice(offset,offset+size);
    }
  };

  async function* collect(group, samples, metadata, failed, exhausted, onProgress, windowBounds, qualifies, ensureActive, maxChecks = Infinity) {
    const recentOnly = windowBounds.after !== undefined;
    const afterFilter = recentOnly ? ',createdAt_greater:$after' : '';
    const afterDeclaration = recentOnly ? ',$after:Int!' : '';
    let batch = group, page = 1, checks = 0;
    while (batch.length) {
      checks += 1;
      const batchIds = new Set(batch);
      const seen = batch.flatMap(id=>(samples.get(id) || []).map(row=>row.id));
      const exclusion = seen.length ? ',id_not_in:$seen' : '';
      const declaration = seen.length ? ',$seen:[Int]' : '';
      const variables = {ids:batch,page,...windowBounds,...(seen.length ? {seen} : {})};
      let data;
      try {
        data = await request(
          'query AeonLiveTitles($ids:[Int],$page:Int!,$before:Int!'+afterDeclaration+declaration+'){'+
          'sample:Page(page:$page,perPage:50){pageInfo{hasNextPage} activities(mediaId_in:$ids,type:MANGA_LIST,createdAt_lesser:$before'+afterFilter+exclusion+',sort:ID_DESC){... on ListActivity{'+activityFields+' media{id status chapters}}}}}',
          variables,1,ensureActive);
      } catch (error) {
        if (!error.retryable) throw error;
        for (const id of batch) failed.add(id);
        break;
      }
      const sample = data?.sample;
      if (!Array.isArray(sample?.activities)) throw Error('Title activity is unavailable.');
      for (const id of batch) if (!samples.has(id)) samples.set(id,[]);
      const grouped = new Map();
      for (const row of sample.activities) {
        const id = row?.media?.id;
        if (!batchIds.has(id)) continue;
        metadata.set(id,row.media);
        if (!grouped.has(id)) grouped.set(id,[]);
        grouped.get(id).push(row);
      }
      let added = 0;
      for (const [id,rows] of grouped) {
        const previous = samples.get(id);
        const entries = uniqueActivities([...previous,...rows],TITLE_SAMPLE_LIMIT);
        samples.set(id,entries);
        added += entries.length-previous.length;
      }
      const hasNext = Boolean(sample.pageInfo?.hasNextPage);
      if (!hasNext) for (const id of batch) exhausted.add(id);
      const completed = hasNext ? batch.filter(id=>{
        const rows = samples.get(id);
        return rows.length>=TITLE_SAMPLE_LIMIT || qualifies(id,rows,metadata.get(id));
      }) : batch;
      await onProgress({samples,metadata,batch:completed,received:true,sampled:[...grouped.keys()]});
      if (completed.length===batch.length || checks>=maxChecks) break;
      const finished = new Set(completed);
      batch = batch.filter(id=>!finished.has(id));
      // Empty or short results can still have a next page.
      page = added ? 1 : page+1;
      if (page>100) {
        for (const id of batch) failed.add(id);
        break;
      }
      yield;
    }
  }

  // Reading Now only: turn recent public list progress into the existing
  // consensus input shape. The activity timeline continues to use ListActivity.
  const readingListFields = 'id userId progress updatedAt status media{id status chapters}';
  const readingListFilter = 'status_in:[CURRENT,REPEATING,COMPLETED],sort:UPDATED_TIME_DESC';
  function readingListActivity(row,windowBounds) {
    const updatedAt = Number(row?.updatedAt);
    if (!Number.isFinite(updatedAt) || updatedAt >= windowBounds.before ||
        (windowBounds.after !== undefined && updatedAt <= windowBounds.after)) return null;
    if (!validId(row?.id) || !validId(row?.userId) || !validId(row?.media?.id)) return null;
    const progress = Number(row.progress);
    if (Number.isFinite(progress) && progress > 0) return {
      id:row.id,userId:row.userId,status:row.status === 'REPEATING' ? 'reread chapter' : 'read chapter',
      progress:String(progress),createdAt:updatedAt,media:row.media
    };
    if (row.status === 'COMPLETED') return {id:row.id,userId:row.userId,status:'completed',progress:null,createdAt:updatedAt,media:row.media};
    return null;
  }

  async function* collectReadingList(group,samples,metadata,failed,exhausted,onProgress,windowBounds,qualifies,ensureActive,maxChecks) {
    let batch = group, page = 1, perPage = 50, checks = 0;
    const prefixById = new Map();
    while (batch.length) {
      checks++;
      const batchIds = new Set(batch);
      let data;
      try {
        data = await request(
          'query AeonReadingNowList($ids:[Int],$page:Int!,$perPage:Int!){sample:Page(page:$page,perPage:$perPage){pageInfo{hasNextPage} mediaList(mediaId_in:$ids,'+readingListFilter+'){'+readingListFields+'}}}',
          {ids:batch,page,perPage},1,ensureActive);
      } catch(error) {
        if (!error.retryable) throw error;
        for (const id of batch) failed.add(id);
        break;
      }
      const sample = data?.sample;
      if (!Array.isArray(sample?.mediaList)) throw Error('Title list progress is unavailable.');
      const grouped = new Map();
      let reachedCutoff = false;
      for (const id of batch) if (!samples.has(id)) samples.set(id,[]);
      for (const row of sample.mediaList) {
        const rawId = row?.media?.id;
        if (batchIds.has(rawId) && validId(row.id)) {
          if (!prefixById.has(rawId)) prefixById.set(rawId,new Set());
          prefixById.get(rawId).add(row.id);
        }
        if (windowBounds.after !== undefined && row?.updatedAt <= windowBounds.after) reachedCutoff = true;
        const activity = readingListActivity(row,windowBounds), id = activity?.media.id;
        if (!activity || !batchIds.has(id)) continue;
        metadata.set(id,activity.media);
        if (!grouped.has(id)) grouped.set(id,[]);
        grouped.get(id).push(activity);
      }
      for (const [id,rows] of grouped) samples.set(id,uniqueActivities([...(samples.get(id)||[]),...rows],READING_NOW_SAMPLE_LIMIT));
      const hasNext = Boolean(sample.pageInfo?.hasNextPage) && !reachedCutoff;
      if (!hasNext) for (const id of batch) exhausted.add(id);
      const completed = hasNext ? batch.filter(id=>{
        const rows = samples.get(id);
        return rows.length>=READING_NOW_SAMPLE_LIMIT || qualifies(id,rows,metadata.get(id));
      }) : batch;
      await onProgress({samples,metadata,batch:completed,received:true,sampled:[...grouped.keys()]});
      if (completed.length===batch.length || checks>=maxChecks) break;
      const finished = new Set(completed);
      // A smaller batch still has a known prefix of already fetched rows.
      // Choose the largest next coverage with offset no later than that prefix,
      // minimizing overlap without skipping any known-unfetched rows.
      batch = batch.filter(id=>!finished.has(id));
      const prefix = batch.reduce((total,id)=>total+(prefixById.get(id)?.size || 0),0);
      let bestEnd = -1;
      for (let size=50;size>=1;size--) {
        const offset = Math.floor(prefix/size)*size, end = offset+size;
        if (end > bestEnd) {
          bestEnd = end; perPage = size; page = offset/size+1;
        }
      }
      if(page>100){for(const id of batch)failed.add(id);break;}
      yield;
    }
  }

  async function individualTitleActivities(ids, samples, metadata, windowBounds, ensureActive) {
    const recentOnly = windowBounds.after !== undefined;
    const declarations = ids.map((_,i)=>'$id'+i+':Int!');
    const variables = {...windowBounds};
    const fields = ids.map((id,i)=>{
      variables['id'+i] = id;
      return 's'+i+':Page(page:1,perPage:20){activities(mediaId_in:[$id'+i+'],type:MANGA_LIST,createdAt_lesser:$before'+
        (recentOnly ? ',createdAt_greater:$after' : '')+',sort:ID_DESC){... on ListActivity{'+activityFields+' media{id status chapters}}}}';
    });
    const data = await request(
      'query AeonLiveSingleTitles('+[...declarations,'$before:Int!',...(recentOnly ? ['$after:Int!'] : [])].join(',')+'){'+fields.join(' ')+'}',
      variables,1,ensureActive,1);
    const unavailable = new Set();
    ids.forEach((id,i)=>{
      const result = data?.['s'+i]?.activities;
      if (!Array.isArray(result)) { unavailable.add(id); return; }
      const rows = result.filter(row=>row?.media?.id === id);
      if (rows[0]?.media) metadata.set(id,{...metadata.get(id),...rows[0].media});
      samples.set(id,uniqueActivities([...(samples.get(id) || []),...rows],TITLE_SAMPLE_LIMIT));
    });
    return unavailable;
  }

  async function titleActivity(groups,onProgress,{recentOnly=true,qualifies,ensureActive,batchSize=TITLE_BATCH_SIZE,maxChecks=Infinity,sequential=false,retryRemaining=false,individualFallback=false,onSharedBatchComplete,scheduleFallback,onBatchComplete,onTitleComplete,chapterSource="activities"}) {
    const useIndividualFallback = chapterSource !== "mediaList" && individualFallback;
    const seen = new Set();
    const batchesByGroup = groups.map(group=>{
      const ids = [];
      for (const id of group) {
        if (!validId(id) || seen.has(id)) continue;
        seen.add(id);
        ids.push(id);
      }
      return [...batches(ids,batchSize)];
    });
    const samples = new Map(), metadata = new Map(), failed = new Set(), exhausted = new Set();
    const now = Math.floor(Date.now()/1000);
    const windowBounds = {before:now+1};
    if (recentOnly) windowBounds.after = now-LIVE_READER_WINDOW;
    const runGroupBatches = async titleBatches=>{
      const finishBatch = async batch=>{
        if (useIndividualFallback || onTitleComplete) {
          const unresolved = useIndividualFallback ? batch.filter(id=>!qualifies(id,samples.get(id) || [],metadata.get(id))) : [];
          let cursor = 0;
          for (const id of batch) {
            if (useIndividualFallback && !qualifies(id,samples.get(id) || [],metadata.get(id))) {
              const lookupIds = unresolved.slice(cursor,cursor+4);
              if (lookupIds[0] === id) {
                cursor += lookupIds.length;
                try {
                  const unavailable = await individualTitleActivities(lookupIds,samples,metadata,windowBounds,ensureActive);
                  for (const lookupId of lookupIds) {
                    if (unavailable.has(lookupId)) failed.add(lookupId);
                    else failed.delete(lookupId);
                  }
                } catch (error) {
                  if (error.code === 'AEON_CANCELLED' || ensureActive?.signal?.aborted) throw error;
                  for (const lookupId of lookupIds) failed.add(lookupId);
                }
              }
            }
            await onTitleComplete?.({id,samples,metadata,failed});
          }
        }
        await onBatchComplete?.({batch,samples,metadata,failed});
      };
      const tier = titleBatches.map(batch=>
        ({batch,stream:(chapterSource === "mediaList" ? collectReadingList : collect)(batch,samples,metadata,failed,exhausted,onProgress,windowBounds,qualifies,ensureActive,maxChecks)})
      );
      if (sequential || useIndividualFallback || onSharedBatchComplete || onBatchComplete || onTitleComplete) {
        for (const {batch,stream} of tier) {
          while (!(await stream.next()).done) {}
          await onSharedBatchComplete?.({batch,samples,metadata,failed});
          if (scheduleFallback) await scheduleFallback(()=>finishBatch(batch));
          else await finishBatch(batch);
        }
      } else {
        while (tier.length) {
          const item = tier.shift();
          if (!(await item.stream.next()).done) tier.push(item);
        }
      }
    };
    for (const titleBatches of batchesByGroup) await runGroupBatches(titleBatches);
    if (retryRemaining) {
      const remaining = [];
      for (const id of seen) {
        if (exhausted.has(id) || failed.has(id)) continue;
        const rows = samples.get(id) || [];
        if (rows.length >= TITLE_SAMPLE_LIMIT || qualifies(id,rows,metadata.get(id))) continue;
        remaining.push(id);
      }
      if (remaining.length) await runGroupBatches([...batches(remaining,batchSize)]);
    }
    return {samples,metadata,failed:[...failed]};
  }

  const RECOMMENDATIONS_QUERY =
    'query AeonLiveRecommendations($mediaId:Int){' +
    'p1:Page(page:1,perPage:50){...ListPage}' +
    'p2:Page(page:2,perPage:50){...ListPage}' +
    'p3:Page(page:3,perPage:50){...ListPage}' +
    'p4:Page(page:4,perPage:50){...ListPage}' +
    'p5:Page(page:5,perPage:50){...ListPage}' +
    'p6:Page(page:6,perPage:50){...ListPage}' +
    '}' +
    'fragment ListPage on Page{' +
    'mediaList(mediaId:$mediaId,sort:SCORE_DESC){' +
    'score(format:POINT_100)' +
    'user{id favourites{manga(page:1,perPage:25){nodes{id favourites countryOfOrigin title{english romaji}}}}}' +
    '}' +
    '}';

  async function relatedManhwa(mediaId) {
    if (!validId(mediaId)) throw Error('Enter a valid AniList manga ID.');
    const data = await request(RECOMMENDATIONS_QUERY,{mediaId},1);
    const pages = ['p1','p2','p3','p4','p5','p6'].map(key=>data?.[key]?.mediaList);
    if (pages.every(page=>!Array.isArray(page))) throw Error('Recommendations are unavailable right now.');
    const entries = pages.flatMap(page=>Array.isArray(page) ? page : []);
    const seenUsers = new Set(), candidates = new Map();
    let fanCount = 0;
    for (const entry of entries) {
      const userId = entry?.user?.id;
      if ((entry?.score ?? 0)<70 || !validId(userId) || seenUsers.has(userId)) continue;
      seenUsers.add(userId);
      const favs = entry.user.favourites?.manga?.nodes;
      if (!Array.isArray(favs) || !favs.some(m=>m?.id===mediaId)) continue;
      fanCount += 1;
      const seenInUser = new Set();
      for (const m of favs) {
        if (!m || m.id===mediaId || m.countryOfOrigin!=='KR' || !(m.favourites>0) || seenInUser.has(m.id)) continue;
        seenInUser.add(m.id);
        let candidate = candidates.get(m.id);
        if (!candidate) {
          candidate = {
            id:m.id,
            title:m.title?.english || m.title?.romaji || ('AniList title '+m.id),
            globalFavs:m.favourites,
            shared:0
          };
          candidates.set(m.id,candidate);
        }
        candidate.shared += 1;
      }
    }
    const items = [...candidates.values()]
      .filter(candidate=>candidate.shared>=2)
      .map(candidate=>({...candidate,score:(candidate.shared**2)/candidate.globalFavs}))
      .sort((a,b)=>b.score-a.score || b.shared-a.shared || a.id-b.id);
    return {mediaId,fanCount,entryCount:entries.length,items};
  }

  window.AeonLiveZone = {RECENT_HISTORY_LIMIT,TITLE_BATCH_SIZE,TITLE_SAMPLE_LIMIT,READING_NOW_SAMPLE_LIMIT,validId,chapterFor,finalChapter,summarize,history,hasMoreHistory,droppedTitles,oldCompletedTitles,completionCutoff,isOldCatalogCompletion,titleActivity,readingNowTier,readingNowBounds,readingNowActivityGroups,relatedManhwa};
})();
