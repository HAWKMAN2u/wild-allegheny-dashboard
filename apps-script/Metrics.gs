// ===========================================================================
// Metrics.gs. Latest numbers per post (Metrics tab) and fixed-age snapshots
// (Post Snapshots tab). Snapshots are only ever added, never changed.
// ===========================================================================
function labelFor_(r) { return String((r.figure && r.figure !== '-' ? r.figure : '') || r.title || r.caption_start || '').slice(0, 70); }
function ageHours_(r, now) { return Math.round(((now || Date.now()) - new Date(r.posted_at).getTime()) / 360000) / 10; }

// haveFollows: post ids that already hold a follows number. For posts over 45 days old that
// number has stopped moving, so the extra call is skipped.
function fetchMetricsFor_(posts, haveFollows) {
  const fb = posts.filter(function (r) { return r.platform === 'FB'; }).map(function (r) {
    const id = String(r.post_id).replace(/^FB:/, '');
    return { post_id: r.post_id, story_id: /^\d+_\d+$/.test(id) ? id : '', video_id: String(r.video_id || ''), media_type: r.media_type,
      skip_follows: !!(haveFollows && haveFollows[r.post_id] && Date.now() - new Date(r.posted_at).getTime() > 45 * 86400000) };
  });
  const out = fb.length ? fetchFbMetrics_(fb) : {};
  const ig = posts.filter(function (r) { return r.platform === 'IG'; });
  if (ig.length && props_().getProperty('WA2_IG') === 'on') {
    const got = fetchIgMetrics_(ig);
    Object.keys(got).forEach(function (k) { out[k] = got[k]; });
  }
  return out;
}

// Merge fresh numbers into the Metrics tab and rewrite it with scores.
function writeMetrics_(posts, fresh) {
  const now = new Date();
  const old = {};
  readTable_(WA2.TAB.METRICS, 2).rows.forEach(function (m) { old[m.post_id] = m; });
  const fields = ['views', 'views_3s', 'unique_viewers_3s', 'reach', 'reactions', 'comments', 'shares', 'follows', 'avg_watch_sec', 'watch_time_sec'];
  const rows = posts.map(function (r) {
    const m = old[r.post_id] || { post_id: r.post_id };
    const f = fresh[r.post_id];
    if (f && f.served) {
      // Keep yesterday's views so the email can show what is still climbing.
      const prevAt = m.views_prev_at ? new Date(m.views_prev_at).getTime() : 0;
      if (f.views !== undefined && m.views !== '' && m.views !== undefined && m.updated_at && now.getTime() - prevAt > 20 * 3600000) {
        m.views_prev = m.views; m.views_prev_at = m.updated_at;
      }
      fields.forEach(function (k) { if (f[k] !== undefined) m[k] = f[k]; });
      m.served = f.served; m.fetch_note = f.note || ''; m.updated_at = now;
    }
    m.posted_at = r.posted_at; m.lane = r.lane; m.format = r.format; m.label = labelFor_(r);
    m.duration_sec = r.duration_sec; m.age_hours = ageHours_(r, now.getTime());
    m.hook_rate = r.media_type === 'video' ? hookRate_(m.views_3s, m.views) : '';
    m._ranked = r.ranked !== false && r.ranked !== 'FALSE' && r.platform === 'FB';
    return m;
  });
  const sc = scores_(rows.filter(function (m) { return m._ranked; }).map(function (m) {
    return { id: m.post_id, views: m.views, reactions: m.reactions, shares: m.shares };
  }));
  rows.forEach(function (m) { m.score = sc[m.post_id] !== undefined ? sc[m.post_id] : ''; });
  writeTable_(WA2.TAB.METRICS, METRICS_H, rows, 2, ['post_id']);
  const sh = ss_().getSheetByName(WA2.TAB.METRICS);
  if (rows.length) sh.getRange(3, METRICS_H.indexOf('hook_rate') + 1, rows.length, 1).setNumberFormat('0.0%');
  return rows.length;
}

