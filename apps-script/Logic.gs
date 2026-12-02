// ===========================================================================
// Logic.gs. Pure rules, no Google services, so they can be tested off the sheet.
// ===========================================================================
const LANE = { PORTRAIT: 'Portrait', PLACE: 'Place and lore', MORNING: 'Morning photo',
  WILD: 'Trail cam and wildlife', PERSONAL: 'Personal and page', COMPANION: 'Companion' };
const AUD = { PUBLIC: 'Public', SUB: 'Subscriber' };
function audienceFor_(lane) { return lane === LANE.COMPANION ? AUD.SUB : AUD.PUBLIC; }
const LANE_ORDER = ['Portrait', 'Place and lore', 'Morning photo', 'Trail cam and wildlife', 'Personal and page'];

const WILD_WORDS = ['deer', 'buck', 'bucks', 'doe', 'fawn', 'bear', 'cub', 'fisher', 'fishers', 'coyote',
  'bobcat', 'elk', 'eagle', 'heron', 'porcupine', 'snake', 'rattlesnake', 'trout', 'turkey', 'grouse',
  'beaver', 'otter', 'mink', 'raccoon', 'raccoons', 'salamander', 'hellbender', 'fox', 'whitetail',
  'trail cam', 'trail cams', 'trail camera', 'trail cameras', 'mock scrape', 'mock scrapes', 'on camera'];
