// ===========================================================================
// Dashboard.gs. One tab to glance at. Rewritten on every run; do not type in it.
// ===========================================================================
function buildDashboard_() {
  const ss = ss_();
  let sh = ss.getSheetByName(WA2.TAB.DASH);
  if (!sh) sh = ss.insertSheet(WA2.TAB.DASH, 0);
  const posts = readTable_(WA2.TAB.POSTS, 1).rows;
  const metrics = {};
  readTable_(WA2.TAB.METRICS, 2).rows.forEach(function (m) { metrics[m.post_id] = m; });
  const snaps = readTable_(WA2.TAB.SNAPS, 1).rows;
  const now = new Date();
  const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const W = 10;
  const out = [], heads = [], titles = [], pct = {};
  const push = function (row) { const r = row.slice(); while (r.length < W) r.push(''); out.push(r); };
  const title = function (t) { push([]); titles.push(out.length); push([t]); };
  const head = function (h) { heads.push(out.length); push(h); };

  titles.push(0);
  push(['WILD ALLEGHENY DASHBOARD', '', '', 'Updated', now, '', isLive_() ? 'LIVE workbook' : 'TEST COPY']);
  push(['Facebook public posts. Subscriber and companion posts are left out of every ranking and shown in their own section. Where each number comes from is on row 2 of the Metrics tab.']);

  const isRanked = function (r) { return r.platform === 'FB' && r.lane !== LANE.COMPANION && r.audience !== AUD.SUB; };
  const ranked = posts.filter(isRanked)
    .map(function (r) { return { r: r, m: metrics[r.post_id] || {} }; });
  const line = function (x, first) {
    pct[out.length + ':5'] = true;
    return [first, labelFor_(x.r), x.r.posted_at, x.r.format, v_(x.m.views), v_(x.m.hook_rate), v_(x.m.reactions), v_(x.m.shares), v_(x.m.score), x.r.link];
  };
  const byScore = function (a, b) { return (num_(b.m.score) || 0) - (num_(a.m.score) || 0) || (num_(b.m.views) || 0) - (num_(a.m.views) || 0); };

  title('LANES AT A GLANCE');
  head(['Lane', 'Posts', 'Median views', 'Median hook rate', 'Median reactions', 'Median shares', 'Median score', 'Posts, last 30 days']);
  LANE_ORDER.forEach(function (lane) {
    const set = ranked.filter(function (x) { return x.r.lane === lane; });
    const col = function (k) { const m = median_(set.map(function (x) { return num_(x.m[k]); }).filter(function (x) { return x !== null; })); return m === null ? '' : m; };
    pct[out.length + ':3'] = true;
    push([lane, set.length, col('views'), col('hook_rate'), col('reactions'), col('shares'), col('score'),
      set.filter(function (x) { return now - new Date(x.r.posted_at) < 30 * 86400000; }).length]);
  });

  title('TOP 5 IN EACH LANE, ALL TIME');
  head(['Lane', 'Post', 'Posted', 'Format', 'Views', 'Hook rate', 'Reactions', 'Shares', 'Score', 'Link']);
  LANE_ORDER.forEach(function (lane) {
    ranked.filter(function (x) { return x.r.lane === lane && num_(x.m.views) !== null; }).sort(byScore).slice(0, 5)
      .forEach(function (x) { push(line(x, lane)); });
  });

  title('BEST OF THE LAST 14 DAYS');
  head(['Lane', 'Post', 'Posted', 'Format', 'Views', 'Hook rate', 'Reactions', 'Shares', 'Score', 'Link']);
  ranked.filter(function (x) { return now - new Date(x.r.posted_at) < 14 * 86400000 && num_(x.m.views) !== null; }).sort(byScore).slice(0, 10)
    .forEach(function (x) { push(line(x, x.r.lane)); });

  title('SUBSCRIBER POSTS, LAST 30 DAYS (not ranked)');
  head(['Lane', 'Post', 'Posted', 'Format', 'Views', 'Hook rate', 'Reactions', 'Shares', 'Score', 'Link']);
  const subs = posts.filter(function (r) { return r.platform === 'FB' && !isRanked(r) && now - new Date(r.posted_at) < 30 * 86400000; })
    .map(function (r) { return { r: r, m: metrics[r.post_id] || {} }; });
  subs.sort(function (a, b) { return (num_(b.m.views) || 0) - (num_(a.m.views) || 0); }).slice(0, 8).forEach(function (x) { push(line(x, x.r.audience === AUD.SUB ? 'Subscriber' : x.r.lane)); });
  const subViews = median_(subs.map(function (x) { return num_(x.m.views); }).filter(function (x) { return x !== null; }));
  push(['Posts: ' + subs.length, 'Median views: ' + (subViews === null ? 'none yet' : subViews)]);

  if (props_().getProperty('WA2_IG') === 'on') {
    title('INSTAGRAM, LAST 30 DAYS (kept apart from the Facebook rankings)');
    head(['Lane', 'Post', 'Posted', 'Format', 'Views', 'Reach', 'Likes', 'Shares', 'Comments', 'Link']);
    posts.filter(function (r) { return r.platform === 'IG' && now - new Date(r.posted_at) < 30 * 86400000; })
      .map(function (r) { return { r: r, m: metrics[r.post_id] || {} }; })
      .sort(function (a, b) { return (num_(b.m.views) || 0) - (num_(a.m.views) || 0); }).slice(0, 10)
      .forEach(function (x) { push([x.r.lane, labelFor_(x.r), x.r.posted_at, x.r.format, v_(x.m.views), v_(x.m.reach), v_(x.m.reactions), v_(x.m.shares), v_(x.m.comments), x.r.link]); });
  }

  // Portraits planning
  const psh = ss.getSheetByName(WA2.TAB.PORTRAITS);
  const plan = (psh && psh.getLastRow() > 1) ? psh.getRange(2, 1, psh.getLastRow() - 1, 12).getValues() : [];
  const figs = plan.filter(function (p) { return p[0]; }).map(function (p) {
    return { figure: p[0], status: p[11] !== '' ? 'Posted' : String(p[2]), pkg: p[3], hard: p[4],
      next: isDate_(p[5]) ? p[5] : null, slot: p[7], tie: p[8], notes: p[10] };
  });
  const days = function (d) { return d ? Math.round((d - t0) / 86400000) : ''; };
  const byNext = function (a, b) { return (a.next ? a.next.getTime() : 9e15) - (b.next ? b.next.getTime() : 9e15); };

  title('PACKAGED AND WAITING');
  head(['Figure', 'Next hard date', 'Days out', 'Package', 'Hard dates', 'Notes']);
  const waiting = figs.filter(function (f) { return f.status === 'Packaged'; }).sort(byNext);
  waiting.forEach(function (f) { push([f.figure, f.next || '', days(f.next), f.pkg, f.hard, f.notes]); });
  if (!waiting.length) push(['Nothing packaged and waiting.']);

  title('NEXT HARD DATES');
  head(['Date', 'Days out', 'Figure', 'Status', 'Planned slot', 'Local tie', 'Hard dates']);
  figs.filter(function (f) { return f.next && f.next >= t0; }).sort(byNext).slice(0, 15)
    .forEach(function (f) { push([f.next, days(f.next), f.figure, f.status, f.slot, f.tie, f.hard]); });

  title('DATA HEALTH');
  const week = snaps.filter(function (s) { return now - new Date(s.captured_at) < 7 * 86400000; }).length;
  const have = {};
  snaps.forEach(function (s) { (have[s.post_id] = have[s.post_id] || {})[s.window] = true; });
  let missed = 0;
  // Only posts made after snapshots began can have a missed one.
  const firstSnap = snaps.reduce(function (m, s) { const t = new Date(s.captured_at).getTime(); return t < m ? t : m; }, now.getTime());
  posts.forEach(function (r) {
    const age = (now - new Date(r.posted_at)) / 3600000;
    if (age < 24 * 8 && new Date(r.posted_at).getTime() > firstSnap - 24 * 3600000) missed += missedWindows_(age, have[r.post_id]).filter(function (w) { return w === '24h' || w === '72h'; }).length;
  });
  push(['Posts in the log', posts.length]);
  push(['Subscriber and companion posts (not ranked)', posts.filter(function (r) { return r.platform === 'FB' && !isRanked(r); }).length]);
  push(['Ranked posts with no Views number', ranked.filter(function (x) { return num_(x.m.views) === null; }).length]);
  push(['Snapshots saved in the last 7 days', week]);
  push(['24h or 72h snapshots missed, posts from the last 8 days', missed]);
  push(['Portraits marked Posted with no post found', figs.filter(function (f) { return f.status === 'Posted' && !plan.filter(function (p) { return p[0] === f.figure; })[0][11]; }).length]);

  sh.clear();
  sh.getRange(1, 1, out.length, W).setValues(out);
  sh.getRange(1, 1, out.length, W).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP).setVerticalAlignment('top');
  titles.forEach(function (i) { sh.getRange(i + 1, 1).setFontWeight('bold').setFontSize(12); });
  heads.forEach(function (i) { sh.getRange(i + 1, 1, 1, W).setFontWeight('bold').setBackground('#e8eaed'); });
  // Formats: dates in A, B, C and E; hook rate in D and F only where the value is a fraction.
  for (let r = 0; r < out.length; r++) {
    for (let c = 0; c < W; c++) {
      const x = out[r][c];
      if (isDate_(x)) sh.getRange(r + 1, c + 1).setNumberFormat(c === 4 && r === 0 ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd');
      else if (typeof x === 'number' && pct[r + ':' + c]) sh.getRange(r + 1, c + 1).setNumberFormat('0.0%');
      else if (typeof x === 'number') sh.getRange(r + 1, c + 1).setNumberFormat('#,##0.#');
    }
  }
  sh.setColumnWidth(1, 190); sh.setColumnWidth(2, 260);
  sh.setFrozenRows(1);
  return { rows: out.length };
}
