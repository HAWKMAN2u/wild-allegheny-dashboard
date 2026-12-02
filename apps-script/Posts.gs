// ===========================================================================
// Posts.gs. The one standard log. One row per post per platform.
// You can type over format, lane, title, subject, figure and notes. The script
// only fills blanks (type a dash in figure to say "no figure"), except that it may re-decide a lane it chose itself while
// the post is under four days old (that is how companions get spotted).
// audience is Public or Subscriber, read from Facebook's own privacy setting on each post.
// Only Public posts are ranked. A subscriber post is always in the Companion lane.
// ===========================================================================
function figureNames_() {
  let t = readTable_(WA2.TAB.PORTRAITS, 1).rows.map(function (r) { return r['Figure']; });
  if (!t.length) {
    const sh = ss_().getSheetByName(WA2.TAB.OLD_TRACKER);
    if (sh && sh.getLastRow() > 2) t = sh.getRange(3, 1, sh.getLastRow() - 2, 1).getValues().map(function (r) { return r[0]; });
  }
  return t.filter(String);
}

function newPostRow_(platform, p) {
  return { post_id: platform + ':' + p.id, platform: platform, posted_at: p.time, format: '', lane: '', title: p.title || '',
    subject: '', figure: '', link: p.link, caption_start: String(p.message || '').replace(/\s+/g, ' ').trim().slice(0, 100),
    media_type: p.media_type, video_id: p.video_id || '', duration_sec: '', companion_of: '', ranked: true, auto_lane: '', notes: '', audience: '' };
}

