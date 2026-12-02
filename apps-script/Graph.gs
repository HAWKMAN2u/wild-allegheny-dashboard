// ===========================================================================
// Graph.gs. Every call to Meta lives here. Metric names are the ones the old
// engine proved against this page (see its Metrics.gs notes), used the same way:
// story id, /insights, period=lifetime; reel id, /video_insights for follows.
// ===========================================================================
const G_BASE = 'https://graph.facebook.com/' + WA2.GRAPH + '/';
const G_POST_FIELDS = 'id,created_time,permalink_url,message,attachments{media_type,type,title,target{id}},' +
  'reactions.summary(total_count),comments.summary(true),shares';
// privacy.description reads "Subscribers only" on subscriber posts and "Public" on the rest.
// Proven on this page 2026-12-01 (Audience Probe tab): 30 of 30 posts matched.
const G_PRIVACY = ',privacy';
const G_ENGAGE_FIELDS = 'reactions.summary(total_count),comments.summary(true),shares';
const G_VIDEO_METRICS = ['post_media_view', 'post_video_views', 'post_video_views_unique',
  'post_video_avg_time_watched', 'post_video_view_time'];
const G_PHOTO_METRICS = ['post_media_view'];
const G_REEL_FALLBACK = ['post_video_followers', 'blue_reels_play_count', 'post_video_avg_time_watched', 'post_video_view_time'];
const G_MS = { post_video_avg_time_watched: true, post_video_view_time: true };
const G_REACH_CANDIDATES = ['post_impressions_unique', 'post_total_media_view_unique'];

