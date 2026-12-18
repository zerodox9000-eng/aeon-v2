/* Live Zone uses the V2 shell, cover cards and existing feed placements. */
window.AeonInstallLiveZone = function(Preview,{el,button,icon,image,titles,updateDateLabel,animateOwned,DETAIL_EASING}) {
  const api = window.AeonLiveZone;
  const storageKey = 'aeon-live-zone-v1';
  const LIVE_TITLES_PER_FEED = 200;
  const LIVE_ZONE_PAGE_SIZE = 60;
  const RECOMMENDATION_LIMIT = 12;
  const READING_NOW_FILTERS = [[-1,'All'],[0,'High'],[1,'Medium'],[2,'Low']];
  const READING_NOW_STEP_MS = 1000;
  const READING_NOW_BATCH_SIZE = 10;
  const READING_NOW_MAX_CHECKS = 5;
  const READING_NOW_STALE_MS = 5*60*1000;

  function snapshotStore(mode, action) {
    return new Promise((resolve,reject)=>{
      const open = indexedDB.open('aeon-live-zone',1);
      open.onupgradeneeded = ()=>open.result.createObjectStore('snapshots');
      open.onerror = ()=>reject(open.error);
      open.onsuccess = ()=>{
        const db = open.result;
        const transaction = db.transaction('snapshots',mode);
        const request = action(transaction.objectStore('snapshots'));
        transaction.oncomplete = ()=>{db.close();resolve(request.result);};
        transaction.onabort = ()=>{db.close();reject(transaction.error);};
      };
    });
  }

  const updatedLabel = time => time ? 'Updated '+new Date(time).toLocaleString([],{
    month:'short',day:'numeric',hour:'numeric',minute:'2-digit'
  }) : '';

  const tabs = [['list','Reading now'],['history','You'],['recommendations','Recommendations']];
  const youTabs = [['history','Activity'],['catchup','Catch up']];
  const topTabOrder = ['list','history','recommendations'];

  function parseAniListMangaId(value) {
    const raw = String(value || '').trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) {
      const id = Number(raw);
      return api.validId(id) ? id : null;
    }
    const match = raw.match(/anilist\.co\/manga\/(\d+)/i);
    if (!match) return null;
    const id = Number(match[1]);
    return api.validId(id) ? id : null;
  }

  Object.assign(Preview.prototype,{
    liveZoneState() {
      if (!this.liveZone) {
        let settings;
        try { settings = JSON.parse(localStorage.getItem(storageKey)); } catch {}
        this.liveZone = {
          enabled:settings?.enabled === true,
          name:typeof settings?.name === 'string' ? settings.name : null,
          id:api.validId(settings?.id) ? settings.id : null,
          view:'history',
          columns:settings?.columns === 3 ? 3 : 2,
          statuses:{}, updated:{}
        };
        const state = this.liveZone;
        state.restoring = true;
        state.ready = snapshotStore('readonly',store=>store.get('live-zone')).then(saved=>{
          if (!saved) return;
          state.trending = saved.trending;
          state.recommendations = saved.recommendations;
          state.updated = saved.updated || {};
          if (saved.id === state.id) {
            Object.assign(state,{history:saved.history,catchup:saved.catchup,droppedIds:saved.droppedIds,oldCompletedIds:saved.oldCompletedIds});
          }
          this.scheduleLiveZoneExpiry();
        }).catch(()=>{}).finally(()=>{
          state.restoring = false;
          this.redrawLiveZone();
        });
      }
      return this.liveZone;
    },
    saveLiveZone() {
      const {enabled,id,name,columns} = this.liveZoneState();
      try { localStorage.setItem(storageKey,JSON.stringify({enabled,id,name,columns})); } catch {}
    },
    installLiveZoneSettings(doc) {
      const session = [...doc.querySelectorAll('.settings-page .settings-section > .section-title')]
        .find(title=>title.textContent.trim()==='Session')?.parentElement;
      if (!session || doc.querySelector('.aeon-live-zone-settings')) return;
      const state = this.liveZoneState();
      const toggle = button('',null,'switch');
      toggle.append(el('span','switch-thumb'));
      toggle.setAttribute('role','switch');
      toggle.setAttribute('aria-label','Enable Live Zone');
      const row = el('div','setting-row',[el('strong','','Enable Live Zone'),toggle]);
      const input = el('input');
      input.type = 'text';
      input.name = 'anilist-account';
      input.autocomplete = 'off';
      input.autocapitalize = 'none';
      input.spellcheck = false;
      input.required = true;
      input.value = state.name ?? state.id ?? '';
      const save = button('Save account',null,'button');
      const feedback = el('p','tiny muted');
      feedback.setAttribute('role','status');
      const form = el('div','aeon-live-zone-account-form',[
        el('label','setting-stack',[el('strong','','AniList username or user ID'),input]),save,feedback
      ]);
      const sync = ()=>{
        toggle.setAttribute('aria-checked',String(state.enabled));
        toggle.classList.toggle('on',state.enabled);
        form.hidden = !state.enabled;
      };
      toggle.onclick = ()=>{
        state.enabled = !state.enabled;
        if (!state.enabled) void this.cancelReadingNowRun();
        this.saveLiveZone();
        this.renderBottomNav();
        this.scheduleLiveZoneExpiry();
        sync();
      };
      const saveAccount = async ()=>{
        const account = input.value.trim();
        if (!account || (/^\d+$/.test(account) && !api.validId(Number(account)))) {
          feedback.textContent = 'Enter an AniList username or a valid user ID.';
          return;
        }
        await state.ready;
        if (state.busy) {
          feedback.textContent = 'Wait for the current Live Zone request to finish.';
          return;
        }
        if (this.readingNowRun) await this.cancelReadingNowRun();
        state.busy = true;
        save.disabled = true;
        input.disabled = true;
        feedback.textContent = 'Looking up AniList account...';
        try {
          const user = await window.AeonActivityApi.findUser(account,{liveZone:true});
          if (user.id !== state.id) {
            Object.assign(state,{history:null,catchup:null,droppedIds:null,oldCompletedIds:null});
            for (const view of ['history','catchup']) {
              delete state.updated[view];
              delete state.statuses[view];
            }
          }
          Object.assign(state,{id:user.id,name:user.name});
          this.saveLiveZone();
          this.redrawLiveZone();
          input.value = user.name;
          feedback.textContent = 'Saved '+user.name+'.';
          await this.saveLiveZoneResults();
        } catch (error) {
          feedback.textContent = error.message || 'Could not save the AniList account.';
        } finally {
          state.busy = false;
          input.disabled = false;
          save.disabled = false;
          if (this.route.type === 'live-zone') this.updateLiveZoneControls();
        }
      };
      save.onclick = saveAccount;
      input.onkeydown = event=>{
        if (event.key !== 'Enter') return;
        event.preventDefault();
        void saveAccount();
      };
      sync();
      session.after(el('section','settings-section aeon-live-zone-settings',[
        el('h2','section-title',['Live Zone',el('span','aeon-live-zone-experimental','Experimental')]),row,form
      ]));
    },
    saveLiveZoneResults(options = {}) {
      const state = this.liveZoneState();
      const {id,history,catchup,droppedIds} = state;
      const {trending=state.readingNowDraft?.displayReady ? state.readingNowDraft : state.trending,
        updated=state.updated,oldCompletedIds=state.readingNowDraft?.oldCompletedIds ?? state.oldCompletedIds,
        recommendations=state.recommendations} = options;
      return snapshotStore('readwrite',store=>store.put({id,trending,history,catchup,droppedIds,oldCompletedIds,recommendations,updated},'live-zone'));
    },
    redrawLiveZone() {
      for (const entry of this.pages.values()) if (entry.type === 'live-zone') entry.signature = null;
      if (this.route.type === 'live-zone' && !this.route.query) {
        this.route.y = this.body.scrollTop;
        this.renderBody();
      }
    },
    liveZoneChoices(label, options, selected, choose) {
      const group = el('div','updates-tabs live-zone-segments');
      group.setAttribute('role','group');
      group.setAttribute('aria-label',label);
      for (const [id,name] of options) {
        const choice = button(name,()=>choose(id),selected===id ? 'active' : '');
        choice.setAttribute('aria-pressed',String(selected===id));
        group.append(choice);
      }
      return group;
    },
    liveZoneListBatches() {
      const bands = new Map();
      for (const row of this.readingCandidates({perFeedLimit:LIVE_TITLES_PER_FEED})) {
        if (!bands.has(row.band)) bands.set(row.band,[]);
        bands.get(row.band).push(row);
      }
      const picked = [], seen = new Set();
      for (let offset=0;offset<LIVE_TITLES_PER_FEED;offset+=api.TITLE_BATCH_SIZE) {
        for (const feed of bands.values()) {
          const batch = [];
          for (const {mediaId,local} of feed.slice(offset,offset+api.TITLE_BATCH_SIZE)) {
            if (seen.has(mediaId)) continue;
            seen.add(mediaId);
            batch.push({media:{id:mediaId},local});
          }
          if (batch.length) picked.push(batch);
        }
      }
      return picked;
    },
    liveZoneOldCompletedIds(completedIds = this.liveZoneState().oldCompletedIds) {
      const state = this.liveZoneState();
      const excluded = new Set(completedIds);
      const seen = new Set(), cutoff = api.completionCutoff();
      for (const activity of state.history?.rows ?? []) {
        const id = activity.media.id;
        if (seen.has(id)) continue;
        seen.add(id);
        if (/^completed$/i.test((activity.status || '').trim()) && activity.createdAt <= cutoff) excluded.add(id);
      }
      return excluded;
    },
    async loadLiveZoneCompletedTitles(ensureActive) {
      const state = this.liveZoneState();
      if (!state.id) return state.oldCompletedIds;
      try {
        return (await api.oldCompletedTitles(state.id,ensureActive)) ?? state.oldCompletedIds;
      } catch (error) {
        if (error.status !== 403 && error.status !== 404) throw error;
        return state.oldCompletedIds;
      }
    },
    liveZoneListRows() {
      const excluded = this.liveZoneOldCompletedIds(this.liveZone?.readingNowDraft?.oldCompletedIds);
      const cutoff = api.completionCutoff();
      return this.liveZoneListBatches().flat().filter(row=>
        !excluded.has(row.media.id) && !api.isOldCatalogCompletion(row.local,cutoff)
      );
    },
    liveZoneCatchupRows() {
      const state = this.liveZoneState();
      const excluded = this.liveZoneOldCompletedIds();
      const cutoff = api.completionCutoff();
      return this.liveZoneHistoryRows(api.RECENT_HISTORY_LIMIT).filter(row=>
        !excluded.has(row.media.id) && !api.isOldCatalogCompletion(row.local,cutoff) &&
        !state.droppedIds?.has(row.media.id) && !/\bdropped\b/i.test(row.activity?.status || '')
      );
    },
    liveZoneUnread(row,summary) {
      if (row.chapter == null || summary?.chapter == null) return null;
      return Math.max(0,Number((summary.chapter-row.chapter).toFixed(3)));
    },
    liveZoneHistoryRows(limit = Infinity) {
      const byMedia = new Map(), localByMedia = this.activityTitles();
      const history = this.liveZoneState().history;
      const events = (history?.rows || []).slice(0,Math.min(limit,history?.visibleCount ?? Infinity));
      for (const item of events) {
        const media = item.media, local = localByMedia.get(media.id);
        const chapter = api.chapterFor(item,api.finalChapter(media,local));
        const first = byMedia.get(media.id);
        if (!first) byMedia.set(media.id,{media,local,chapter,activity:item});
        else if (first.chapter === null && chapter !== null) first.chapter = chapter;
      }
      return [...byMedia.values()];
    },
    liveZoneSummaryFor(snapshot,row) {
      const id = row.media.id, sample = snapshot?.samples.get(id);
      if (!sample) return null;
      const media = snapshot.metadata.get(id) || row.media;
      const recentOnly = snapshot===this.liveZone?.trending || snapshot===this.liveZone?.readingNowDraft;
      return api.summarize(sample.slice(0,api.TITLE_SAMPLE_LIMIT),api.finalChapter(media,row.local),{recentOnly});
    },
    liveZoneBadge(poster,personal) {
      poster.querySelector('.live-zone-badge')?.remove();
      if (!personal) return;
      const badge = el('span','live-zone-badge live-zone-history-overlay');
      const blur = el('span','live-zone-history-blur');
      blur.setAttribute('aria-hidden','true');
      badge.append(blur);

      const range = personal.range;
      const action = el('span','live-zone-history-action',personal.label);
      if (range) {
        if (range.length > 7) badge.classList.add('live-zone-history-overlay-compact');
        const unit = el('span','live-zone-history-unit',personal?.unit || 'Ch.');
        const value = el('strong','live-zone-history-range',range);
        const line = el('span','live-zone-history-line',[
          action,...(personal?.unit ? [value,unit] : [unit,value])
        ]);
        if (personal?.unit) line.classList.add('with-trailing-unit');
        badge.append(line);
      } else {
        badge.append(el('strong','live-zone-chapter',personal.label));
      }
      poster.append(badge);
    },
    scheduleLiveZoneExpiry() {
      clearTimeout(this.liveZoneExpiryTimer);
      const state = this.liveZone;
      if (!state?.enabled) return;
      const localByMedia = this.activityTitles();
      let expiry = Infinity;
      const snapshot = state.trending;
      if (!snapshot) return;
      for (const id of snapshot.samples.keys()) {
        const summary = this.liveZoneSummaryFor(snapshot,{media:{id},local:localByMedia.get(id)});
        if (summary?.expiresAt != null) expiry = Math.min(expiry,summary.expiresAt);
      }
      if (!Number.isFinite(expiry)) return;
      this.liveZoneExpiryTimer = setTimeout(()=>{
        this.updateVisibleLiveZoneCommunity(state.view);
        this.scheduleLiveZoneExpiry();
      },Math.max(1,expiry*1000-Date.now()));
    },
    async refreshLiveZone(view = this.liveZoneState().view, moreHistory = false) {
      const state = this.liveZoneState();
      await state.ready;
      if (!state.enabled) return;
      if (view === 'recommendations') return this.refreshRecommendations();
      if (moreHistory && !api.hasMoreHistory(state.history)) return;
      const account = state.id;
      if (view === 'list' ? !this.liveZoneListRows().length : !account) return;
      if (state.busy || (view === 'list' && this.readingNowRun)) return;
      if (view === 'list') return this.refreshReadingNow();
      const visit = this.route;
      const statusKey = view;
      state.busy = true;
      const catchup = view === 'catchup';
      if (catchup) {
        state.catchupDraft = {samples:new Map(),metadata:new Map()};
        if (this.isLiveZoneCommunityVisible(view)) {
          this.route.liveCommunityLimit = LIVE_ZONE_PAGE_SIZE;
          this.body.scrollTop = 0;
          this.redrawLiveZone();
        }
      }
      const showStatus = text=>{
        state.statuses[statusKey] = text;
        if (this.route.type === 'live-zone') {
          const status = this.body.querySelector('[data-live-zone-status]');
          if (status?.dataset.liveZoneStatus === statusKey) status.textContent = text;
        }
      };
      showStatus(moreHistory ? 'Loading older activity\u2026' : view === 'catchup' ? 'Loading title activity\u2026' : 'Contacting AniList\u2026');
      this.updateLiveZoneControls();
      let hasUpdatedSnapshot = false, catchupHasActivity = false;
      try {
        if (view === 'history') {
          state.history = await api.history(account,moreHistory ? state.history : null);
          if (moreHistory && this.route === visit && state.view === view) {
            visit.liveHistoryLimit = (visit.liveHistoryLimit ?? LIVE_ZONE_PAGE_SIZE)+LIVE_ZONE_PAGE_SIZE;
          }
        }
        if (view === 'catchup') {
          if (!state.history || (state.history.visibleCount == null && state.history.rows.length < api.RECENT_HISTORY_LIMIT && api.hasMoreHistory(state.history))) {
            state.history = await api.history(state.id);
            hasUpdatedSnapshot = true;
          }
          try {
            state.droppedIds = await api.droppedTitles(state.id);
            hasUpdatedSnapshot = true;
          } catch (error) {
            // A private list is unavailable to the public API. Use saved and recent dropped statuses.
            if (error.status !== 403 && error.status !== 404) throw error;
          }
          state.oldCompletedIds = await this.loadLiveZoneCompletedTitles();
          this.updateVisibleLiveZoneCommunity(view);
          const ids = this.liveZoneCatchupRows().map(row=>row.media.id);
          const localByMedia = this.activityTitles();
          const working = state.catchupDraft;
          const checked = new Set();
          const snapshot = await api.titleActivity([ids],async ({samples,metadata,batch,received,sampled=[]})=>{
            for (const id of batch) checked.add(id);
            const updatedIds = new Set([...batch,...sampled]);
            if (updatedIds.size) {
              hasUpdatedSnapshot = true;
              for (const id of updatedIds) {
                working.samples.set(id,samples.get(id));
                if (metadata.has(id)) working.metadata.set(id,metadata.get(id));
              }
              if (received && sampled.length) catchupHasActivity = true;
              if (catchupHasActivity) {
                state.catchup = working;
                state.updated.catchup = Date.now();
                await this.saveLiveZoneResults().catch(()=>{});
              }
              this.updateVisibleLiveZoneCommunity(view);
            }
            showStatus('Checked '+checked.size+' of '+ids.length+' titles\u2026');
          },{
            recentOnly:false,
            qualifies:(id,rows,media)=>
              api.summarize(rows,api.finalChapter(media,localByMedia.get(id)),{recentOnly:false}).chapter != null
          });
          if (!snapshot.failed.length || catchupHasActivity) {
            state.catchup = snapshot;
            state.updated.catchup = Date.now();
          } else {
            throw Error('Catch up refresh interrupted. Tap Refresh to try again.');
          }
        }
        if (view === 'history') state.updated[statusKey] = Date.now();
        showStatus(this.liveZoneUpdatedStatus(view));
        try { await this.saveLiveZoneResults(); } catch {
          showStatus('Updated, but this browser could not save the results.');
        }
      } catch (error) {
        if (error instanceof TypeError && !error.code) console.error('Live Zone could not render the update.',error);
        showStatus(catchup ? this.liveZoneUpdatedStatus(view) : error.code === 'ANILIST_TRANSPORT' ? error.message+' Tap Refresh to try again.'
          : error.status >= 500 ? 'AniList returned HTTP '+error.status+'. Refresh to try again.'
          : error instanceof TypeError ? 'Live Zone could not update the display.'
          : error.message || 'Could not load AniList data.');
        if (hasUpdatedSnapshot) await this.saveLiveZoneResults().catch(()=>{});
      } finally {
        state.busy = false;
        if (catchup) {
          state.catchupDraft = null;
          this.catchupNeedsSync = true;
          this.resumeLiveZoneCommunityDisplay();
          this.updateLiveZoneControls();
        } else this.redrawLiveZone();
      }
    },
    async refreshReadingNow() {
      const state = this.liveZoneState();
      const draft = {samples:new Map(),metadata:new Map(),eligibleIds:new Set(),readyIds:new Set(),
        hourlyById:new Map(),orderIds:[],displayReady:false,coversReady:false,hourlyComplete:false};
      const controller = new AbortController();
      const run = {lastResponseAt:Date.now(),committing:false,completedTitles:0,controller};
      this.readingNowRun = run;
      const ensureActive = responseReceived=>{
        if (this.readingNowRun !== run || run.committing || this.isReadingNowRunStale(run)) {
          throw Error('Reading now refresh expired');
        }
        if (responseReceived) {
          run.lastResponseAt = Date.now();
          if (!run.firstResponse) {
            run.firstResponse = true;
            draft.displayReady = true;
            state.readingNowRevealed = new Set();
            state.updated.list = Date.now();
            for (const [tier] of READING_NOW_FILTERS.slice(1)) state.updated['list:'+tier] = state.updated.list;
            this.showReadingNowDetail('Loading titles and chapters in background');
            if (this.isLiveZoneCommunityVisible('list')) this.redrawLiveZone();
            else this.readingNowNeedsSync = true;
          }
        }
      };
      ensureActive.signal = controller.signal;
      state.readingNowDraft = draft;
      state.readingNowRevealed = null;
      state.statuses.list = '';
      this.readingNowNeedsSync = false;
      if (this.route.type === 'live-zone' && state.view === 'list') {
        this.route.liveCommunityLimit = LIVE_ZONE_PAGE_SIZE;
        this.body.scrollTop = 0;
        this.redrawLiveZone();
      }
      this.showReadingNowDetail('Waiting for AniList to respond');
      this.updateLiveZoneControls();
      try {
        const completedTask = this.loadLiveZoneCompletedTitles(ensureActive);
        run.rows = this.liveZoneListRows();
        const hourlyUpdatedAt = Date.now();
        draft.hourlyReceivedAt = hourlyUpdatedAt;
        const pending = [];
        let hourlyDone = false, hourlyError = null, wake, allowedIds = null;
        const notify = ()=>{const resolve = wake; wake = null; resolve?.();};
        const hourlyTask = api.readingNowActivityGroups(run.rows.map(row=>row.media.id),ensureActive,rows=>{
          for (const [id,score] of rows) {
            if (allowedIds && !allowedIds.has(id)) continue;
            draft.eligibleIds.add(id);
            draft.hourlyById.set(id,score);
            draft.orderIds.push(id);
            pending.push(id);
          }
          notify();
          if (run.allowedReady) this.updateVisibleLiveZoneCommunity('list');
        }).then(()=>{
          draft.bounds = api.readingNowBounds([...draft.hourlyById.values()]);
          draft.hourlyComplete = true;
        },error=>{hourlyError = error;}).finally(()=>{hourlyDone = true; notify();});
        draft.oldCompletedIds = await completedTask;
        ensureActive();
        run.rows = this.liveZoneListRows();
        allowedIds = new Set(run.rows.map(row=>row.media.id));
        for (const id of draft.eligibleIds) {
          if (!allowedIds.has(id)) {
            draft.eligibleIds.delete(id);
            draft.hourlyById.delete(id);
          }
        }
        draft.orderIds = draft.orderIds.filter(id=>allowedIds.has(id));
        for (let i=pending.length-1;i>=0;i--) if (!allowedIds.has(pending[i])) pending.splice(i,1);
        if (draft.hourlyComplete) draft.bounds = api.readingNowBounds([...draft.hourlyById.values()]);
        run.allowedReady = true;
        this.updateVisibleLiveZoneCommunity('list');
        this.showReadingNowDetail('Loading titles and chapters in background');
        const localByMedia = this.activityTitles();
        const failed = new Set();
        const background = [];
        let releaseFallback;
        const sharedPhaseDone = new Promise(resolve=>{releaseFallback = resolve;});
        let fallbackChain = Promise.resolve();
        const scheduleFallback = work=>{
          const next = fallbackChain.then(()=>sharedPhaseDone).then(()=>{ensureActive();return work();});
          fallbackChain = next.catch(()=>{});
          return next;
        };
        try {
          while (pending.length || !hourlyDone) {
            while (pending.length < READING_NOW_BATCH_SIZE && !hourlyDone) {
              await new Promise(resolve=>{wake = resolve;});
            }
            ensureActive();
            if (!pending.length) break;
            const batchIds = pending.splice(0,READING_NOW_BATCH_SIZE);
            let resolveShared, rejectShared;
            const sharedReady = new Promise((resolve,reject)=>{resolveShared = resolve; rejectShared = reject;});
            const task = api.titleActivity([batchIds],async ({samples,metadata,sampled=[]})=>{
              ensureActive();
              for (const id of sampled) {
                draft.samples.set(id,samples.get(id) || []);
                if (metadata.has(id)) draft.metadata.set(id,metadata.get(id));
              }
              if (sampled.length) this.updateVisibleLiveZoneCommunity('list');
            },{
              batchSize:READING_NOW_BATCH_SIZE,maxChecks:READING_NOW_MAX_CHECKS,
              sequential:true,individualFallback:true,ensureActive,scheduleFallback,
              qualifies:(id,rows,media)=>api.summarize(rows,api.finalChapter(media,localByMedia.get(id))).chapter != null,
              onSharedBatchComplete:()=>{
                ensureActive();
                if (!draft.coversReady) {
                  draft.coversReady = true;
                  this.updateVisibleLiveZoneCommunity('list');
                }
                resolveShared();
              },
              onTitleComplete:async ({id,samples,metadata,failed:failedIds})=>{
                ensureActive();
                draft.samples.set(id,samples.get(id) || []);
                if (metadata.has(id)) draft.metadata.set(id,metadata.get(id));
                if (failedIds.has(id)) failed.add(id);
                draft.readyIds.add(id);
                run.completedTitles++;
                if (draft.displayReady) {
                  this.showReadingNowDetail('Loading chapters in background');
                  this.updateVisibleLiveZoneCommunity('list');
                }
              },
              onBatchComplete:async ()=>{
                ensureActive();
                state.statuses.list = this.liveZoneUpdatedStatus('list');
                for (const [tier] of READING_NOW_FILTERS.slice(1)) delete state.statuses['list:'+tier];
                if (draft.displayReady) {
                  run.checkpoint = this.saveReadingNowDraft(draft,hourlyUpdatedAt);
                  await run.checkpoint;
                }
              }
            });
            background.push(task.then(result=>({result}),error=>{rejectShared(error);return {error};}));
            await sharedReady;
          }
          await hourlyTask;
          if (hourlyError) throw hourlyError;
        } finally {
          releaseFallback();
        }
        const results = await Promise.all(background);
        const error = results.find(item=>item.error)?.error;
        if (error) throw error;
        if (draft.displayReady) this.updateVisibleLiveZoneCommunity('list');
        ensureActive();
        draft.failed = [...failed];
      } catch {
        await this.finishReadingNowRun(run,true);
        return;
      }
      await this.finishReadingNowRun(run,draft.failed.length>0);
    },
    isReadingNowRunStale(run) {
      return !run.committing && Date.now()-run.lastResponseAt >= READING_NOW_STALE_MS;
    },
    async saveReadingNowDraft(draft, updatedAt = draft?.hourlyReceivedAt || Date.now()) {
      const state = this.liveZoneState();
      const {oldCompletedIds,...trending} = draft;
      const updated = {...state.updated,list:updatedAt};
      for (const [tier] of READING_NOW_FILTERS.slice(1)) updated['list:'+tier] = updatedAt;
      let saved = true;
      try { await this.saveLiveZoneResults({trending,updated,oldCompletedIds}); }
      catch { saved = false; }
      return {trending,updated,oldCompletedIds,saved};
    },
    cancelReadingNowRun() {
      const run = this.readingNowRun;
      if (!run) return Promise.resolve();
      run.controller?.abort();
      return this.finishReadingNowRun(run,true);
    },
    finishReadingNowRun(run,interrupted) {
      if (this.readingNowRun !== run) return Promise.resolve();
      if (run.finishPromise) return run.finishPromise;
      run.committing = true;
      run.controller?.abort();
      const state = this.liveZoneState();
      run.finishPromise = (async ()=>{
        const keepResults = !interrupted || Boolean(run.firstResponse);
        if (keepResults) {
          const draft = state.readingNowDraft;
          draft.displayReady = true;
          if (!draft.bounds) draft.bounds = api.readingNowBounds([...draft.hourlyById.values()]);
          draft.hourlyComplete = true;
          await run.checkpoint;
          const {trending,updated,oldCompletedIds,saved} = await this.saveReadingNowDraft(state.readingNowDraft);
          Object.assign(state,{trending,updated,oldCompletedIds});
          state.statuses.list = saved ? this.liveZoneUpdatedStatus('list') : 'Updated, but this browser could not save the results.';
          for (const [tier] of READING_NOW_FILTERS.slice(1)) {
            if (saved) delete state.statuses['list:'+tier];
            else state.statuses['list:'+tier] = state.statuses.list;
          }
        }
        this.readingNowRun = null;
        state.readingNowDraft = null;
        if (keepResults) {
          this.updateVisibleLiveZoneCommunity('list');
          this.showReadingNowDetail('');
        } else {
          state.readingNowRevealed = null;
          this.readingNowNeedsSync = false;
          this.readingNowOrder = null;
          state.statuses.list = this.liveZoneUpdatedStatus('list');
          for (const [tier] of READING_NOW_FILTERS.slice(1)) delete state.statuses['list:'+tier];
          this.showReadingNowDetail('');
          if (state.view === 'list') this.redrawLiveZone();
        }
        this.scheduleLiveZoneExpiry();
        this.updateLiveZoneControls();
      })();
      return run.finishPromise;
    },
    isLiveZoneCommunityVisible(view) {
      return !document.hidden && this.route.type === 'live-zone' && !this.route.query && this.liveZone?.view === view;
    },
    pauseReadingNowDisplay() {
      if (this.route.type === 'title' && this.stack?.at(-2)?.type === 'live-zone' && this.liveZone?.view === 'list') {
        this.readingNowDetailPaused = true;
      }
      if (this.readingNowOrder) this.readingNowNeedsSync = true;
      clearTimeout(this.readingNowStepTimer);
      this.readingNowStepTimer = null;
      this.readingNowOrder = null;
      if (this.readingNowNeedsSync) this.cancelLiveZoneSort();
    },
    resumeLiveZoneCommunityDisplay() {
      if (!document.hidden && this.readingNowRun && this.isReadingNowRunStale(this.readingNowRun)) {
        void this.finishReadingNowRun(this.readingNowRun,true);
        return;
      }
      if (!this.isLiveZoneCommunityVisible('list')) this.pauseReadingNowDisplay();
      if (this.isLiveZoneCommunityVisible('list') && this.readingNowNeedsSync) {
        this.syncLiveZoneCommunityDisplay('list');
      } else if (this.isLiveZoneCommunityVisible('catchup') && this.catchupNeedsSync) {
        this.syncLiveZoneCommunityDisplay('catchup');
      }
    },
    syncLiveZoneCommunityDisplay(view) {
      const grid = this.body.querySelector('.live-zone-grid');
      if (!grid) return;
      if (view === 'list') this.readingNowNeedsSync = false;
      else this.catchupNeedsSync = false;
      this.cancelLiveZoneSort();
      const scrollTop = this.body.scrollTop;
      const ranked = this.liveZoneCommunityState(view);
      if (view === 'list') {
        if (this.liveZoneState().readingNowRevealed && !this.readingNowDetailPaused) {
          this.liveZoneState().readingNowRevealed = new Set(ranked.map(row=>row.media.id));
        }
        this.readingNowDetailPaused = false;
        const visible = this.readingNowVisibleRows(ranked);
        const previous = [...grid.children].filter(node=>node.matches('[data-live-media-id]'));
        const byId = new Map(previous.map(card=>[Number(card.dataset.liveMediaId),card]));
        const next = visible.map(row=>{
          const card = byId.get(row.media.id);
          if (!card) return this.liveZoneCard(row,row.summary,view);
          this.updateLiveZoneCard(card,row,row.summary,view);
          return card;
        });
        if (next.length!==previous.length || next.some((card,index)=>card!==previous[index])) {
          grid.replaceChildren(...next);
          this.body.scrollTop = scrollTop;
        }
        this.syncReadingNowHeadings(grid,next);
        this.measureLiveZoneHistory?.(true);
        this.updateLiveZoneCommunityHint(view,next.length,ranked.length);
        if (next.length < ranked.length) this.queueReadingNowOrder(grid,ranked,next.length > 0);
        return;
      }
      const visible = this.liveZoneCommunityPage(view,grid,ranked);
      const previous = [...grid.children].filter(node=>node.matches('[data-live-media-id]'));
      const byId = new Map(previous.map(card=>[Number(card.dataset.liveMediaId),card]));
      const next = visible.map(row=>{
        const card = byId.get(row.media.id);
        if (!card) return this.liveZoneCard(row,row.summary,view);
        this.updateLiveZoneCard(card,row,row.summary,view);
        return card;
      });
      if (next.length!==previous.length || next.some((card,index)=>card!==previous[index])) {
        grid.replaceChildren(...next);
        this.body.scrollTop = scrollTop;
      }
      this.syncReadingNowHeadings(grid,next);
      this.measureLiveZoneHistory?.(true);
      this.updateLiveZoneCommunityHint(view,next.length,ranked.length);
      if (view === 'catchup') {
        const status = this.body.querySelector('[data-live-zone-status="catchup"]');
        if (status) status.textContent = this.liveZone.statuses.catchup || this.liveZoneUpdatedStatus(view);
      }
    },
    liveZoneUpdatedStatus(view, tier = -1) {
      const state = this.liveZoneState();
      const key = view === 'list' && tier>=0 ? 'list:'+tier : view;
      return updatedLabel(state.updated[key]);
    },
    updateLiveZoneControls() {
      const state = this.liveZoneState();
      const blocked = state.busy || (state.view === 'list' && Boolean(this.readingNowRun));
      for (const control of this.body.querySelectorAll('[data-live-control]')) {
        control.disabled = state.restoring || blocked || control.dataset.liveControl === 'unavailable';
      }
    },
    liveZoneCard(row,summary,view) {
      const media = row.media;
      const name = titles[row.local?.id]?.name || media.title?.english || media.title?.romaji || 'AniList title '+media.id;
      let card = row.local ? this.card(row.local.id) : null;
      if (!card) {
        card = el('a','cover-card');
        card.href = 'https://anilist.co/manga/'+media.id;
        card.target = '_blank';
        card.rel = 'noopener noreferrer';
        const poster = el('span','poster');
        if (media.coverImage?.large?.startsWith('https://')) {
          const cover = el('img');
          Object.assign(cover,{src:media.coverImage.large,alt:'',loading:'lazy'});
          poster.append(cover);
        }
        card.append(poster,el('span','book-title',name));
      }
      card.classList.add('live-zone-cover');
      if (view === 'history' && row.activity) card.dataset.returnKey = 'live-activity:'+row.activity.id;
      card.dataset.liveMediaId = media.id;
      this.updateLiveZoneCard(card,row,summary,view);
      return card;
    },
    updateLiveZoneCard(card,row,summary,view) {
      if (view === 'list') card.dataset.activityTier = row.activityTier;
      let personal = view === 'history' && row.activity ? this.ownActivityLabel(row.activity) : null;
      const unread = view === 'catchup' ? row.unread : null;
      if (unread !== null) personal = unread ? {label:'Unread',range:'+'+unread,unit:'ch.'} : {label:'Caught up'};
      if (view === 'list' && summary?.chapter != null) {
        personal = {label:'Readers on',range:String(summary.chapter),value:'chapter '+summary.chapter};
      }
      const key = JSON.stringify([view,personal?.label,personal?.range]);
      if (key === card.liveZoneBadgeKey) return;
      card.liveZoneBadgeKey = key;
      this.liveZoneBadge(card.querySelector('.poster'),personal);
      const announcement = unread ? [unread+' unread '+(unread===1?'chapter':'chapters')]
        : [personal?.label,personal?.value].filter(Boolean);
      card.setAttribute('aria-label',[card.querySelector('.book-title').textContent,...announcement].join(', '));
      return true;
    },
    liveZoneGrid(rows, view, columns) {
      const grid = el('div','title-grid live-zone-grid');
      grid.style.setProperty('--columns',columns);
      grid.dataset.columns = columns;
      for (const row of rows) grid.append(this.liveZoneCard(row,row.summary,view));
      if (view === 'list' && (this.route.readingNowTier ?? -1)===-1) {
        grid.dataset.readingNowGroups = '';
        this.syncReadingNowHeadings(grid);
      }
      return grid;
    },
    syncReadingNowHeadings(grid, cards = grid.querySelectorAll(':scope > [data-live-media-id]')) {
      if (!grid.hasAttribute('data-reading-now-groups')) return;
      for (const [tier,label] of READING_NOW_FILTERS.slice(1)) {
        const first = Array.from(cards).find(card=>Number(card.dataset.activityTier)===tier);
        const heading = grid.querySelector('[data-reading-now-heading="'+tier+'"]');
        if (!first) {
          heading?.remove();
          continue;
        }
        const node = heading ?? el('h4','updates-day-label reading-now-tier-heading',label+' activity');
        node.dataset.readingNowHeading = tier;
        if (node.nextElementSibling!==first) grid.insertBefore(node,first);
      }
    },
    liveZoneHistoryGroups(rows, columns, results = el('div','updates-results live-zone-history-results')) {
      results.dataset.columns = columns;
      const periods = new Map(), now = new Date();
      for (const row of rows) {
        const time = row.activity.createdAt;
        const period = Number.isFinite(time) ? updateDateLabel(new Date(time*1000),now) : 'Earlier activity';
        if (!periods.has(period)) periods.set(period,[]);
        periods.get(period).push(row);
      }
      const sections = new Map([...results.children].map(section=>[section.dataset.historyPeriod,section]));
      for (const [period,items] of periods) {
        const grid = sections.get(period)?.querySelector('.live-zone-grid');
        if (grid) {
          const cards = document.createDocumentFragment();
          for (const row of items) cards.append(this.liveZoneCard(row,null,'history'));
          grid.append(cards);
        } else {
          const section = el('section','updates-day',[
            el('h4','updates-day-label',period),this.liveZoneGrid(items,'history',columns)
          ]);
          section.dataset.historyPeriod = period;
          results.append(section);
        }
      }
      return results;
    },
    fitLiveZoneHistory(results) {
      let measuredWidth = 0;
      const measure = (force = false)=>{
        const width = results.clientWidth;
        if (!width || (!force && width === measuredWidth)) return;
        measuredWidth = width;
        const labels = [...results.querySelectorAll('.live-zone-history-line')];
        for (const label of labels) label.style.removeProperty('font-size');
        const text = document.createRange();
        const fits = labels.map(label=>{
          const action = label.querySelector('.live-zone-history-action');
          const [unit,range] = ['.live-zone-history-unit','.live-zone-history-range'].map(selector=>{
            text.selectNodeContents(label.querySelector(selector));
            return text.getBoundingClientRect().width;
          });
          // Reserve space on both sides without shifting the centered text.
          const required = Math.max(action.getBoundingClientRect().width,range+2*(unit+3));
          const available = label.clientWidth;
          return required > available && available > 1
            ? parseFloat(getComputedStyle(label).fontSize)*(available-1)/required
            : null;
        });
        labels.forEach((label,index)=>{
          if (fits[index] !== null) label.style.fontSize = fits[index]+'px';
        });
      };
      this.measureLiveZoneHistory = measure;
      this.liveZoneFitObserver = new ResizeObserver(()=>measure());
      this.liveZoneFitObserver.observe(results);
      measure();
    },
    animateLiveZoneTab(tabBar, direction) {
      const clock = {start:null};
      for (let panel = tabBar.nextElementSibling; panel; panel = panel.nextElementSibling) {
        if (panel.hidden) continue;
        const animation = animateOwned(panel,[
          {opacity:.45,transform:'translateX('+(direction*16)+'px)'},
          {opacity:1,transform:'translateX(0)'}
        ],{duration:260,easing:DETAIL_EASING,fill:'both'},clock);
        animation.onfinish = ()=>animation.cancel();
      }
    },
    cancelLiveZoneSort() {
      for (const animation of this.liveZoneSortAnimations || []) animation.cancel();
      this.liveZoneSortAnimations = [];
    },
    pickNextReadingNowRow(order, presentSet) {
      return order.find(row=>!presentSet.has(row.media.id)) || null;
    },
    readingNowVisibleRows(ranked) {
      const state = this.liveZoneState();
      if (!state.readingNowRevealed) return ranked;
      return ranked.filter(row=>state.readingNowRevealed.has(row.media.id));
    },
    liveZoneCommunityState(view, tierOverride) {
      const state = this.liveZoneState();
      const rows = view === 'list' ? this.readingNowRun?.rows ?? this.liveZoneListRows() : this.liveZoneCatchupRows();
      const snapshot = view === 'list' ? (state.readingNowDraft?.displayReady ? state.readingNowDraft : state.trending) : state.catchupDraft ?? state.catchup;
      const ranked = rows.filter(row=>{
        if (view !== 'list') return true;
        if (snapshot?.coversReady === false) return false;
        if (snapshot===state.readingNowDraft && !this.readingNowRun?.allowedReady) return false;
        if (snapshot?.eligibleIds) return snapshot.eligibleIds.has(row.media.id);
        return Boolean(snapshot?.samples?.has(row.media.id));
      }).map(row=>({...row,summary:this.liveZoneSummaryFor(snapshot,row)}));
      if (view === 'list') {
        const tier = tierOverride !== undefined ? tierOverride : (this.route.readingNowTier ?? -1);
        if (tier!==-1 && snapshot?.hourlyComplete === false) return [];
        const score = row=>snapshot?.hourlyById?.get(row.media.id) ?? 0;
        const order = new Map((snapshot?.orderIds || []).map((id,index)=>[id,index]));
        return ranked
          .map(row=>({...row,activityTier:api.readingNowTier(score(row),snapshot?.bounds)}))
          .filter(row=>tier===-1 || row.activityTier===tier)
          .sort((a,b)=>score(b)-score(a) || (order.get(a.media.id) ?? 0)-(order.get(b.media.id) ?? 0));
      }
      return ranked.map(row=>({...row,unread:this.liveZoneUnread(row,row.summary)}))
        .filter(row=>row.unread !== null)
        .sort((a,b)=>b.unread-a.unread);
    },
    updateLiveZoneCommunityHint(view, count, totalCount) {
      if (totalCount !== undefined) {
        const total = this.body.querySelector('[data-live-zone-title-count]');
        if (total) total.textContent = totalCount+' '+(totalCount===1 ? 'title' : 'titles');
      }
      const hint = this.body.querySelector('[data-live-zone-community-hint]');
      if (!hint) return;
      const state = this.liveZoneState();
      hint.hidden = count>0 || (view === 'list' && Boolean(this.readingNowRun));
      if (hint.hidden) return;
      hint.textContent = view === 'list'
        ? (!state.trending?.hourlyById ? 'Tap Refresh to check what people are reading.'
          : (this.route.readingNowTier ?? -1)!==-1 ? 'No qualifying titles in this activity group.'
          : 'No titles reached five readers on the same chapter in the last 24 hours.')
        : !state.id ? 'Save an AniList account in Settings to check unread chapters.'
          : state.busy ? 'Checking for unread chapters\u2026'
          : state.catchup ? 'No recent titles have a confirmed chapter to compare.'
          : 'Tap Refresh to check for unread chapters.';
    },
    renderReadingNowDetail(detail) {
      const state = this.liveZone;
      const tier = this.route.readingNowTier ?? -1;
      const key = tier<0 ? 'list' : 'list:'+tier;
      const updated = state.statuses[key] || this.liveZoneUpdatedStatus('list',tier);
      detail.textContent = this.readingNowDetail || (state.restoring ? 'Loading saved results\u2026' : updated || 'Refresh to check for new activity');
    },
    showReadingNowDetail(message) {
      this.readingNowDetail = message || '';
      if (this.route.type !== 'live-zone' || this.liveZone.view !== 'list') return;
      const detail = this.body.querySelector('[data-reading-now-detail]');
      if (detail) this.renderReadingNowDetail(detail);
    },
    syncReadingNowCardBadges(grid, order) {
      const byId = new Map(order.map(row=>[row.media.id,row]));
      const revealed = [];
      for (const card of grid.children) {
        if (!card.matches('[data-live-media-id]')) continue;
        const row = byId.get(Number(card.dataset.liveMediaId));
        if (!row) continue;
        if (!this.updateLiveZoneCard(card,row,row.summary,'list')) continue;
        if (row.summary?.chapter != null) revealed.push(card);
      }
      if (!revealed.length) return;
      this.measureLiveZoneHistory?.(true);
      for (const card of revealed) this.fadeLiveZoneHistoryLabel(card.querySelector('.poster'));
    },
    queueReadingNowOrder(grid, order, waitFirst = false) {
      this.readingNowOrder = {grid,order};
      if (this.readingNowStepTimer == null) {
        if (waitFirst) this.readingNowStepTimer = setTimeout(()=>this.stepReadingNowOrder(),READING_NOW_STEP_MS);
        else this.stepReadingNowOrder();
      }
    },
    stepReadingNowOrder() {
      this.readingNowStepTimer = null;
      const pending = this.readingNowOrder;
      if (!pending) return;
      if (!this.isLiveZoneCommunityVisible('list') || !this.body.contains(pending.grid)) {
        this.pauseReadingNowDisplay();
        return;
      }
      const schedule = delay=>{
        this.readingNowStepTimer = setTimeout(()=>this.stepReadingNowOrder(),delay);
      };
      if (this.columnMotion) {
        schedule(32);
        return;
      }

      this.cancelLiveZoneSort();
      const {grid,order} = pending;
      this.syncReadingNowCardBadges(grid,order);
      const cards = [...grid.children].filter(node=>node.matches('[data-live-media-id]'));
      const byMedia = new Map(cards.map(card=>[Number(card.dataset.liveMediaId),card]));
      const wanted = new Set(order.map(row=>row.media.id));
      const obsolete = cards.find(card=>!wanted.has(Number(card.dataset.liveMediaId)));
      const missing = order.filter(row=>!byMedia.has(row.media.id));
      const index = !missing.length ? order.findIndex((row,i)=>byMedia.get(row.media.id)!==cards[i] || !cards[i]) : -1;
      if (!obsolete && !missing.length && index===-1) {
        const state = this.liveZoneState();
        if (state.readingNowRevealed && !this.readingNowRun) state.readingNowRevealed = null;
        this.syncReadingNowHeadings(grid,cards);
        this.readingNowOrder = null;
        if (!this.readingNowRun) this.showReadingNowDetail('');
        this.updateLiveZoneCommunityHint('list',cards.length);
        return;
      }

      const bounds = this.body.getBoundingClientRect();
      const before = new Map([...grid.children].map(node=>[node,node.getBoundingClientRect()]));
      if (obsolete) {
        obsolete.remove();
      } else if (missing.length) {
        const presentSet = new Set(byMedia.keys());
        const row = this.pickNextReadingNowRow(order,presentSet) || missing[0];
        this.liveZoneState().readingNowRevealed?.add(row.media.id);
        const orderIndex = new Map(order.map((item,i)=>[item.media.id,i]));
        const targetIndex = orderIndex.get(row.media.id);
        const reference = cards.find(card=>orderIndex.get(Number(card.dataset.liveMediaId)) > targetIndex) || null;
        const card = this.liveZoneCard(row,row.summary,'list');
        grid.insertBefore(card,reference);
        if (row.summary?.chapter != null) this.measureLiveZoneHistory?.(true);
      } else {
        const row = order[index];
        const existing = byMedia.get(row.media.id);
        const card = existing || this.liveZoneCard(row,row.summary,'list');
        const reference = cards[index] || null;
        this.updateLiveZoneCard(card,row,row.summary,'list');
        if (card.isConnected && typeof grid.moveBefore === 'function') grid.moveBefore(card,reference);
        else grid.insertBefore(card,reference);
        if (!existing && row.summary?.chapter != null) this.measureLiveZoneHistory?.(true);
      }
      this.syncReadingNowHeadings(grid);
      this.updateLiveZoneCommunityHint('list',grid.querySelectorAll(':scope > [data-live-media-id]').length);
      const clock = {start:null};
      const duration = 480;
      for (const card of grid.children) {
        const from = before.get(card), to = card.getBoundingClientRect();
        if (Math.max(from?.bottom??to.bottom,to.bottom)<bounds.top ||
            Math.min(from?.top??to.top,to.top)>bounds.bottom) continue;
        const x = from ? from.left-to.left : 0, y = from ? from.top-to.top : 7;
        if (!x && !y) continue;
        const first = {transform:'translate3d('+x+'px,'+y+'px,0)'};
        const last = {transform:'translate3d(0,0,0)'};
        if (!from) {
          first.opacity = 0;
          last.opacity = 1;
        }
        const animation = animateOwned(card,[first,last],{duration,easing:'ease-in-out',fill:'both'},clock);
        animation.onfinish = ()=>animation.cancel();
        this.liveZoneSortAnimations.push(animation);
      }
      schedule(READING_NOW_STEP_MS);
    },
    liveZoneCommunityPage(view, grid, ranked) {
      if (view === 'list') {
        this.updateLiveZoneCommunityHint(view,grid.querySelectorAll(':scope > [data-live-media-id]').length,ranked.length);
        return ranked;
      }
      const limit = this.route.liveCommunityLimit ?? LIVE_ZONE_PAGE_SIZE;
      const more = this.body.querySelector('[data-live-zone-community-more]');
      if (more) more.hidden = ranked.length<=limit;
      this.updateLiveZoneCommunityHint(view,grid.querySelectorAll(':scope > [data-live-media-id]').length,ranked.length);
      return ranked.slice(0,limit);
    },
    showMoreLiveZoneTitles(view, grid) {
      const order = this.liveZoneCommunityState(view);
      const limit = this.route.liveCommunityLimit ?? LIVE_ZONE_PAGE_SIZE;
      this.route.liveCommunityLimit = limit+LIVE_ZONE_PAGE_SIZE;
      if (view === 'list' && (this.route.readingNowTier ?? -1) === -1) {
        this.syncLiveZoneCommunityDisplay(view);
        return;
      }
      const ids = new Set([...grid.children].map(card=>Number(card.dataset.liveMediaId)));
      const cards = document.createDocumentFragment();
      for (const row of order.slice(limit,this.route.liveCommunityLimit)) {
        if (!ids.has(row.media.id)) cards.append(this.liveZoneCard(row,row.summary,view));
      }
      const scrollTop = this.body.scrollTop;
      grid.append(cards);
      this.syncReadingNowHeadings(grid);
      this.body.scrollTop = scrollTop;
      this.measureLiveZoneHistory?.(true);
      this.updateVisibleLiveZoneCommunity(view,order);
    },
    updateVisibleLiveZoneCommunity(view, ranked) {
      if (view !== 'list' && view !== 'catchup') return;
      if (!this.isLiveZoneCommunityVisible(view)) {
        if (view === 'list') {
          this.readingNowNeedsSync = true;
          this.pauseReadingNowDisplay();
        } else this.catchupNeedsSync = true;
        return;
      }
      const grid = this.body.querySelector('.live-zone-grid');
      if (!grid) return;
      const order = this.liveZoneCommunityPage(view,grid,ranked ?? this.liveZoneCommunityState(view));
      if (view === 'list') {
        this.syncReadingNowCardBadges(grid,order);
        this.queueReadingNowOrder(grid,order);
        return;
      }
      this.updateLiveZoneCommunityHint(view,order.length);
      const cards = [...grid.children];
      const byMedia = new Map(cards.map(card=>[Number(card.dataset.liveMediaId),card]));
      const previous = new Map(cards.map(card=>[card,card.getBoundingClientRect()]));
      const changed = new Set();
      const next = order.map(row=>{
        const card = byMedia.get(row.media.id);
        if (!card) return this.liveZoneCard(row,row.summary,view);
        if (this.updateLiveZoneCard(card,row,row.summary,view)) changed.add(card);
        return card;
      });
      if (!changed.size && next.length===cards.length && next.every((card,index)=>card===cards[index])) return;
      const finishColumns = this.columnMotion?.clock.onComplete;
      if (finishColumns) {
        this.columnMotion.clock.onComplete = null;
        finishColumns();
      }
      this.cancelLiveZoneSort();
      const retained = new Set(next);
      for (const card of cards) if (!retained.has(card)) card.remove();
      for (const [index,card] of next.entries()) {
        const current = grid.children[index] || null;
        if (card === current) continue;
        if (card.isConnected && typeof grid.moveBefore === 'function') grid.moveBefore(card,current);
        else grid.insertBefore(card,current);
      }
      this.measureLiveZoneHistory?.(true);
      const bounds = this.body.getBoundingClientRect(), clock = {start:null};
      for (const card of next) {
        const from = previous.get(card), to = card.getBoundingClientRect();
        if (Math.max(from?.bottom??to.bottom,to.bottom)<bounds.top ||
            Math.min(from?.top??to.top,to.top)>bounds.bottom) continue;
        const x = from ? from.left-to.left : 0, y = from ? from.top-to.top : 7;
        if (x || y) {
          const first = {transform:'translate3d('+x+'px,'+y+'px,0)'};
          if (!from) first.opacity = 0;
          const last = {transform:'translate3d(0,0,0)'};
          if (!from) last.opacity = 1;
          const animation = animateOwned(card,[first,last],{
            duration:320,easing:DETAIL_EASING,fill:'both'
          },clock);
          animation.onfinish = ()=>animation.cancel();
          this.liveZoneSortAnimations.push(animation);
        }
        if (changed.has(card)) this.fadeLiveZoneHistoryLabel(card.querySelector('.poster'));
      }
    },
    liveZoneRecommendationSearchMatches(query) {
      const trimmed = String(query || '').trim();
      if (!trimmed) return [];
      const byAniList = this.activityTitles();
      const directId = parseAniListMangaId(trimmed);
      const matches = [];
      const seen = new Set();
      const visible = title => Boolean(title && titles[title.id] && (!this.runtime?.isActivityVisible || this.runtime.isActivityVisible(title)) && (!this.englishOnly || this.officialTitleIds.has(title.id)));
      if (directId) {
        const local = byAniList.get(directId);
        if (visible(local)) {
          seen.add(directId);
          matches.push({mediaId:directId,localId:local.id,name:titles[local.id].name,year:titles[local.id].year || ''});
        } else {
          matches.push({mediaId:directId,localId:null,name:'AniList #'+directId,year:'Lookup by ID'});
        }
        return matches;
      }
      const words = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
      const scored = [];
      for (const [mediaId,title] of byAniList) {
        if (!visible(title)) continue;
        const name = titles[title.id].name || title.display_title || '';
        const lower = name.toLowerCase();
        const alt = (title.display_title || '').toLowerCase();
        if (!words.every(word=>lower.includes(word) || alt.includes(word))) continue;
        const exact = lower === trimmed.toLowerCase() || alt === trimmed.toLowerCase() ? 2 : lower.startsWith(trimmed.toLowerCase()) ? 1 : 0;
        scored.push({mediaId,localId:title.id,name,year:titles[title.id].year || '',exact,pop:title.stats?.popularity || 0});
      }
      scored.sort((a,b)=>b.exact-a.exact || b.pop-a.pop || a.name.localeCompare(b.name));
      return scored.slice(0,12);
    },
    liveZoneRecommendationRows() {
      const rec = this.liveZoneState().recommendations;
      if (!rec?.items?.length) return [];
      const byAniList = this.activityTitles();
      const rows = [];
      for (const item of rec.items) {
        const local = byAniList.get(item.id);
        if (!local || !titles[local.id]) continue;
        if (this.runtime?.isActivityVisible && !this.runtime.isActivityVisible(local)) continue;
        if (this.englishOnly && !this.officialTitleIds.has(local.id)) continue;
        rows.push({media:{id:item.id},local,shared:item.shared,globalFavs:item.globalFavs,score:item.score});
        if (rows.length >= RECOMMENDATION_LIMIT) break;
      }
      return rows;
    },
    liveZoneRecommendationsStatus() {
      const state = this.liveZoneState();
      if (state.statuses.recommendations) return state.statuses.recommendations;
      if (state.restoring) return 'Loading saved\u2026';
      return '';
    },
    async selectRecommendationTarget(target) {
      const state = this.liveZoneState();
      await state.ready;
      this.route.recQuery = '';
      if (state.busy) {
        state.statuses.recommendations = 'Wait for current request.';
        this.redrawLiveZone();
        return;
      }
      const cached = this.recommendationCache?.get(target.mediaId);
      this.animateNextRecommendationTarget = true;
      if (cached) {
        state.recommendations = {...cached,target};
        state.updated.recommendations = cached.updatedAt;
        delete state.statuses.recommendations;
        this.redrawLiveZone();
        await this.saveLiveZoneResults().catch(()=>{});
        return;
      }
      await this.refreshRecommendations(target);
    },
    async refreshRecommendations(target = this.liveZoneState().recommendations?.target) {
      const state = this.liveZoneState();
      await state.ready;
      if (!state.enabled || !target || !api.validId(target.mediaId)) return;
      if (state.busy) {
        state.statuses.recommendations = 'Wait for current request.';
        this.redrawLiveZone();
        return;
      }
      const sameTarget = state.recommendations?.target?.mediaId === target.mediaId;
      state.busy = true;
      if (!sameTarget) {
        state.recommendations = {target,items:[],fanCount:0,entryCount:0};
      } else if (state.recommendations) {
        state.recommendations.target = target;
      }
      state.statuses.recommendations = 'Finding recommendations\u2026';
      this.redrawLiveZone();
      try {
        const result = await api.relatedManhwa(target.mediaId);
        const next = {target,items:result.items,fanCount:result.fanCount,entryCount:result.entryCount,updatedAt:Date.now()};
        this.recommendationCache ||= new Map();
        this.recommendationCache.set(target.mediaId,next);
        state.recommendations = next;
        state.updated.recommendations = next.updatedAt;
        delete state.statuses.recommendations;
        try { await this.saveLiveZoneResults(); } catch {
          state.statuses.recommendations = 'Could not save locally.';
        }
        this.animateNextRecommendationGrid = true;
      } catch (error) {
        state.statuses.recommendations = error.status === 429 ? 'Rate limited \u00b7 Try shortly'
          : error.code === 'ANILIST_TRANSPORT' ? 'Connection failed \u00b7 Retry'
          : error.status >= 500 ? 'AniList error ('+error.status+')'
          : error.message || 'Could not load.';
      } finally {
        state.busy = false;
        this.redrawLiveZone();
      }
    },
    liveZonePage() {
      clearTimeout(this.readingNowStepTimer);
      this.readingNowStepTimer = null;
      this.readingNowOrder = null;
      this.cancelLiveZoneSort();
      this.liveZoneFitObserver?.disconnect();
      this.measureLiveZoneHistory = null;
      const state = this.liveZoneState(), view = state.view;
      const refresh = button('Refresh',()=>void this.refreshLiveZone(),'small-btn live-zone-refresh','RefreshCw');
      const ready = view === 'list' ? this.liveZoneListRows().length>0 : view === 'recommendations' ? Boolean(state.recommendations?.target) : Boolean(state.id);
      refresh.dataset.liveControl = ready ? 'ready' : 'unavailable';
      this.heading('Live Zone',refresh);

      const topTab = view === 'list' ? 'list' : view === 'recommendations' ? 'recommendations' : 'history';
      const inYou = topTab === 'history';
      const switchView = (next,direction,selector)=>{
        if (next === view) return;
        state.view = next;
        this.route.liveHistoryLimit = LIVE_ZONE_PAGE_SIZE;
        this.route.liveCommunityLimit = LIVE_ZONE_PAGE_SIZE;
        this.route.y = 0;
        this.renderBody();
        const tabBar = this.body.querySelector(selector);
        this.animateLiveZoneTab(tabBar,direction);
        tabBar.querySelector('.active')?.focus({preventScroll:true});
      };
      const tabsRow = this.liveZoneChoices('Live Zone sections',tabs,topTab,next=>{
        if (next === topTab) return;
        const direction = Math.sign(topTabOrder.indexOf(next) - topTabOrder.indexOf(topTab));
        switchView(next,direction,'.live-zone-tabs');
      });
      tabsRow.classList.add('live-zone-tabs');
      this.body.append(tabsRow);
      if (inYou) {
        const modes = this.liveZoneChoices('You sections',youTabs,view,next=>
          switchView(next,next==='history' ? -1 : 1,'.live-zone-you-tabs'));
        modes.classList.add('live-zone-you-tabs');
        this.body.append(modes);
      } else if (view === 'list') {
        const selected = this.route.readingNowTier ?? -1;
        const filter = this.liveZoneChoices('Hourly activity filter',READING_NOW_FILTERS,selected,tier=>{
          if (selected===tier) return;
          this.route.readingNowTier = tier;
          this.route.liveCommunityLimit = LIVE_ZONE_PAGE_SIZE;
          this.route.y = 0;
          this.renderBody();
          const filterBar = this.body.querySelector('.live-zone-reading-filters');
          this.animateLiveZoneTab(filterBar,Math.sign(tier-selected));
          filterBar.querySelector('.active')?.focus({preventScroll:true});
        });
        filter.classList.add('live-zone-reading-filters');
        const label = el('p','small live-zone-filter-label','Activity in the last hour');
        label.id = 'reading-now-filter-label';
        filter.removeAttribute('aria-label');
        filter.setAttribute('aria-labelledby',label.id);
        this.body.append(label,filter);
      } else {
        const searchWrap = el('div','live-zone-rec-search-box');
        const searchField = el('label','bar-search live-zone-rec-search',icon('Search'));
        const recInput = document.createElement('input');
        recInput.type = 'search';
        recInput.placeholder = 'Search series or AniList ID';
        recInput.setAttribute('aria-label','Search series for recommendations');
        recInput.autocomplete = 'off';
        recInput.value = this.route.recQuery || '';
        const focusRecSearch = focused=>{
          const from = getComputedStyle(searchField).borderColor;
          searchField.classList.toggle('is-focused',focused);
          const motion = animateOwned(searchField,[{borderColor:from},{borderColor:getComputedStyle(searchField).borderColor}],{duration:200,easing:DETAIL_EASING});
          motion.onfinish = ()=>motion.cancel();
        };
        recInput.onfocus = ()=>focusRecSearch(true);
        recInput.onblur = ()=>focusRecSearch(false);
        const clearBtn = this.clearSearchButton(recInput);
        searchField.append(recInput,clearBtn);
        const suggestions = el('div','live-zone-rec-suggestions');
        suggestions.hidden = true;
        let searchTimer = null;
        const renderSuggestions = (animate = true)=>{
          const query = recInput.value;
          const trimmed = query.trim();
          if (!trimmed) {
            if (!suggestions.hidden) {
              suggestions.dataset.recSignature = '';
              suggestions.replaceChildren();
              suggestions.hidden = true;
            }
            return;
          }
          const matches = this.runtime?.ready ? this.liveZoneRecommendationSearchMatches(query) : [];
          const signature = !this.runtime?.ready ? 'loading' : matches.map(m=>m.mediaId).join('|') || 'empty';
          if (suggestions.dataset.recSignature === signature && !suggestions.hidden) return;
          const wasHidden = suggestions.hidden;
          const before = animate && !wasHidden ? this.resultPoses(suggestions) : new Map();
          const existing = new Map([...suggestions.children].filter(node=>node.dataset?.resultKey).map(node=>[node.dataset.resultKey,node]));
          suggestions.dataset.recSignature = signature;
          if (!this.runtime?.ready) {
            suggestions.replaceChildren(el('p','activity-title-empty','Loading catalog\u2026'));
            suggestions.hidden = false;
          } else if (!matches.length) {
            suggestions.replaceChildren(el('p','activity-title-empty','No matching series found.'));
            suggestions.hidden = false;
          } else {
            const nextRows = [];
            for (const match of matches) {
              const key = 'rec:'+match.mediaId;
              let row = existing.get(key);
              if (!row) {
                row = button('',()=>{ void this.selectRecommendationTarget(match); },'activity-title-option live-zone-rec-option');
                row.dataset.resultKey = key;
                row.setAttribute('aria-label','Find recommendations for '+match.name);
                if (match.localId && titles[match.localId]) row.append(image(titles[match.localId],'activity-title-thumb'));
                else {
                  const placeholder = el('span','activity-title-thumb activity-follow-cover-placeholder',icon('Search'));
                  placeholder.setAttribute('aria-hidden','true');
                  row.append(placeholder);
                }
                const copy = el('span','live-zone-rec-option-copy',[el('strong','',match.name),match.year ? el('small','',match.year) : null]);
                row.append(copy,icon('ChevronRight'));
              }
              nextRows.push(row);
            }
            suggestions.replaceChildren(...nextRows);
            suggestions.hidden = false;
          }
          if (animate) {
            if (wasHidden) {
              const motion = animateOwned(suggestions,[{opacity:0,transform:'translateY(-6px)'},{opacity:1,transform:'translateY(0)'}],{duration:200,easing:DETAIL_EASING});
              motion.onfinish = ()=>motion.cancel();
            } else {
              this.animateResultChanges(before,suggestions);
            }
          }
        };
        recInput.oninput = ()=>{
          this.route.recQuery = recInput.value;
          clearTimeout(searchTimer);
          if (!recInput.value.trim()) { renderSuggestions(); return; }
          searchTimer = setTimeout(()=>renderSuggestions(true),90);
        };
        recInput.onkeydown = event=>{
          if (event.key !== 'Enter') return;
          event.preventDefault();
          clearTimeout(searchTimer);
          const first = this.liveZoneRecommendationSearchMatches(recInput.value)[0];
          if (first) void this.selectRecommendationTarget(first);
          else renderSuggestions(true);
        };
        searchWrap.append(searchField,suggestions);
        this.body.append(searchWrap);
        if (recInput.value.trim()) renderSuggestions(false);

        const target = state.recommendations?.target;
        if (target) {
          const targetRow = el('div','activity-follow-row has-title-cover live-zone-rec-target');
          let open = target.localId && titles[target.localId] ? this.card(target.localId) : null;
          if (!open) {
            open = el('div','cover-card');
            open.append(el('span','poster live-zone-rec-placeholder',icon('Library')),el('span','book-title',target.name));
          }
          const cover = open.querySelector('.poster img');
          if (cover) {
            const backdrop = el('img','live-zone-rec-backdrop');
            backdrop.alt = '';
            backdrop.setAttribute('aria-hidden','true');
            backdrop.hidden = true;
            const syncBackdrop = ()=>{
              const source = cover.currentSrc || cover.src;
              if (!cover.naturalWidth || !source || backdrop.src === source) return;
              backdrop.src = source;
              backdrop.hidden = false;
            };
            cover.addEventListener('load',syncBackdrop);
            syncBackdrop();
            targetRow.append(backdrop);
          }
          const title = open.querySelector('.book-title');
          open.append(el('span','live-zone-rec-copy',[
            el('span','live-zone-rec-target-kicker','Recommendations for'),title
          ]));
          targetRow.append(open);
          const remove = button('',()=>{
            delete state.recommendations;
            delete state.updated.recommendations;
            delete state.statuses.recommendations;
            this.redrawLiveZone();
            void this.saveLiveZoneResults().catch(()=>{});
          },'activity-unfollow','X');
          remove.setAttribute('aria-label','Clear selected series');
          targetRow.append(remove);
          this.body.append(targetRow);
          if (this.animateNextRecommendationTarget) {
            this.animateNextRecommendationTarget = false;
            const motion = animateOwned(open,[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:320,easing:DETAIL_EASING,fill:'both'});
            motion.onfinish = ()=>motion.cancel();
          }
        }
      }

      const toolbar = el('div','tool-line live-zone-toolbar');
      if (view === 'list') {
        const total = el('span','small');
        total.dataset.liveZoneTitleCount = '';
        toolbar.append(total);
      } else if (view === 'catchup') {
        toolbar.append(el('span','small','Most unread first'));
      } else if (view === 'recommendations') {
        const recRows = this.liveZoneRecommendationRows();
        const statusText = this.liveZoneRecommendationsStatus();
        const hasTarget = Boolean(state.recommendations?.target);
        const recStatus = el('span','small live-zone-rec-toolbar-status',hasTarget
          ? statusText || (recRows.length ? recRows.length+(recRows.length===1 ? ' title' : ' titles') : '')
          : 'Search for a series');
        if (hasTarget) {
          recStatus.dataset.liveZoneStatus = 'recommendations';
          recStatus.setAttribute('role','status');
        } else toolbar.classList.add('live-zone-rec-toolbar-empty');
        toolbar.append(recStatus);
      }
      if (view === 'history' && (state.history?.user || state.name)) {
        const name = state.history?.user.name || state.name;
        const account = el('a','small-btn live-zone-account',[el('span','',name),icon('ExternalLink')]);
        account.setAttribute('aria-label',name+' on AniList');
        account.href = 'https://anilist.co/user/'+encodeURIComponent(name)+'/';
        account.target = '_blank';
        account.rel = 'noopener noreferrer';
        toolbar.append(account);
      } else if (view === 'history') {
        toolbar.append(el('span','small','Reading activity'));
      }
      toolbar.append(this.columnsControl(state.columns));
      this.body.append(toolbar);

      if (view === 'list') {
        const detail = el('p','subline live-zone-status live-zone-reading-status live-zone-reading-detail');
        detail.dataset.readingNowDetail = '';
        detail.setAttribute('role','status');
        this.renderReadingNowDetail(detail);
        this.body.append(detail);
      } else if (view !== 'recommendations') {
        const status = el('p','subline live-zone-status',state.statuses[view] ||
          (state.restoring ? 'Loading saved results\u2026' : this.liveZoneUpdatedStatus(view)));
        status.dataset.liveZoneStatus = view;
        status.setAttribute('role','status');
        this.body.append(status);
      }
      this.updateLiveZoneControls();

      if (view === 'recommendations') {
        const animateGrid = Boolean(this.animateNextRecommendationGrid);
        this.animateNextRecommendationGrid = false;
        const rec = state.recommendations;
        const rows = this.liveZoneRecommendationRows();
        if (!rec?.target) return;
        if (!rows.length) {
          if (!state.busy && !state.restoring && !state.statuses.recommendations) {
            this.body.append(el('p','summary live-zone-empty','No recommendations found.'));
          }
          return;
        }
        const grid = this.liveZoneGrid(rows,'recommendations',state.columns);
        this.body.append(grid);
        this.fitLiveZoneHistory(grid);
        if (animateGrid) {
          const clock = {start:null};
          for (const card of grid.children) {
            const motion = animateOwned(card,[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:220,easing:DETAIL_EASING,fill:'both'},clock);
            motion.onfinish = ()=>motion.cancel();
          }
        }
        return;
      }

      if (view === 'list' || view === 'catchup') {
        const ranked = this.liveZoneCommunityState(view);
        const hint = el('p','summary live-zone-empty');
        hint.dataset.liveZoneCommunityHint = '';
        if (view === 'list') {
          const initial = this.readingNowVisibleRows(ranked);
          const grid = this.liveZoneGrid(initial,view,state.columns);
          this.readingNowNeedsSync = false;
          this.readingNowDetailPaused = false;
          this.body.append(hint,grid);
          this.updateLiveZoneCommunityHint(view,initial.length,ranked.length);
          this.fitLiveZoneHistory(grid);
          if (initial.length < ranked.length) this.queueReadingNowOrder(grid,ranked,initial.length > 0);
          return;
        }
        const limit = this.route.liveCommunityLimit ?? LIVE_ZONE_PAGE_SIZE;
        const grid = this.liveZoneGrid(ranked.slice(0,limit),view,state.columns);
        this.catchupNeedsSync = false;
        const more = button('Show more titles',()=>this.showMoreLiveZoneTitles(view,grid),'more show-more-button','ChevronDown');
        more.dataset.liveZoneCommunityMore = '';
        more.hidden = ranked.length<=limit;
        more.style.overflowAnchor = 'none';
        this.body.append(hint,grid,more);
        this.updateLiveZoneCommunityHint(view,grid.querySelectorAll(':scope > [data-live-media-id]').length,ranked.length);
        this.fitLiveZoneHistory(grid);
        return;
      }

      const rows = this.liveZoneHistoryRows();
      if (!rows.length) {
        const message = state.history ? 'No public manga reading updates.' : state.id ? 'Tap Refresh to load reading activity.' : 'Save an AniList account in Settings to view reading activity.';
        this.body.append(el('p','summary live-zone-empty',message));
        return;
      }

      const limit = this.route.liveHistoryLimit ?? LIVE_ZONE_PAGE_SIZE;
      const history = this.liveZoneHistoryGroups(rows.slice(0,limit),state.columns);
      this.body.append(history);
      this.fitLiveZoneHistory(history);
      if (rows.length > limit || api.hasMoreHistory(state.history)) {
        const more = button('Show more activity',()=>{
          const current = this.route.liveHistoryLimit ?? LIVE_ZONE_PAGE_SIZE;
          if (current >= rows.length) {
            void this.refreshLiveZone('history',true);
            return;
          }
          const end = Math.min(current+LIVE_ZONE_PAGE_SIZE,rows.length);
          this.liveZoneHistoryGroups(rows.slice(current,end),state.columns,history);
          this.route.liveHistoryLimit = end;
          this.measureLiveZoneHistory?.(true);
          if (end >= rows.length && !api.hasMoreHistory(state.history)) more.remove();
        },'more show-more-button','ChevronDown');
        more.dataset.liveControl = 'ready';
        more.style.overflowAnchor = 'none';
        this.body.append(more);
        this.updateLiveZoneControls();
      }
    }
  });
};
