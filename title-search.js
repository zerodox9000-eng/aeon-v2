/* Shared title, alias, fragment and typo search for the Aeon V2 shell. */
(()=>{
'use strict';
function normalizeSearchText(value) {
    return value.normalize("NFKD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC").toLocaleLowerCase().replace(/[’'`]/g, "").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}
function aliasValues(value) {
    if (typeof value === "string") return [
        value
    ];
    if (Array.isArray(value)) return value.flatMap(aliasValues);
    if (!value || typeof value !== "object") return [];
    const entry = value;
    const title = entry.title ?? entry.value ?? entry.name;
    if (typeof title === "string") return [
        title
    ];
    return Object.values(entry).flatMap(aliasValues);
}
function seriesSearchText(series) {
    const raw = series;
    return [
        ...new Set([
            series.display_title ?? raw.name,
            series.mangabaka_title,
            series.native_title,
            series.romanized_title,
            ...aliasValues(series.titles),
            ...[
                raw.aliases,
                raw.alternative_titles,
                raw.synonyms,
                raw.english_title,
                raw.original_title,
                raw.main_title,
                raw.preferred_title
            ].flatMap(aliasValues),
            ...series.authors ?? [],
            raw.creator,
            ...series.artists ?? []
        ].filter((value)=>typeof value === "string").map(normalizeSearchText).filter(Boolean))
    ].join("\n");
}
function searchWords(query) {
    return [
        ...new Set(normalizeSearchText(query).split(/\s+/).filter(Boolean))
    ];
}
const entryCache = new WeakMap();
function buildSeriesSearchIndex(items) {
    return items.map((item)=>{
        let entry = entryCache.get(item);
        if (!entry) {
            const text = seriesSearchText(item);
            entry = {
                item,
                text,
                tokens: [
                    ...new Set(text.split(/\s+/).filter(Boolean))
                ],
                fields: text.split('\n')
            };
            entryCache.set(item, entry);
        }
        return entry;
    });
}
function latinLetterMask(value, length = value.length) {
    let mask = 0;
    for(let i = 0; i < length; i++){
        const bit = value.charCodeAt(i) - 97;
        if (bit >= 0 && bit < 26) mask |= 1 << bit;
    }
    return mask;
}
function fuzzyPrefixDistance(word, token, max, queryMask) {
    if (token.length < word.length - max) return max + 1;
    const length = Math.min(token.length, word.length + max);
    let missing = queryMask & ~latinLetterMask(token, length);
    for(let count = 0; missing; count++, missing &= missing - 1){
        if (count >= max) return max + 1;
    }
    let previous = Array.from({
        length: length + 1
    }, (_, j)=>j);
    let older = null;
    for(let i = 1; i <= word.length; i++){
        const current = [
            i
        ];
        for(let j = 1; j <= length; j++){
            current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(word[i - 1] !== token[j - 1]));
            if (older && i > 1 && j > 1 && word[i - 1] === token[j - 2] && word[i - 2] === token[j - 1]) {
                current[j] = Math.min(current[j], older[j - 2] + 1);
            }
        }
        older = previous;
        previous = current;
    }
    return Math.min(...previous.slice(Math.max(1, word.length - max)));
}
function popularityBoost(item) {
    return item.stats?.popularity != null ? Math.min(85, Math.log10(Math.max(0, item.stats.popularity) + 1) * 17) : Math.min(85, Math.max(0, Number(item.pop) || 0) * 0.65);
}
function directRelevance(entry, phrase, words) {
    let score = 500;
    for (const [index, field] of entry.fields.entries()){
        const position = field.indexOf(phrase);
        const compactness = Math.min(24, Math.max(0, field.length - phrase.length) / 3);
        let match;
        if (field === phrase) match = 0;
        else if (field.startsWith(phrase)) match = 140 + compactness;
        else if (position >= 0) match = 260 + Math.min(24, position);
        else if (words.every((word)=>field.includes(word))) match = 360 + compactness;
        else continue;
        score = Math.min(score, match + (index === 0 ? 0 : 12));
    }
    return score - popularityBoost(entry.item);
}
function createSearchScorer(query) {
    const phrase = normalizeSearchText(query);
    const words = searchWords(query);
    const orderedWords = [
        ...words
    ].sort((a, b)=>b.length - a.length);
    const distances = new Map();
    const masks = new Map(words.map((word)=>[
            word,
            latinLetterMask(word)
        ]));
    return (entry, allowFuzzy = true)=>{
        if (!words.length) return null;
        if (matchesSearchTextWords(entry.text, words)) {
            return {
                fuzzy: false,
                score: directRelevance(entry, phrase, words)
            };
        }
        if (!allowFuzzy) return null;
        let errors = 0;
        for (const word of orderedWords){
            if (entry.text.includes(word)) continue;
            const max = word.length >= 8 || words.length > 1 && word.length >= 6 ? 2 : word.length >= 4 ? 1 : 0;
            if (!max) return null;
            let cache = distances.get(word);
            if (!cache) {
                cache = new Map();
                distances.set(word, cache);
            }
            let best = max + 1;
            for (const token of entry.tokens){
                let distance = cache.get(token);
                if (distance === undefined) {
                    distance = fuzzyPrefixDistance(word, token, max, masks.get(word) ?? 0);
                    cache.set(token, distance);
                }
                best = Math.min(best, distance);
                if (best <= 1) break;
            }
            if (best > max) return null;
            errors += best;
        }
        return {
            fuzzy: true,
            score: errors * 150 + Math.min(35, searchTextWordPosition(entry.text, words) / 4) - popularityBoost(entry.item)
        };
    };
}
function searchSeriesIndex(index, query, options = {}) {
    const limit = options.limit ?? index.length;
    if (limit <= 0 || !searchWords(query).length) return [];
    const scoreEntry = createSearchScorer(query);
    if (options.preserveOrder) return index.filter((entry)=>scoreEntry(entry) !== null).slice(0, limit).map(({ item })=>item);
    const ranked = [];
    function insert(entry, score) {
        let low = 0;
        let high = ranked.length;
        while(low < high){
            const middle = low + high >>> 1;
            const existing = ranked[middle];
            const comparison = Number(existing.fuzzy) - Number(score.fuzzy) || existing.score - score.score;
            if (comparison <= 0) low = middle + 1;
            else high = middle;
        }
        ranked.splice(low, 0, {
            item: entry.item,
            ...score
        });
        if (ranked.length > limit) ranked.pop();
    }
    const unmatched = [];
    for (const entry of index){
        const score = scoreEntry(entry, false);
        if (score) insert(entry, score);
        else unmatched.push(entry);
    }
    if (ranked.length < limit) {
        for (const entry of unmatched){
            const score = scoreEntry(entry);
            if (score) insert(entry, score);
        }
    }
    return ranked.map(({ item })=>item);
}
function matchesSearchTextWords(text, words) {
    return words.length > 0 && words.every((word)=>text.includes(word));
}
function searchTextWordPosition(text, words) {
    return words.reduce((score, word)=>score + Math.max(0, text.indexOf(word)), 0);
}

function search(items,query,options={}) {
  if (!searchWords(query).length) return items.slice(0,options.limit ?? items.length);
  return searchSeriesIndex(buildSeriesSearchIndex(items),query,options);
}
function matches(item,query) {
  return Boolean(item) && (!searchWords(query).length || createSearchScorer(query)(buildSeriesSearchIndex([item])[0]) !== null);
}
window.AeonTitleSearch={search,matches,normalizeSearchText};

})();