function gDate_(s) { return new Date(String(s).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')); }
function gGet_(url) {
  const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  return { code: r.getResponseCode(), text: r.getContentText() };
}
// Google limits how fast one script may call one host. Twenty at once was refused on
// 2026-12-01 and ten at once passed, so requests go out ten at a time, at most one batch a
// second. A refused batch waits and tries again. If it is still refused, those requests
// come back as "not answered" (code 0) so the run keeps what it already has.
function gAll_(urls) {
  const out = [];
  let refused = 0;
  for (let i = 0; i < urls.length; i += 10) {
    const t0 = Date.now();
    const batch = urls.slice(i, i + 10).map(function (u) { return { url: u, muteHttpExceptions: true }; });
    let res = null;
    // Past 290 seconds, stop asking so the run can still save what it has before Google's 360 second cutoff.
    const late = Date.now() - RUN_STARTED > 290000;
    for (let attempt = 0; attempt < 3 && !res && refused < 3 && !late; attempt++) {
      try { res = UrlFetchApp.fetchAll(batch); }
      catch (e) {
        if (!/too many times|rateMax/i.test(String(e))) throw e;
        Utilities.sleep(15000);
      }
    }
    if (res) res.forEach(function (r) { out.push({ code: r.getResponseCode(), text: r.getContentText() }); });
    else { refused++; batch.forEach(function () { out.push({ code: 0, text: '' }); }); }
    const spent = Date.now() - t0;
    if (i + 10 < urls.length && spent < 1000) Utilities.sleep(1000 - spent);
  }
  if (refused) log_('gAll_', 'rate limited', refused + ' batches not answered; they will be picked up next run');
  return out;
}

// Posts on the page, newest first. sinceDays null means everything.
function fetchFbPosts_(sinceDays) {
  const tok = '&access_token=' + encodeURIComponent(token_());
  const since = sinceDays ? '&since=' + Math.floor((Date.now() - sinceDays * 86400000) / 1000) : '';
  let edge = 'published_posts';
  let withPrivacy = true;
  const listUrl = function () { return G_BASE + pageId_() + '/' + edge + '?fields=' + encodeURIComponent(G_POST_FIELDS + (withPrivacy ? G_PRIVACY : '')) + '&limit=50' + since + tok; };
  let url = listUrl();
  const out = [];
  let pages = 0;
  while (url && pages < 30) {
    const r = gGet_(url);
    if (r.code !== 200) {
      if (pages === 0 && withPrivacy) { withPrivacy = false; url = listUrl(); continue; }
      if (edge === 'published_posts' && pages === 0) { edge = 'posts'; url = listUrl(); continue; }
      throw new Error('Graph ' + r.code + ' listing posts: ' + scrub_(r.text).slice(0, 300));
    }
    const body = JSON.parse(r.text);
    (body.data || []).forEach(function (p) {
      const att = (p.attachments && p.attachments.data && p.attachments.data[0]) || {};
      const mt = String(att.media_type || att.type || '').toLowerCase();
      const link = p.permalink_url || '';
      const m = link.match(/\/(?:reel|videos?)\/(\d+)/);
      out.push({
        id: String(p.id), time: gDate_(p.created_time), link: link, message: p.message || '',
        media_type: mt, title: mt === 'video' ? String(att.title || '').trim() : '',
        sub: (p.privacy && p.privacy.description) ? /subscriber/i.test(p.privacy.description) : undefined,
        video_id: mt === 'video' ? (m ? m[1] : String((att.target && att.target.id) || '')) : '',
        reactions: (p.reactions && p.reactions.summary && p.reactions.summary.total_count) || 0,
        comments: (p.comments && p.comments.summary && p.comments.summary.total_count) || 0,
        shares: (p.shares && p.shares.count) || 0
      });
    });
    pages++;
    url = (body.paging && body.paging.next) ? body.paging.next : null;
  }
  return out;
}

function fetchVideoLengths_(videoIds) {
  const tok = '&access_token=' + encodeURIComponent(token_());
  const res = gAll_(videoIds.map(function (v) { return G_BASE + v + '?fields=length' + tok; }));
  const out = {};
  res.forEach(function (r, i) {
    if (r.code !== 200) return;
    const b = JSON.parse(r.text);
    if (typeof b.length === 'number') out[videoIds[i]] = Math.round(b.length * 1000) / 1000;
  });
  return out;
}

function absorb_(text, into) {
  let body;
  try { body = JSON.parse(text); } catch (e) { return; }
  (body.data || []).forEach(function (d) {
    const v = d.values && d.values[0] && d.values[0].value;
    if (typeof v === 'number') into[d.name] = G_MS[d.name] ? Math.round(v) / 1000 : v;
  });
}

// items: [{ post_id, story_id, video_id, media_type }]. Returns { post_id: metrics }.
// Every number carries the metric that answered, in m.served. A number Meta did not
// answer stays blank. Blank never means zero.
function fetchFbMetrics_(items) {
  const tok = '&access_token=' + encodeURIComponent(token_());
  const reach = props_().getProperty('WA2_FB_REACH_METRIC') || '';
  const reqs = [];
  items.forEach(function (it, i) {
    if (it.story_id) {
      reqs.push({ i: i, kind: 'post', url: G_BASE + it.story_id + '?fields=' + encodeURIComponent(G_ENGAGE_FIELDS) + tok });
      const names = (it.media_type === 'video' ? G_VIDEO_METRICS : G_PHOTO_METRICS).concat(reach ? [reach] : []);
      reqs.push({ i: i, kind: 'ins', names: names, base: G_BASE + it.story_id + '/insights?period=lifetime' + tok + '&metric=' });
    }
    if (it.video_id && !(it.skip_follows && it.story_id)) {
      const names = it.story_id ? ['post_video_followers'] : G_REEL_FALLBACK;
      reqs.push({ i: i, kind: 'reel', names: names, base: G_BASE + it.video_id + '/video_insights?' + tok.slice(1) + '&metric=' });
    }
  });
  reqs.forEach(function (q) { if (!q.url) q.url = q.base + encodeURIComponent(q.names.join(',')); });
  const res = gAll_(reqs.map(function (q) { return q.url; }));

  const raw = items.map(function () { return { ins: {}, reel: {}, post: null, notes: [] }; });
  const retry = [];
  res.forEach(function (r, k) {
    const q = reqs[k], slot = raw[q.i];
    if (r.code === 200) {
      if (q.kind === 'post') { try { slot.post = JSON.parse(r.text); } catch (e) { slot.notes.push('post fields unreadable'); } }
      else absorb_(r.text, slot[q.kind]);
    } else if (r.code === 400 && /\(#100\)/.test(r.text) && q.names && q.names.length > 1) {
      // One name this post does not have fails the whole call. Ask one at a time and keep what answers.
      q.names.forEach(function (n) { retry.push({ i: q.i, kind: q.kind, url: q.base + encodeURIComponent(n) }); });
    } else {
      slot.notes.push(q.kind + ' ' + r.code);
    }
  });
  if (retry.length) {
    gAll_(retry.map(function (q) { return q.url; })).forEach(function (r, k) {
      if (r.code === 200) absorb_(r.text, raw[retry[k].i][retry[k].kind]);
    });
  }

  const out = {};
  items.forEach(function (it, i) {
    const s = raw[i], m = { served: [] };
    const put = function (field, src, edge, name) {
      if (typeof src[name] === 'number' && m[field] === undefined) { m[field] = src[name]; m.served.push(field + '=' + edge + '/' + name); }
    };
    if (s.post) {
      m.reactions = (s.post.reactions && s.post.reactions.summary && s.post.reactions.summary.total_count) || 0;
      m.comments = (s.post.comments && s.post.comments.summary && s.post.comments.summary.total_count) || 0;
      m.shares = (s.post.shares && s.post.shares.count) || 0;
      m.served.push('reactions,comments,shares=post fields');
    }
    put('views', s.ins, 'insights', 'post_media_view');
    put('views_3s', s.ins, 'insights', 'post_video_views');
    put('unique_viewers_3s', s.ins, 'insights', 'post_video_views_unique');
    put('avg_watch_sec', s.ins, 'insights', 'post_video_avg_time_watched');
    put('watch_time_sec', s.ins, 'insights', 'post_video_view_time');
    if (reach) put('reach', s.ins, 'insights', reach);
    put('follows', s.reel, 'video_insights', 'post_video_followers');
    put('views', s.reel, 'video_insights', 'blue_reels_play_count');
    put('avg_watch_sec', s.reel, 'video_insights', 'post_video_avg_time_watched');
    put('watch_time_sec', s.reel, 'video_insights', 'post_video_view_time');
    if (!it.story_id && !it.video_id) s.notes.push('no id Meta can measure');
    m.served = m.served.join(' ');
    m.note = s.notes.join('; ');
    out[it.post_id] = m;
  });
  return out;
}

// Finds out once whether this page serves a reach number, and remembers the answer.
function probeReachMetric_(storyId) {
  const tok = '&access_token=' + encodeURIComponent(token_());
  let found = '';
  G_REACH_CANDIDATES.forEach(function (n) {
    if (found) return;
    const r = gGet_(G_BASE + storyId + '/insights?period=lifetime&metric=' + n + tok);
    const got = {};
    if (r.code === 200) absorb_(r.text, got);
    if (typeof got[n] === 'number') found = n;
  });
  if (found) props_().setProperty('WA2_FB_REACH_METRIC', found); else props_().deleteProperty('WA2_FB_REACH_METRIC');
  return found || 'none served';
}

// ---- Instagram. Off until stepIG2_turnOnInstagram is run. Uses the same page token. ----
function igId_() {
  let id = props_().getProperty('IG_BUSINESS_ACCOUNT_ID');
  if (id) return id;
  const r = gGet_(G_BASE + pageId_() + '?fields=instagram_business_account&access_token=' + encodeURIComponent(token_()));
  if (r.code !== 200) throw new Error('Instagram lookup failed: ' + scrub_(r.text).slice(0, 200));
  const b = JSON.parse(r.text);
  id = b.instagram_business_account && b.instagram_business_account.id;
  if (!id) throw new Error('No Instagram business account is linked to the page.');
  props_().setProperty('IG_BUSINESS_ACCOUNT_ID', id);
  return id;
}
// IG metric names by post kind. The defaults are from Meta's documentation as I last knew it
// and are NOT yet proven on this account. stepIG1_testInstagram tests each name on a real post
// and stores the ones that answer, so nothing unproven is asked for every day.
const IG_REEL_CANDIDATES = ['views', 'reach', 'shares', 'ig_reels_avg_watch_time'];
const IG_POST_CANDIDATES = ['views', 'reach', 'shares'];
function igNames_(isVideo) {
  const saved = props_().getProperty(isVideo ? 'WA2_IG_REEL_METRICS' : 'WA2_IG_POST_METRICS');
  return saved !== null ? saved.split(',').filter(String) : (isVideo ? IG_REEL_CANDIDATES : IG_POST_CANDIDATES);
}

function fetchIgPosts_(limit) {
  const fields = 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count';
  let url = G_BASE + igId_() + '/media?fields=' + fields + '&limit=' + Math.min(limit || 50, 50) + '&access_token=' + encodeURIComponent(token_());
  const out = [];
  let pages = 0;
  while (url && out.length < (limit || 50) && pages < 10) {
    const r = gGet_(url);
    if (r.code !== 200) throw new Error('Instagram media list failed (' + r.code + '): ' + scrub_(r.text).slice(0, 200));
    const body = JSON.parse(r.text);
    (body.data || []).forEach(function (p) {
      const reel = p.media_product_type === 'REELS' || p.media_type === 'VIDEO';
      out.push({ id: String(p.id), time: gDate_(p.timestamp), link: p.permalink || '', message: p.caption || '',
        media_type: reel ? 'video' : (p.media_type === 'CAROUSEL_ALBUM' ? 'album' : 'photo'),
        reactions: p.like_count || 0, comments: p.comments_count || 0 });
    });
    pages++;
    url = (body.paging && body.paging.next) ? body.paging.next : null;
  }
  return out.slice(0, limit || 50);
}

function fetchIgMetrics_(items) {
  const tok = '&access_token=' + encodeURIComponent(token_());
  const out = {};
  items.forEach(function (it) {
    const id = String(it.post_id).replace(/^IG:/, '');
    const m = { served: [] }, notes = [];
    const base = gGet_(G_BASE + id + '?fields=like_count,comments_count' + tok);
    if (base.code === 200) {
      const b = JSON.parse(base.text);
      if (typeof b.like_count === 'number') m.reactions = b.like_count;      // absent when likes are hidden: stays blank, not zero
      if (typeof b.comments_count === 'number') m.comments = b.comments_count;
      m.served.push('reactions,comments=ig media fields like_count,comments_count');
    } else notes.push('media ' + base.code);
    const names = igNames_(it.media_type === 'video');
    const got = {};
    if (names.length) {
      const r = gGet_(G_BASE + id + '/insights?metric=' + names.join(',') + tok);
      if (r.code === 200) absorb_(r.text, got);
      else { notes.push('insights ' + r.code); names.forEach(function (n) { const one = gGet_(G_BASE + id + '/insights?metric=' + n + tok); if (one.code === 200) absorb_(one.text, got); }); }
    }
    if (typeof got.views === 'number') { m.views = got.views; m.served.push('views=ig insights/views'); }
    if (typeof got.reach === 'number') { m.reach = got.reach; m.served.push('reach=ig insights/reach'); }
    if (typeof got.shares === 'number') { m.shares = got.shares; m.served.push('shares=ig insights/shares'); }
    if (typeof got.ig_reels_avg_watch_time === 'number') { m.avg_watch_sec = Math.round(got.ig_reels_avg_watch_time) / 1000; m.served.push('avg_watch_sec=ig insights/ig_reels_avg_watch_time (ms to seconds)'); }
    m.served = m.served.join(' '); m.note = notes.join('; ');
    out[it.post_id] = m;
  });
  return out;
}

// Tests Instagram on real posts before anything is switched on: can the token list the
// posts, and which metric names answer for a reel and for a photo. Stores what answered.
function testInstagram_() {
  const tok = '&access_token=' + encodeURIComponent(token_());
  const posts = fetchIgPosts_(25);
  const report = { posts_listed: posts.length };
  // Which permissions the token really carries.
  try {
    const pr = gGet_(G_BASE + 'me/permissions?' + tok.slice(1));
    if (pr.code === 200) report.token_permissions = (JSON.parse(pr.text).data || []).filter(function (x) { return x.status === 'granted'; }).map(function (x) { return x.permission; }).join(', ');
    else report.token_permissions = 'could not read (' + pr.code + ')';
  } catch (e) { report.token_permissions = 'could not read'; }
  [['reel', true, IG_REEL_CANDIDATES, 'WA2_IG_REEL_METRICS'], ['photo', false, IG_POST_CANDIDATES, 'WA2_IG_POST_METRICS']].forEach(function (k) {
    const sample = posts.filter(function (p) { return (p.media_type === 'video') === k[1]; })[0];
    if (!sample) { report[k[0]] = 'no recent ' + k[0] + ' to test'; return; }
    const ok = [], bad = [];
    k[2].forEach(function (n) {
      const r = gGet_(G_BASE + sample.id + '/insights?metric=' + n + tok);
      const got = {};
      if (r.code === 200) absorb_(r.text, got);
      if (typeof got[n] === 'number') ok.push(n + '=' + got[n]); else bad.push(n + ' (' + r.code + ')');
      // Keep Meta's own words for the first refusal, so the cause is known and not guessed.
      if (typeof got[n] !== 'number' && !report.first_refusal) {
        let msg = r.text;
        try { const e = JSON.parse(r.text).error; msg = '#' + e.code + (e.error_subcode ? '/' + e.error_subcode : '') + ' ' + e.type + ': ' + e.message; } catch (x) { /* keep raw text */ }
        report.first_refusal = scrub_(msg).slice(0, 300);
      }
    });
    // Never store a blank value: the Script Properties page refuses to save while any value is blank.
    if (ok.length) props_().setProperty(k[3], ok.map(function (x) { return x.split('=')[0]; }).join(','));
    else props_().deleteProperty(k[3]);
    report[k[0]] = { tested_on: sample.link, answered: ok, not_answered: bad };
  });
  return report;
}

// ---- One-time test: does Facebook say which posts are subscriber-only? ----
// Reads two plain fields for the 30 newest posts and writes them beside the script's own
// guess, in a tab called Audience Probe. It changes nothing else.
function probeAudience_() {
  const ss = ss_();
  if (ss.getSheetByName(WA2.TAB.PROBE)) return 'already done';
  const tok = '&access_token=' + encodeURIComponent(token_());
  const posts = readTable_(WA2.TAB.POSTS, 1).rows.filter(function (r) { return /^FB:\d+_\d+$/.test(r.post_id); }).slice(0, 30);
  const fields = ['privacy', 'is_eligible_for_promotion', 'status_type', 'is_hidden', 'promotable_id'];
  const urls = [];
  posts.forEach(function (r) { fields.forEach(function (f) { urls.push(G_BASE + String(r.post_id).replace('FB:', '') + '?fields=' + f + tok); }); });
  const res = gAll_(urls);
  const out = [['post_id', 'posted_at', 'script guess', 'lane', 'caption_start'].concat(fields)];
  posts.forEach(function (r, i) {
    const row = [r.post_id, r.posted_at, r.audience, r.lane, r.caption_start];
    fields.forEach(function (f, j) {
      const x = res[i * fields.length + j];
      let v = 'no answer (' + x.code + ')';
      if (x.code === 200) { try { const b = JSON.parse(x.text); v = b[f] === undefined ? 'not given' : JSON.stringify(b[f]); } catch (e) { v = 'unreadable'; } }
      row.push(String(v).slice(0, 200));
    });
    out.push(row);
  });
  const sh = ss.insertSheet(WA2.TAB.PROBE);
  sh.getRange(1, 1, out.length, 1).setNumberFormat('@');
  sh.getRange(1, 1, out.length, out[0].length).setValues(out);
  return 'checked ' + posts.length + ' posts';
}