// Daily: fresh numbers for every post, newest first, inside the time budget.
function refreshAllMetrics_() {
  const started = Date.now();
  const posts = readTable_(WA2.TAB.POSTS, 1).rows;
  // Order: posts that have never had numbers pulled, then posts under 14 days old, then the
  // older ones starting where the last run stopped. Companions over a week old are left alone.
  const seen = {};
  readTable_(WA2.TAB.METRICS, 2).rows.forEach(function (m) { if (m.updated_at !== '' && m.updated_at !== undefined) seen[m.post_id] = true; });
  const age = function (r) { return started - new Date(r.posted_at).getTime(); };
  const live = posts.filter(function (r) { return !(r.lane === LANE.COMPANION && age(r) > 7 * 86400000 && seen[r.post_id]); });
  const fresh0 = live.filter(function (r) { return !seen[r.post_id]; });
  const recent = live.filter(function (r) { return seen[r.post_id] && age(r) < 14 * 86400000; });
  const older = live.filter(function (r) { return seen[r.post_id] && age(r) >= 14 * 86400000; });
  const rot = older.length ? (Number(props_().getProperty('WA2_ROT')) || 0) % older.length : 0;
  const order = fresh0.concat(recent, older.slice(rot), older.slice(0, rot));
  const head = fresh0.length + recent.length;
  const haveFollows = {};
  readTable_(WA2.TAB.METRICS, 2).rows.forEach(function (m) { if (m.follows !== '' && m.follows !== undefined) haveFollows[m.post_id] = true; });
  const fresh = {};
  let done = 0;
  for (let i = 0; i < order.length; i += 25) {
    if (Date.now() - RUN_STARTED > WA2.BUDGET_MS) break;
    const batch = order.slice(i, i + 25);
    const got = fetchMetricsFor_(batch, haveFollows);
    Object.keys(got).forEach(function (k) { fresh[k] = got[k]; });
    done += batch.length;
  }
  if (done < order.length) props_().setProperty('WA2_ROT', String(rot + Math.max(done - head, 0)));
  writeMetrics_(posts, fresh);
  return { posts: posts.length, refreshed: Math.min(done, order.length), never_pulled_yet: Math.max(fresh0.length - done, 0), older_left_for_next_run: Math.max(order.length - done, 0) };
}

// Hourly: any post inside a 24h, 72h, 10 day or 3 month window gets its numbers pulled
// right now and saved with its exact age. A window missed by more than its grace time is
// never filled in later, so a snapshot's label is always true.
function takeSnapshots_() {
  const now = Date.now();
  const posts = readTable_(WA2.TAB.POSTS, 1).rows;
  const have = {};
  readTable_(WA2.TAB.SNAPS, 1).rows.forEach(function (s) { (have[s.post_id] = have[s.post_id] || {})[s.window] = true; });
  const due = [];
  posts.forEach(function (r) {
    if (r.platform === 'IG' && props_().getProperty('WA2_IG') !== 'on') return;
    const w = dueWindows_((now - new Date(r.posted_at).getTime()) / 3600000, have[r.post_id]);
    if (w.length) due.push({ r: r, windows: w });
  });
  if (!due.length) return { snapshots: 0 };
  const fresh = fetchMetricsFor_(due.map(function (d) { return d.r; }));
  const out = [];
  due.forEach(function (d) {
    const m = fresh[d.r.post_id];
    if (!m || !m.served) return;   // nothing answered; try again next hour while still inside the window
    d.windows.forEach(function (w) {
      out.push([d.r.post_id, labelFor_(d.r), w, new Date(), ageHours_(d.r), v_(m.views), v_(m.views_3s),
        d.r.media_type === 'video' ? hookRate_(m.views_3s, m.views) : '', v_(m.unique_viewers_3s), v_(m.reach),
        v_(m.reactions), v_(m.comments), v_(m.shares), v_(m.follows), v_(m.avg_watch_sec), m.served]);
    });
  });
  if (out.length) {
    const sh = ss_().getSheetByName(WA2.TAB.SNAPS);
    const top = sh.getLastRow() + 1;
    sh.getRange(top, 1, out.length, 1).setNumberFormat('@');
    sh.getRange(top, 1, out.length, SNAP_H.length).setValues(out);
    sh.getRange(top, SNAP_H.indexOf('hook_rate') + 1, out.length, 1).setNumberFormat('0.0%');
    writeMetrics_(posts, fresh);
  }
  return { snapshots: out.length, posts_due: due.length };
}
function v_(x) { return x === undefined || x === null ? '' : x; }
