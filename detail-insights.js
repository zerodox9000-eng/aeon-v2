(() => {
  const DAY = 86400;
  const bands = ['Deep Cut', 'Underground', 'Upcoming', 'Mainstream', 'Top 1%'];
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const label = value => value ? value[0].toUpperCase() + value.slice(1).replaceAll('_', ' ') : '';

  function build(title, now = Date.now(), signals = {}) {
    const levels=signals.levels||[];
    const analytics = title.analytics || {};
    const stats = title.stats || {};
    const rank = analytics.fanFavouriteDiscoveryPercentile;
    const reach = analytics.popularityPercentile;
    const audience = stats.popularity;
    const favourites = stats.favourites;
    const band = finite(reach) ? bands[Math.round(reach) >= 99 ? 4 : Math.round(reach) >= 90 ? 3 : Math.round(reach) >= 80 ? 2 : Math.round(reach) >= 70 ? 1 : 0] : null;
    const eligible = Boolean(title.source?.anilist?.id && title.type === 'manhwa' && band && finite(rank));
    const score = signals.score ?? null;
    const supported = score !== null;
    const gap = eligible ? rank - reach : null;
    const release = title.published;
    const age = (now - Date.parse(release?.start_date)) / (DAY * 1000);
    const isNew = !release?.start_date_is_estimated && age >= 0 && age <= 56;
    const level = score === null ? null : levels.findLastIndex(tier => Math.round(score) >= tier.min);
    const floor = level === null ? 0 : levels[level].min;
    const ceiling = level === null ? 100 : levels[level + 1]?.min ?? 100;
    const marker = level === null ? null : (level + Math.max(0, (score - floor) / (ceiling - floor))) / levels.length * 100;
    const pills = [];
    const reasons = [];
    const add = (pill, reason) => {
      pills.push(reason ? pill + " · " + reason : pill);
    };
    if (eligible && !supported) {
      if (finite(audience) && audience < 100) {
        const tracking = audience === 1 ? 'Only one person is' : 'Only ' + audience.toLocaleString('en-US') + ' people are';
        reasons.push(tracking + ' tracking this on AniList. That’s too few to judge fan response.');
      }
      else reasons.push('There isn’t enough tracking and favorite data on AniList to judge the fan response yet.');
    }
    if (supported && score < rank) {
      const count = favourites === 1 ? 'one favorite' : favourites.toLocaleString('en-US') + ' favorites';
      reasons.push('High Fan Rank with only ' + count + '. That’s too few for a stronger verdict.');
    }
    const daysSince = date => (now - Date.parse(date)) / (DAY * 1000);
    const completed = /^completed$/i.test(title.status || '');
    const endAge = daysSince(release?.end_date);
    if (isNew) add(age < 7 ? 'New release · This week' : 'New release · ' + Math.floor(age / 7) + ' wk');
    else if (completed && !release?.end_date_is_estimated && endAge >= 0 && endAge <= 56) add('Recently completed', 'The original series finished within the last eight weeks.');
    const history = (signals.history || []).filter(row => finite(row.p) && finite(Date.parse(row.d))).slice().sort((a,b) => b.d.localeCompare(a.d));
    const latest = history[0];
    const baseline = latest && history.find(row => {
      const days = (Date.parse(latest.d) - Date.parse(row.d)) / (DAY * 1000);
      return days >= 7 && days <= 10;
    });
    if (baseline && daysSince(latest.d) >= 0 && daysSince(latest.d) <= 7) {
      const gained = latest.p - baseline.p;
      const gainPercent = baseline.p > 0 ? gained / baseline.p : 0;
      const period = Date.parse(latest.d) - Date.parse(baseline.d) === 7 * DAY * 1000 ? 'in a week' : 'in about a week';
      const trackingGrowth = gained.toLocaleString('en-US') + ' more people tracking ' + period;
      if (gained >= 100 && gainPercent >= 0.15) add('Gaining readers fast', trackingGrowth);
      else if (gained >= 20 && gainPercent >= 0.05) add('Picking up readers', trackingGrowth);
      else if (finite(latest.f) && finite(baseline.f) && latest.f - baseline.f >= 10 && latest.f >= baseline.f * 1.15) add('Gaining favorites', (latest.f - baseline.f).toLocaleString('en-US') + ' new favorites ' + period);
    }
    if (supported && rank >= 70 && favourites >= 5) {
      if (Math.round(reach) < 80 && gap >= 15) add(isNew ? 'Worth discovering' : 'Overlooked favorite', 'A smaller audience, with an unusually strong response from fans.');
      else if (level === levels.length - 1) add('Fan favorite');
    }
    const status = title.status === 'unknown' ? '' : label(title.status);
    const chapters = Number(title.total_chapters);
    const original = [status, chapters > 0 ? chapters + ' chapters' : '', title.year].filter(Boolean).join(' · ');
    return { band, eligible, level, levels, marker, pills, reasons, original,
      evidence: supported ? 'Fan Rank ' + Math.round(rank) + '%' : '',
      anilistStats: eligible ? [
        finite(audience) ? audience.toLocaleString('en-US') + ' people tracking' : '',
        finite(favourites) ? favourites.toLocaleString('en-US') + ' favorites' : ''
      ].filter(Boolean).join(' · ') : '' };
  }

  function render(host, insight) {
    const { levels }=insight;
    const doc = host.ownerDocument;
    function node(tag, className, value) {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (value != null) element.textContent = value;
      return element;
    }
    const body = doc.createDocumentFragment();
    host.classList.toggle('is-unscored', insight.eligible && insight.level === null);
    const showOriginal = insight.original && !host.closest('.detail-page')?.querySelector('.detail-meta-chip');
    if (insight.eligible) {
      const verdict = insight.level === null ? 'Not enough reader data yet' : levels[insight.level].label;
      const header = node('div','aeon-insight-head');
      header.append(node('h2','',verdict));
      body.append(header);
      {
        const meter = node('div','aeon-insight-meter');
        meter.setAttribute('aria-hidden','true');
        meter.style.setProperty('--insight-tiers',String(levels.length));
        if (insight.marker !== null) meter.style.setProperty('--insight-position', insight.marker + '%');
        for (const [index, level] of levels.entries()) {
          const segment = node('span',index === insight.level ? 'is-current' : '');
          segment.title = level.label;
          meter.append(segment);
        }
        if (insight.marker !== null) meter.append(node('i','aeon-insight-marker'));
        body.append(meter);
        const labels = node('ol','aeon-insight-tier-labels');
        labels.style.setProperty('--insight-tiers',String(levels.length));
        for (const [index, tier] of levels.entries()) {
          const item = node('li','',tier.short);
          if (index === insight.level) item.setAttribute('aria-current','step');
          labels.append(item);
        }
        body.append(labels);
      }
    } else if (showOriginal || insight.pills.length) {
      body.append(node('h2','','Series details'));
    }
    if (showOriginal) {
      body.append(node('p','aeon-insight-fact',insight.original));
    }
    if (insight.evidence || insight.reasons.length || insight.pills.length) {
      const detail = node('details','aeon-insight-evidence');
      detail.append(node('summary','','Why this?'));
      const points = node('ul','aeon-insight-points');
      if (insight.evidence) points.append(node('li','',insight.evidence));
      if (insight.anilistStats) points.append(node('li','',insight.anilistStats + ' (AniList)'));
      for (const reason of insight.reasons) points.append(node('li','',reason));
      for (const highlight of insight.pills) {
        if (!insight.reasons.includes(highlight)) points.append(node('li','',highlight));
      }
      detail.append(points);
      body.append(detail);
    }
    host.replaceChildren(body);
  }
  window.AeonDetailInsights = { build, render };
})();