// full = true reads the whole page history and carries over the old log. Otherwise the last 4 days.
function syncPosts_(full) {
  const now = Date.now();
  const tab = readTable_(WA2.TAB.POSTS, 1);
  const rows = tab.rows;
  const byId = {}, byKey = {};
  rows.forEach(function (r) { byId[r.post_id] = r; if (r.platform === 'FB') postKeys_(r).forEach(function (k) { byKey[k] = r; }); });
  const ctx = {};   // post_id -> { text, reactions, old_type, forced } known this run only
  let added = 0;

  // 1. Facebook
  const api = fetchFbPosts_(full ? null : 4);
  api.forEach(function (p) {
    const id = 'FB:' + p.id;
    let r = byId[id];
    if (!r) {
      const hit = postKeys_({ post_id: id, link: p.link, video_id: p.video_id }).map(function (k) { return byKey[k]; }).filter(Boolean)[0];
      if (hit) { delete byId[hit.post_id]; hit.post_id = id; r = hit; byId[id] = r; }
    }
    if (!r) { r = newPostRow_('FB', p); rows.push(r); byId[id] = r; added++; }
    r.posted_at = p.time; r.link = p.link; r.media_type = p.media_type;
    if (p.video_id) r.video_id = p.video_id;
    if (!r.title && p.title) r.title = p.title;
    if (!r.caption_start) r.caption_start = String(p.message || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    postKeys_(r).forEach(function (k) { byKey[k] = r; });
    ctx[id] = { text: p.message, reactions: p.reactions, sub: p.sub };
  });

  // 2. First build only: carry over what the old Posted Log and Portrait Tracker know.
  const index = figureIndex_(figureNames_());
  let carried = 0, oldOnly = 0;
  if (full) {
    readTable_(WA2.TAB.OLD_LOG, 1).rows.forEach(function (o) {
      if (!o.log_id) return;
      let r = byId[String(o.log_id)] || postKeys_(o).map(function (k) { return byKey[k]; }).filter(Boolean)[0];
      if (!r) {
        const mt = (String(o.notes || '').match(/media_type=(\w+)/) || [])[1] || (/\/reel\//.test(o.permalink_url) ? 'video' : '');
        const vid = (String(o.permalink_url || '').match(/\/(?:reel|videos?)\/(\d+)/) || [])[1] || '';
        r = newPostRow_('FB', { id: String(o.log_id).replace(/^FB:/, ''), time: isDate_(o.posted_at) ? o.posted_at : gDate_(o.posted_at),
          link: o.permalink_url, message: o.caption, media_type: mt, title: o.title, video_id: vid });
        r.notes = 'from the old log; not found in the page feed';
        rows.push(r); byId[r.post_id] = r; postKeys_(r).forEach(function (k) { byKey[k] = r; });
        ctx[r.post_id] = { text: o.caption, reactions: num_(o.reactions) || 0 };
        oldOnly++;
      }
      const c = ctx[r.post_id] = ctx[r.post_id] || { text: r.caption_start, reactions: 0 };
      c.old_type = String(o.post_type || '');
      c.forced = /subscriber|back forty/i.test(String(o.notes || ''));
      if (!r.title && o.title) r.title = o.title;
      if (!r.subject && o.subject) r.subject = o.subject;
      if (!r.figure && o.historical_figure) r.figure = canonFigure_(o.historical_figure, index);
      carried++;
    });
    const tr = ss_().getSheetByName(WA2.TAB.OLD_TRACKER);
    if (tr && tr.getLastRow() > 2) {
      tr.getRange(3, 1, tr.getLastRow() - 2, 13).getValues().forEach(function (v) {
        if (!v[0] || !v[12]) return;
        const r = postKeys_({ post_id: String(v[12]) }).map(function (k) { return byKey[k]; }).filter(Boolean)[0];
        // The old tracker matched a few figures to the wrong post (Greb and Heisman pointed at
        // another night's companion). Only trust its match when it names the same calendar day.
        const said = isDate_(v[2]) ? Utilities.formatDate(v[2], WA2.TZ, 'yyyy-MM-dd') : String(v[2] || '').slice(0, 10);
        if (r && said && Utilities.formatDate(new Date(r.posted_at), WA2.TZ, 'yyyy-MM-dd') !== said) return;
        if (r) r.figure = String(v[0]).trim();
      });
    }
  }

  // 3. Instagram, when switched on.
  if (props_().getProperty('WA2_IG') === 'on') {
    try {
      fetchIgPosts_(full ? 100 : 25).forEach(function (p) {
        const id = 'IG:' + p.id;
        let r = byId[id];
        if (!r) { r = newPostRow_('IG', p); rows.push(r); byId[id] = r; added++; }
        ctx[id] = { text: p.message, reactions: p.reactions };
      });
    } catch (e) { log_('syncPosts', 'instagram failed', String(e)); }
  }

  // 4. Clip lengths for videos that do not have one yet.
  const need = rows.filter(function (r) { return r.platform === 'FB' && r.video_id && r.duration_sec === '' && (full || ctx[r.post_id]); });
  if (need.length) {
    // Clip length is a nicety. If Meta or the rate limit refuses, carry on and fill it next run.
    try {
      const some = need.slice(0, 120);
      const lens = fetchVideoLengths_(some.map(function (r) { return String(r.video_id); }));
      some.forEach(function (r) { if (lens[r.video_id] !== undefined) r.duration_sec = lens[r.video_id]; });
    } catch (e) { log_('syncPosts', 'clip lengths skipped', String(e)); }
  }

  // Facebook's placeholder titles are not titles.
  rows.forEach(function (r) { if (/^Photos from |isn't available right now|^Timeline photos/i.test(String(r.title))) r.title = ''; });

  // 5. Lanes. Reactions for older rows come from the Metrics tab.
  const mReact = {};
  readTable_(WA2.TAB.METRICS, 2).rows.forEach(function (m) { mReact[m.post_id] = num_(m.reactions) || 0; });
  const info = function (r) {
    const c = ctx[r.post_id] || {};
    const t = isDate_(r.posted_at) ? r.posted_at.getTime() : gDate_(r.posted_at).getTime();
    return { r: r, c: c, time: t, age: (now - t) / 3600000, reactions: c.reactions !== undefined ? c.reactions : (mReact[r.post_id] || 0) };
  };
  const all = rows.map(info);
  const inScope = all.filter(function (x) { return full || x.age < 96 || !x.r.lane; });
  const pairs = pairCompanions_(all.filter(function (x) { return full || x.age < 100; }).map(function (x) {
    return { id: x.r.post_id, platform: x.r.platform, time: x.time, media_type: x.r.media_type, reactions: x.reactions, age_hours: x.age, forced: !!x.c.forced, sub: x.r.platform === 'IG' ? false : x.c.sub };
  }));
  const decide = function (x) {
    const r = x.r, text = x.c.text || r.caption_start;
    if (!r.figure) { const f = matchFigure_((r.title || '') + ' ' + text, index); if (f) r.figure = f; }
    const hand = r.lane && r.lane !== r.auto_lane;
    const guessBefore = audienceFor_(r.auto_lane);
    if (!hand) {
      const comp = r.post_id in pairs;
      r.lane = laneFor_({ media_type: r.media_type, hour: etHour_(new Date(x.time)), text: text, figure: r.figure, old_type: x.c.old_type, companion: comp });
      r.auto_lane = r.lane;
      r.companion_of = comp ? pairs[r.post_id] : '';
    }
    if (x.c.sub !== undefined) r.audience = x.c.sub ? AUD.SUB : AUD.PUBLIC;   // Facebook's own answer wins
    else if (!r.audience || r.audience === guessBefore) r.audience = audienceFor_(r.lane);
    if (!r.format) r.format = formatFor_({ media_type: r.media_type, duration_sec: r.duration_sec, title: r.title, text: text });
  };
  inScope.forEach(decide);
  // A figure known only on the companion belongs to its main post too (this is the Heisman and Greb fix).
  inScope.forEach(function (x) {
    const main = x.r.companion_of && byId[x.r.companion_of];
    if (main && x.r.figure && !main.figure) { main.figure = x.r.figure; decide(info(main)); }
  });
  // An Instagram copy of a Facebook post takes that post's lane, figure and title. Captions are
  // often reworded for Instagram, so the twin is the public Facebook post of the same kind,
  // posted within two days, whose opening words overlap most (at least 40%).
  const fbPublic = rows.filter(function (r) { return r.platform === 'FB' && r.lane !== LANE.COMPANION && r.audience !== AUD.SUB && r.caption_start; });
  rows.forEach(function (r) {
    if (r.platform !== 'IG' || (r.lane && r.lane !== r.auto_lane)) return;
    const t = new Date(r.posted_at).getTime();
    let best = null, bestScore = 0.4;
    fbPublic.forEach(function (f) {
      if (Math.abs(new Date(f.posted_at).getTime() - t) > 48 * 3600000) return;
      if ((f.media_type === 'video') !== (r.media_type === 'video')) return;
      const sc = wordOverlap_(f.caption_start, r.caption_start);
      if (sc > bestScore) { bestScore = sc; best = f; }
    });
    if (best) { r.lane = r.auto_lane = best.lane; if (!r.figure) r.figure = best.figure; if (!r.title) r.title = best.title; r.notes = 'twin of ' + best.post_id; }
  });
  rows.forEach(function (r) {
    if (!r.audience) r.audience = audienceFor_(r.lane);
    r.ranked = r.lane !== LANE.COMPANION && r.audience === AUD.PUBLIC;
  });

  rows.sort(function (a, b) { return new Date(b.posted_at) - new Date(a.posted_at); });
  writeTable_(WA2.TAB.POSTS, POSTS_H, rows, 1, ['post_id', 'video_id', 'companion_of']);
  return { posts: rows.length, added: added, carried_from_old_log: carried, old_log_only: oldOnly, fetched: api.length };
}
