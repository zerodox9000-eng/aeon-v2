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
  async function request(query,variables,cost=1) {
    for (let attempt=0; ;attempt++) {
      try {
        return await window.AeonActivityApi.request(query,variables,{liveZone:true,cost,timeoutMs:attempt ? 40000 : 20000});
      } catch (error) {
        if (!error.retryable || attempt===2) throw error;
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

  function summarize(rows, final, now=Math.floor(Date.now()/1000)) {
    const readers = new Set(), counts = new Map();
    const sample = uniqueActivities(rows.filter(item=>
      item.createdAt > now-LIVE_READER_WINDOW && item.createdAt <= now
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
      expiresAt:winner?.[1].expiresAt ?? null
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

  const TITLE_BATCH_SIZE = 50;

  const batches = function* (ids) {
    for (let offset=0;offset<ids.length;offset+=TITLE_BATCH_SIZE) {
      yield ids.slice(offset,offset+TITLE_BATCH_SIZE);
    }
  };

  async function collect(titleBatches, samples, metadata, failed, onProgress, windowBounds, sparseCandidates) {
    const retry = !sparseCandidates;
    for (const batch of titleBatches) {
      const batchIds = new Set(batch);
      // Exclude previously collected rows when re-querying a sparse group.
      const seen = retry ? [...new Set(batch.flatMap(id=>samples.get(id).map(row=>row.id)))] : [];
      for (const page of [1,2]) {
        const exclusion = seen.length ? ',id_not_in:$seen' : '';
        const declaration = seen.length ? ',$seen:[Int]' : '';
        const variables = {ids:batch,page,...windowBounds,...(seen.length ? {seen} : {})};
        let data;
        try {
          data = await request(
            'query AeonLiveTitles($ids:[Int],$page:Int!,$after:Int!,$before:Int!'+declaration+'){'+
            'sample:Page(page:$page,perPage:50){pageInfo{hasNextPage} activities(mediaId_in:$ids,type:MANGA_LIST,createdAt_greater:$after,createdAt_lesser:$before'+exclusion+',sort:ID_DESC){... on ListActivity{'+activityFields+' media{id status chapters}}}}}',
            variables);
        } catch (error) {
          if (!error.retryable) throw error;
          for (const id of batch) failed.add(id);
          onProgress({samples,metadata,batch:[],retry});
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
        for (const [id,rows] of grouped) samples.set(id,uniqueActivities([...samples.get(id),...rows]));
        onProgress({samples,metadata,batch,retry});
        if (!sample.pageInfo?.hasNextPage) break;
        if (page === 2 && sparseCandidates) for (const id of batch) sparseCandidates.add(id);
      }
    }
  }

  async function titleActivity(groups,onProgress) {
    const seen = new Set();
    const titleBatches = groups.flatMap(group=>{
      const ids = [];
      for (const id of group) {
        if (!validId(id) || seen.has(id)) continue;
        seen.add(id);
        ids.push(id);
      }
      return [...batches(ids)];
    });
    const samples = new Map(), metadata = new Map(), failed = new Set();
    const now = Math.floor(Date.now()/1000);
    const windowBounds = {after:now-LIVE_READER_WINDOW,before:now+1};
    const sparseCandidates = new Set();
    await collect(titleBatches,samples,metadata,failed,onProgress,windowBounds,sparseCandidates);
    const sparse = [...sparseCandidates].filter(id=>samples.get(id).length<50);
    await collect(batches(sparse),samples,metadata,failed,onProgress,windowBounds);
    return {samples,metadata,failed:[...failed]};
  }

  window.AeonLiveZone = {RECENT_HISTORY_LIMIT,TITLE_BATCH_SIZE,validId,chapterFor,finalChapter,summarize,history,hasMoreHistory,droppedTitles,titleActivity};
})();