const WINDOWS = [{ name: '24h', hours: 24, grace: 3 }, { name: '72h', hours: 72, grace: 6 },
  { name: '10d', hours: 240, grace: 12 }, { name: '3mo', hours: 2160, grace: 48 }];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function norm_(s) { return String(s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim(); }
function esc_(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function num_(v) { return (typeof v === 'number' && isFinite(v)) ? v : (v !== '' && v !== null && v !== undefined && !isNaN(Number(v)) ? Number(v) : null); }
function median_(a) {
  const s = a.filter(function (x) { return typeof x === 'number'; }).sort(function (x, y) { return x - y; });
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Every id that could identify one Facebook post: story id, story number, reel or video id.
function postKeys_(o) {
  const keys = {};
  const add = function (v) { const s = String(v || '').trim(); if (s) keys[s] = true; };
  const id = String((o && (o.post_id || o.log_id)) || '').replace(/^FB:/, '').replace(/^manual_reel_/, '');
  if (id) { add(id); if (id.indexOf('_') > -1) add(id.split('_').pop()); }
  const fid = String((o && o.fb_post_id) || '').trim();
  if (fid) { add(fid); if (fid.indexOf('_') > -1) add(fid.split('_').pop()); }
  add(o && o.video_id);
  const link = String((o && (o.link || o.permalink_url)) || '');
  let m = link.match(/\/reel\/(\d+)/); if (m) add(m[1]);
  m = link.match(/\/videos?\/(\d+)/); if (m) add(m[1]);
  m = link.match(/(?:\/posts\/|story_fbid=|fbid=)(pfbid\w+|\d+)/); if (m) add(m[1]);
  return Object.keys(keys);
}

// Figure names to look for. "Nessmuk (George Washington Sears)" gives both names.
function figureIndex_(figures) {
  const out = [];
  (figures || []).forEach(function (f) {
    const canon = String(f || '').trim();
    if (!canon) return;
    const m = canon.match(/^(.*?)\s*\((.*)\)\s*$/);
    const names = [m ? m[1] : canon];
    if (m && m[2].indexOf(',') < 0 && m[2].split(' ').every(function (w) { return /^[A-Z]/.test(w); })) names.push(m[2]);
    names.forEach(function (n) { if (n.replace(/[^a-z]/gi, '').length >= 6) out.push({ name: norm_(n), canon: canon }); });
  });
  return out;
}
// Earliest name in the text wins. On a tie the longer name wins.
function matchFigure_(text, index) {
  const t = norm_(text).slice(0, 400);
  let best = null;
  index.forEach(function (f) {
    const m = t.match(new RegExp('(^|[^a-z])' + esc_(f.name) + '([^a-z]|$)'));
    if (!m) return;
    const pos = m.index;
    if (!best || pos < best.pos || (pos === best.pos && f.name.length > best.len)) best = { pos: pos, len: f.name.length, canon: f.canon };
  });
  return best ? best.canon : '';
}
// Map a name from the old log onto the Portraits name when they are clearly the same person.
function canonFigure_(name, index) {
  const n = norm_(name);
  if (!n) return '';
  let hit = '';
  index.forEach(function (f) { if (f.name === n) hit = f.canon; });
  if (hit) return hit;
  index.forEach(function (f) {
    if (!hit && n.length >= 8 && f.name.length >= 8 && (f.name.indexOf(n) > -1 || n.indexOf(f.name) > -1)) hit = f.canon;
  });
  return hit || String(name).trim();
}

function hasWild_(text) {
  const t = norm_(text).slice(0, 200);
  return WILD_WORDS.some(function (w) { return new RegExp('(^|[^a-z])' + esc_(w) + '([^a-z]|$)').test(t); });
}
function hasYear_(text) { return /\b1[6-9]\d\d\b/.test(String(text || '').slice(0, 220)); }
function isPersonal_(text) {
  const t = String(text || '').trim();
  if (/^(good morning|that's me|polk |posting this|please read|thank you|here's some pictures|peak fall)/i.test(t)) return true;
  return /\b(I|I'm|I'll|I've|I'd|my)\b/.test(t.slice(0, 130)) && !hasYear_(t);
}

function formatFor_(p) {
  if (/pick one/i.test((p.title || '') + ' ' + String(p.text || '').slice(0, 200))) return 'Pick One short';
  const mt = String(p.media_type || '').toLowerCase();
  if (mt === 'video') return (num_(p.duration_sec) !== null && num_(p.duration_sec) >= 90) ? 'long form' : 'reel';
  if (mt === 'photo' || mt === 'album' || mt === 'link') return mt;
  return mt || 'other';
}

// p: { media_type, hour (0 to 23, Eastern), text, figure, old_type, companion }
function laneFor_(p) {
  if (p.companion) return LANE.COMPANION;
  const mt = String(p.media_type || '').toLowerCase();
  const isVideo = mt === 'video';
  const ot = String(p.old_type || '');
  if (ot === 'trail_clip' && (!p.figure || p.figure === '-') && !hasYear_(p.text)) return LANE.WILD;
  if (ot === 'ai_portrait_animation' || ot === 'historical_figure') return LANE.PORTRAIT;
  if (p.figure && p.figure !== '-' && isVideo) return LANE.PORTRAIT;
  if (isVideo && hasWild_(p.text) && !hasYear_(p.text)) return LANE.WILD;
  if (mt === 'link' || isPersonal_(p.text)) return LANE.PERSONAL;
  if ((mt === 'photo' || mt === 'album') && p.hour >= 4 && p.hour <= 9) return LANE.MORNING;
  return LANE.PLACE;
}

// sub on a post: true when Facebook says subscribers only, false when it says public,
// undefined when Facebook did not say (then the reactions guess below is used).
// Companion posts: the extra post put up beside a main post. Posts on one platform within
// 90 minutes of the first one form a group. The main post is the one with the most reactions
// (the first video while everything is still new). Another post in the group is a companion
// when it has 2 or fewer reactions. A post under a day old counts as a companion only if it
// is not the first video. posts: [{id, platform, time (ms), media_type, reactions, age_hours, forced}]
function pairCompanions_(posts) {
  const out = {};
  const byPlatform = {};
  posts.forEach(function (p) { (byPlatform[p.platform] = byPlatform[p.platform] || []).push(p); });
  Object.keys(byPlatform).forEach(function (pf) {
    const list = byPlatform[pf].sort(function (a, b) { return a.time - b.time; });
    let i = 0;
    while (i < list.length) {
      const group = [list[i]];
      let j = i + 1;
      while (j < list.length && list[j].time - list[i].time <= 90 * 60000) { group.push(list[j]); j++; }
      // The main post is never a known subscriber post.
      const cands = group.filter(function (g) { return g.sub !== true; });
      let main = null;
      cands.forEach(function (g) { if ((g.reactions || 0) > ((main && main.reactions) || 0)) main = g; });
      if (!main) main = cands.filter(function (g) { return g.media_type === 'video'; })[0] || cands[0] || null;
      group.forEach(function (g) {
        if (g === main) return;
        if (g.sub === true) { out[g.id] = main ? main.id : ''; return; }   // Facebook says subscribers only
        if (g.sub === false || !main) return;                             // Facebook says public: a normal post
        if ((g.reactions || 0) > 2) return;                               // audience unknown: fall back to the guess
        if ((main.reactions || 0) > 2 || g.age_hours < 24) out[g.id] = main.id;
      });
      i = j;
    }
  });
  posts.forEach(function (p) { if (p.forced && p.sub !== false && !(p.id in out)) out[p.id] = ''; });
  return out;   // id -> main id ('' when a companion has no main post in the log)
}

// Which snapshot windows a post is inside right now. have: { '24h': true, ... }
function dueWindows_(ageHours, have) {
  return WINDOWS.filter(function (w) { return ageHours >= w.hours && ageHours <= w.hours + w.grace && !(have && have[w.name]); })
    .map(function (w) { return w.name; });
}
function missedWindows_(ageHours, have) {
  return WINDOWS.filter(function (w) { return ageHours > w.hours + w.grace && !(have && have[w.name]); })
    .map(function (w) { return w.name; });
}

function hookRate_(views3s, views) {
  const a = num_(views3s), b = num_(views);
  if (a === null || b === null || b <= 0 || a <= 0) return '';
  return Math.round(a / b * 1000) / 1000;
}

// Score 0 to 100 for each ranked row: percentile on views (40%), reactions (30%), shares (30%).
// rows: [{id, views, reactions, shares}]. Rows with no views get no score.
function scores_(rows) {
  const ok = rows.filter(function (r) { return num_(r.views) !== null; });
  const pct = function (key) {
    const vals = ok.map(function (r) { return num_(r[key]) || 0; });
    const res = {};
    ok.forEach(function (r) {
      const v = num_(r[key]) || 0;
      const below = vals.filter(function (x) { return x < v; }).length;
      res[r.id] = ok.length > 1 ? below / (ok.length - 1) : 1;
    });
    return res;
  };
  const pv = pct('views'), pr = pct('reactions'), ps = pct('shares');
  const out = {};
  ok.forEach(function (r) { out[r.id] = Math.round(100 * (0.4 * pv[r.id] + 0.3 * pr[r.id] + 0.3 * ps[r.id])); });
  return out;
}

// Soonest coming anniversary of any "Mon D" date written in the hard dates text.
function nextHardDate_(text, today) {
  const re = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/gi;
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let best = null, m;
  while ((m = re.exec(String(text || '')))) {
    const mon = MONTHS.indexOf(m[1].toLowerCase().slice(0, 3)), day = Number(m[2]);
    if (mon < 0 || day < 1 || day > 31) continue;
    let d = new Date(t0.getFullYear(), mon, day);
    if (d < t0) d = new Date(t0.getFullYear() + 1, mon, day);
    if (!best || d < best) best = d;
  }
  return best;
}
function isDate_(x) { return Object.prototype.toString.call(x) === '[object Date]' && !isNaN(x.getTime()); }

// ---- Sun and moon, worked out from the date alone (no outside service) ----
// Moon: age in days since new moon, from the average 29.53 day cycle. Good to about half a day.
function moonInfo_(date) {
  const SYN = 29.530588853, REF = Date.UTC(2000, 0, 6, 18, 14);
  let age = ((date.getTime() - REF) / 86400000) % SYN;
  if (age < 0) age += SYN;
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  const edges = [1.0, 6.38, 8.38, 13.77, 15.77, 21.15, 23.15, 28.53];
  let name = names[0];
  for (let i = 0; i < edges.length; i++) { if (age >= edges[i]) name = names[(i + 1) % 8]; }
  let toFull = SYN / 2 - age;
  if (toFull < -1) toFull += SYN;
  return { phase: name, lit_percent: Math.round((1 - Math.cos(2 * Math.PI * age / SYN)) / 2 * 100), days_to_full: Math.round(toFull) };
}
// Sunrise and sunset for a place, as Date objects. Standard almanac method, good to a few minutes.
function sunTimes_(date, lat, lon) {
  const rad = Math.PI / 180, start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const n = Math.floor((Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - start) / 86400000);
  const lngHour = lon / 15;
  const calc = function (rise) {
    const t = n + ((rise ? 6 : 18) - lngHour) / 24;
    const M = 0.9856 * t - 3.289;
    let L = (M + 1.916 * Math.sin(M * rad) + 0.020 * Math.sin(2 * M * rad) + 282.634) % 360; if (L < 0) L += 360;
    let RA = Math.atan(0.91764 * Math.tan(L * rad)) / rad; RA = ((RA % 360) + 360) % 360;
    RA = (RA + Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90) / 15;
    const sinDec = 0.39782 * Math.sin(L * rad), cosDec = Math.cos(Math.asin(sinDec));
    const cosH = (Math.cos(90.833 * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
    if (cosH > 1 || cosH < -1) return null;
    const Hh = (rise ? 360 - Math.acos(cosH) / rad : Math.acos(cosH) / rad) / 15;
    let UT = (Hh + RA - 0.06571 * t - 6.622 - lngHour) % 24; if (UT < 0) UT += 24;
    let ms = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) + UT * 3600000;
    return new Date(ms);
  };
  return { sunrise: calc(true), sunset: calc(false) };
}

// Share of distinct words two caption openings have in common (0 to 1).
function wordOverlap_(a, b) {
  const words = function (s) { const o = {}; norm_(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').forEach(function (w) { if (w.length > 2) o[w] = true; }); return o; };
  const A = words(a), B = words(b);
  const ka = Object.keys(A), kb = Object.keys(B);
  if (!ka.length || !kb.length) return 0;
  const both = ka.filter(function (w) { return B[w]; }).length;
  return both / Math.min(ka.length, kb.length);
}
