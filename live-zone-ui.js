/* Live Zone uses the V2 shell, cover cards and existing feed placements. */
window.AeonInstallLiveZone = function(Preview,{el,button,icon,titles,updateDateLabel,animateOwned,DETAIL_EASING}) {
  const api = window.AeonLiveZone;
  const storageKey = 'aeon-live-zone-v1';
  const LIVE_TITLES_PER_FEED = 200;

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

  const tabs = [['list','Reading now'],['history','You']];
  const youTabs = [['history','Activity'],['catchup','Catch up']];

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
          state.updated = saved.updated || {};
          if (saved.id === state.id) {
            Object.assign(state,{history:saved.history,catchup:saved.catchup,droppedIds:saved.droppedIds});
          }
          this.liveZoneUpdateCovers();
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
        this.saveLiveZone();
        this.renderBottomNav();
        this.liveZoneUpdateCovers();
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
        state.busy = true;
        save.disabled = true;
        input.disabled = true;
        feedback.textContent = 'Looking up AniList account...';
        try {
          const user = await window.AeonActivityApi.findUser(account,{liveZone:true});
          if (user.id !== state.id) {
            Object.assign(state,{history:null,catchup:null,droppedIds:null});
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
    saveLiveZoneResults() {
      const {id,trending,history,catchup,droppedIds,updated} = this.liveZoneState();
      return snapshotStore('readwrite',store=>store.put({id,trending,history,catchup,droppedIds,updated},'live-zone'));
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
    liveZoneListRows() {
      return this.liveZoneListBatches().flat();
    },
    liveZoneCatchupRows() {
      const state = this.liveZoneState();
      return this.liveZoneHistoryRows(api.RECENT_HISTORY_LIMIT).filter(row=>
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
      return api.summarize(sample,api.finalChapter(media,row.local));
    },
    liveZoneBadge(poster,summary,personal = null,community = false) {
      poster.querySelector('.live-zone-badge')?.remove();
      if (summary?.chapter == null && !personal) return;
      const overlay = personal || community;
      const badge = el('span','live-zone-badge'+(overlay?' live-zone-history-overlay':''));
      if (community) badge.classList.add('live-zone-community-overlay');
      if (overlay) {
        const blur = el('span','live-zone-history-blur');
        blur.setAttribute('aria-hidden','true');
        badge.append(blur);
      }

      let action, range;
      if (personal) {
        range = personal.range;
        action = el('span','live-zone-history-action',personal.label);
      } else {
        const dot = el('span','live-zone-dot');
        dot.setAttribute('aria-hidden','true');
        const readers = el('span','live-zone-readers',[
          dot,el('strong','live-zone-reader-count',summary.readers),
          el('span','live-zone-reader-label','readers')
        ]);
        badge.title = summary.readers+' unique AniList readers reported chapter '+summary.chapter+
          ' in the last 24 hours.';
        if (community) {
          range = String(summary.chapter);
          readers.classList.add('live-zone-history-action');
          action = readers;
        } else {
          badge.append(el('strong','live-zone-chapter','Ch. '+summary.chapter),readers);
        }
      }

      if (range) {
        if (range.length > 7) badge.classList.add('live-zone-history-overlay-compact');
        const unit = el('span','live-zone-history-unit',personal?.unit || 'Ch.');
        const value = el('strong','live-zone-history-range',range);
        const line = el('span','live-zone-history-line',[
          action,...(personal?.unit ? [value,unit] : [unit,value])
        ]);
        if (personal?.unit) line.classList.add('with-trailing-unit');
        badge.append(line);
      } else if (personal) {
        badge.append(el('strong','live-zone-chapter',personal.label));
      }
      poster.append(badge);
    },
    liveZoneCoverBadge(card) {
      const state = this.liveZone;
      const poster = card.querySelector('.poster');
      if (!poster || (!state && !poster.querySelector('.live-zone-badge'))) return;
      const id = Number(card.dataset.titleId);
      this.activityTitles();
      const local = this.activityByLocal.get(id);
      const mediaId = Number(local?.source?.anilist?.id);
      const summary = state?.enabled && local && this.liveZoneSummaryFor(state.trending,{media:{id:mediaId},local});
      this.liveZoneBadge(poster,summary);
    },
    liveZoneUpdateCovers() {
      for (const card of this.phone.querySelectorAll('.cover-card[data-title-id]:not(.live-zone-cover)')) {
        this.liveZoneCoverBadge(card);
      }
      this.scheduleLiveZoneExpiry();
    },
    scheduleLiveZoneExpiry() {
      clearTimeout(this.liveZoneExpiryTimer);
      const state = this.liveZone;
      if (!state?.enabled) return;
      const localByMedia = this.activityTitles();
      let expiry = Infinity;
      for (const snapshot of [state.trending,state.catchup]) {
        if (!snapshot) continue;
        for (const id of snapshot.samples.keys()) {
          const summary = this.liveZoneSummaryFor(snapshot,{media:{id},local:localByMedia.get(id)});
          if (summary?.expiresAt != null) expiry = Math.min(expiry,summary.expiresAt);
        }
      }
      if (!Number.isFinite(expiry)) return;
      this.liveZoneExpiryTimer = setTimeout(()=>{
        this.liveZoneUpdateCovers();
        this.updateVisibleLiveZoneCommunity(state.view);
      },Math.max(1,expiry*1000-Date.now()));
    },
    async refreshLiveZone(view = this.liveZoneState().view, moreHistory = false) {
      const state = this.liveZoneState();
      await state.ready;
      if (!state.enabled || state.busy) return;
      if (moreHistory && !api.hasMoreHistory(state.history)) return;
      const account = state.id;
      if (view === 'list' ? !this.liveZoneListRows().length : !account) return;
      const statusKey = view;
      state.busy = true;
      const showStatus = text=>{
        state.statuses[statusKey] = text;
        if (this.route.type === 'live-zone') {
          const status = this.body.querySelector('[data-live-zone-status]');
          if (status?.dataset.liveZoneStatus === statusKey) status.textContent = text;
        }
      };
      showStatus(moreHistory ? 'Loading older activity\u2026' : view === 'list' || view === 'catchup' ? 'Loading title activity\u2026' : 'Contacting AniList\u2026');
      this.updateLiveZoneControls();
      if (this.route.type === 'live-zone' && state.view === view && view === 'list') {
        this.updateLiveZoneCommunityHint(view,this.body.querySelector('.live-zone-grid')?.children.length || 0);
      }
      let hasUpdatedSnapshot = false;
      try {
        if (view === 'history') state.history = await api.history(account,moreHistory ? state.history : null);
        if (view === 'list' || view === 'catchup') {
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
            this.updateVisibleLiveZoneCommunity(view);
          }
          const groups = view === 'list' ? this.liveZoneListBatches() : [this.liveZoneCatchupRows()];
          const titleCount = groups.reduce((total,group)=>total+group.length,0);
          const prior = view === 'list' ? state.trending : state.catchup;
          const working = {samples:new Map(prior?.samples),metadata:new Map(prior?.metadata)};
          const publish = snapshot=>{
            if (view === 'list') state.trending = snapshot;
            else state.catchup = snapshot;
            this.liveZoneUpdateCovers();
            this.updateVisibleLiveZoneCommunity(view);
          };
          const snapshot = await api.titleActivity(groups.map(group=>group.map(row=>row.media.id)),({samples,metadata,batch,retry})=>{
            if (batch.length) hasUpdatedSnapshot = true;
            for (const id of batch) {
              working.samples.set(id,samples.get(id));
              if (metadata.has(id)) working.metadata.set(id,metadata.get(id));
            }
            publish(working);
            showStatus(retry ? 'Checking titles with fewer updates\u2026' : 'Loaded '+samples.size+' of '+titleCount+' titles\u2026');
          });
          for (const id of snapshot.failed) {
            if (!snapshot.samples.has(id) && working.samples.has(id)) snapshot.samples.set(id,working.samples.get(id));
            if (!snapshot.metadata.has(id) && working.metadata.has(id)) snapshot.metadata.set(id,working.metadata.get(id));
          }
          publish(snapshot);
        }
        if (view !== 'list' && view !== 'catchup' || hasUpdatedSnapshot) state.updated[statusKey] = Date.now();
        showStatus(this.liveZoneUpdatedStatus(view));
        try { await this.saveLiveZoneResults(); } catch {
          showStatus('Updated, but this browser could not save the results.');
        }
      } catch (error) {
        if (error instanceof TypeError && !error.code) console.error('Live Zone could not render the update.',error);
        showStatus(error.code === 'ANILIST_TRANSPORT' ? error.message+' Tap Refresh to try again.'
          : error.status >= 500 ? 'AniList returned HTTP '+error.status+'. Refresh to try again.'
          : error instanceof TypeError ? 'Live Zone could not update the display.'
          : error.message || 'Could not load AniList data.');
        if (hasUpdatedSnapshot) await this.saveLiveZoneResults().catch(()=>{});
      } finally {
        state.busy = false;
        if (this.route.type === 'live-zone' && !this.route.query && state.view === view &&
            (view === 'list' || view === 'catchup')) {
          this.updateLiveZoneControls();
          this.updateLiveZoneCommunityHint(view,this.body.querySelector('.live-zone-grid')?.children.length || 0);
        } else this.redrawLiveZone();
      }
    },
    liveZoneUpdatedStatus(view) {
      const state = this.liveZoneState();
      const updated = updatedLabel(state.updated[view]);
      const failed = (view === 'list' ? state.trending : view === 'catchup' ? state.catchup : null)?.failed?.length;
      return failed ? updated+' \u00b7 '+failed+' titles could not be fully checked' : updated;
    },
    updateLiveZoneControls() {
      const state = this.liveZoneState();
      for (const control of this.body.querySelectorAll('[data-live-control]')) {
        control.disabled = state.restoring || state.busy || control.dataset.liveControl === 'unavailable';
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
      let personal = view === 'history' && row.activity ? this.ownActivityLabel(row.activity) : null;
      const unread = view === 'catchup' ? row.unread : null;
      if (unread !== null) personal = unread ? {label:'Unread',range:'+'+unread,unit:'ch.'} : {label:'Caught up'};
      const community = view === 'list' ? summary : null;
      const key = JSON.stringify([view,community?.chapter,community?.readers,personal?.label,personal?.range]);
      if (key === card.liveZoneBadgeKey) return;
      card.liveZoneBadgeKey = key;
      this.liveZoneBadge(card.querySelector('.poster'),community,personal,view === 'list');
      const announcement = unread ? [unread+' unread '+(unread===1?'chapter':'chapters')]
        : personal ? [personal.label,personal.value].filter(Boolean)
        : community?.chapter != null ? ['Chapter '+community.chapter,community.readers+' unique readers'] : [];
      card.setAttribute('aria-label',[card.querySelector('.book-title').textContent,...announcement].join(', '));
      return true;
    },
    liveZoneGrid(rows, view, columns) {
      const grid = el('div','title-grid live-zone-grid');
      grid.style.setProperty('--columns',columns);
      grid.dataset.columns = columns;
      for (const row of rows) grid.append(this.liveZoneCard(row,row.summary,view));
      return grid;
    },
    liveZoneHistoryGroups(rows, columns) {
      const results = el('div','updates-results live-zone-history-results');
      results.dataset.columns = columns;
      const periods = new Map(), now = new Date();
      for (const row of rows) {
        const time = row.activity.createdAt;
        const period = Number.isFinite(time) ? updateDateLabel(new Date(time*1000),now) : 'Earlier activity';
        if (!periods.has(period)) periods.set(period,[]);
        periods.get(period).push(row);
      }
      for (const [period,items] of periods) {
        results.append(el('section','updates-day',[
          el('h4','updates-day-label',period),this.liveZoneGrid(items,'history',columns)
        ]));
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
          const dot = action.querySelector('.live-zone-dot');
          const dotRoom = dot ? dot.offsetWidth+4 : 0;
          // Reserve space on both sides without shifting the centered text.
          const required = Math.max(action.getBoundingClientRect().width+2*dotRoom,range+2*(unit+3));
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
    liveZoneCommunityState(view) {
      const state = this.liveZoneState();
      const rows = view === 'list' ? this.liveZoneListRows() : this.liveZoneCatchupRows();
      const snapshot = view === 'list' ? state.trending : state.catchup;
      const ranked = rows.filter(row=>view !== 'list' || snapshot?.samples.has(row.media.id))
        .map(row=>({...row,summary:this.liveZoneSummaryFor(snapshot,row)}));
      if (view === 'list') return ranked.filter(row=>row.summary?.chapter != null)
        .sort((a,b)=>b.summary.readers-a.summary.readers);
      return ranked.map(row=>({...row,unread:this.liveZoneUnread(row,row.summary)}))
        .filter(row=>row.unread !== null)
        .sort((a,b)=>b.unread-a.unread);
    },
    updateLiveZoneCommunityHint(view, count) {
      const total = this.body.querySelector('[data-live-zone-title-count]');
      if (total) total.textContent = count+' '+(count===1 ? 'title' : 'titles');
      const hint = this.body.querySelector('[data-live-zone-community-hint]');
      if (!hint) return;
      hint.hidden = count>0;
      if (count) return;
      const state = this.liveZoneState();
      hint.textContent = view === 'list'
        ? (state.busy ? 'Waiting for confirmed reading activity\u2026'
          : state.trending ? 'No titles reached five readers on the same chapter in the last 24 hours.'
          : 'Tap Refresh to check what people are reading.')
        : !state.id ? 'Save an AniList account in Settings to check unread chapters.'
          : state.busy ? 'Checking for unread chapters\u2026'
          : state.catchup ? 'No recent titles have a confirmed chapter to compare.'
          : 'Tap Refresh to check for unread chapters.';
    },
    updateVisibleLiveZoneCommunity(view) {
      if (!['list','catchup'].includes(view) || this.route.type !== 'live-zone' ||
          this.route.query || this.liveZone.view !== view) return;
      const grid = this.body.querySelector('.live-zone-grid');
      if (!grid) return;
      const order = this.liveZoneCommunityState(view);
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
    liveZonePage() {
      this.cancelLiveZoneSort();
      this.liveZoneFitObserver?.disconnect();
      this.measureLiveZoneHistory = null;
      const state = this.liveZoneState(), view = state.view;
      const refresh = button('Refresh',()=>void this.refreshLiveZone(),'small-btn live-zone-refresh','RefreshCw');
      const ready = view === 'list' ? this.liveZoneListRows().length>0 : Boolean(state.id);
      refresh.dataset.liveControl = ready ? 'ready' : 'unavailable';
      this.heading('Live Zone',refresh);

      const inYou = view !== 'list';
      const switchView = (next,direction,selector)=>{
        if (next === view) return;
        state.view = next;
        this.route.y = 0;
        this.renderBody();
        const tabBar = this.body.querySelector(selector);
        this.animateLiveZoneTab(tabBar,direction);
        tabBar.querySelector('.active')?.focus({preventScroll:true});
      };
      const tabsRow = this.liveZoneChoices('Live Zone sections',tabs,inYou?'history':'list',next=>
        { if (next==='list' || !inYou) switchView(next,next==='list' ? -1 : 1,'.live-zone-tabs'); });
      tabsRow.classList.add('live-zone-tabs');
      this.body.append(tabsRow);
      if (inYou) {
        const modes = this.liveZoneChoices('You sections',youTabs,view,next=>
          switchView(next,next==='history' ? -1 : 1,'.live-zone-you-tabs'));
        modes.classList.add('live-zone-you-tabs');
        this.body.append(modes);
      }

      const toolbar = el('div','tool-line live-zone-toolbar');
      if (view === 'list') {
        const total = el('span','small');
        total.dataset.liveZoneTitleCount = '';
        toolbar.append(total);
      } else if (view === 'catchup') {
        toolbar.append(el('span','small','Most unread first'));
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

      const statusKey = view;
      const status = el('p','subline live-zone-status',state.statuses[statusKey] || (state.restoring ? 'Loading saved results\u2026' : this.liveZoneUpdatedStatus(view)));
      status.dataset.liveZoneStatus = statusKey;
      status.setAttribute('role','status');
      this.body.append(status);
      this.updateLiveZoneControls();

      if (view === 'list' || view === 'catchup') {
        const ranked = this.liveZoneCommunityState(view);
        const hint = el('p','summary live-zone-empty');
        hint.dataset.liveZoneCommunityHint = '';
        const grid = this.liveZoneGrid(ranked,view,state.columns);
        this.body.append(hint,grid);
        this.updateLiveZoneCommunityHint(view,ranked.length);
        this.fitLiveZoneHistory(grid);
        return;
      }

      const rows = this.liveZoneHistoryRows();
      if (!rows.length) {
        const message = state.history ? 'No public manga reading updates.' : state.id ? 'Tap Refresh to load reading activity.' : 'Save an AniList account in Settings to view reading activity.';
        this.body.append(el('p','summary live-zone-empty',message));
        return;
      }

      const history = this.liveZoneHistoryGroups(rows,state.columns);
      this.body.append(history);
      this.fitLiveZoneHistory(history);
      if (api.hasMoreHistory(state.history)) {
        const more = button('Show more activity',()=>void this.refreshLiveZone('history',true),'more show-more-button','ChevronDown');
        more.dataset.liveControl = 'ready';
        more.style.overflowAnchor = 'none';
        this.body.append(more);
        this.updateLiveZoneControls();
      }
    }
  });
};
