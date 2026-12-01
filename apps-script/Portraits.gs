// ===========================================================================
// Portraits.gs. Columns A to K are yours (planning). Column L onward is filled
// from Posts, Metrics and Post Snapshots on every run. Status shows Posted by
// itself once a Portrait post for that figure is in the log.
// ===========================================================================
function migratePortraits_() {
  const sh = ensureTab_(WA2.TAB.PORTRAITS, PORT_H);
  if (sh.getLastRow() > 1) return { migrated: 0, note: 'Portraits already has rows' };
  const old = ss_().getSheetByName(WA2.TAB.OLD_TRACKER);
  if (!old || old.getLastRow() < 3) return { migrated: 0, note: 'no Portrait Tracker to read' };
  const v = old.getRange(3, 1, old.getLastRow() - 2, 12).getValues().filter(function (r) { return r[0]; });
  // old: Figure, Status, Posted, FB reactions, Package, Hard dates, Next hard date, Days out, Planned slot, Local tie, Photo source, Notes
  const out = v.map(function (r) { return [r[0], '', r[1], r[4], r[5], r[6], '', r[8], r[9], r[10], r[11]]; });
  sh.getRange(2, 1, out.length, 11).setValues(out);
  setPortraitFormulas_(sh, out.length);
  return { migrated: out.length };
}
function setPortraitFormulas_(sh, n) {
  if (n < 1) return;
  const f = [];
  for (let i = 0; i < n; i++) { const r = i + 2; f.push(['=IF(L' + r + '<>"","Posted",C' + r + ')']); }
  sh.getRange(2, 2, n, 1).setFormulas(f);
  const g = [];
  for (let i = 0; i < n; i++) { const r = i + 2; g.push(['=IF(F' + r + '="","",F' + r + '-TODAY())']); }
  sh.getRange(2, 7, n, 1).setFormulas(g).setNumberFormat('0');
  sh.getRange(2, 6, n, 1).setNumberFormat('yyyy-mm-dd');
  sh.getRange(2, 8, n, 1).setNumberFormat('yyyy-mm-dd');
}

function updatePortraits_() {
  const sh = ss_().getSheetByName(WA2.TAB.PORTRAITS);
  if (!sh) return { figures: 0 };
  const posts = readTable_(WA2.TAB.POSTS, 1).rows;
  const metrics = {};
  readTable_(WA2.TAB.METRICS, 2).rows.forEach(function (m) { metrics[m.post_id] = m; });
  const snaps = {};
  readTable_(WA2.TAB.SNAPS, 1).rows.forEach(function (s) { (snaps[s.post_id] = snaps[s.post_id] || {})[s.window] = s.views; });

  const byFigure = {};
  posts.forEach(function (r) {
    if (r.platform !== 'FB' || r.lane !== LANE.PORTRAIT || !r.figure || r.figure === '-' || r.audience === AUD.SUB) return;
    (byFigure[norm_(r.figure)] = byFigure[norm_(r.figure)] || []).push(r);
  });

  // Add a planning row for any posted figure that has none yet.
  let n = Math.max(sh.getLastRow() - 1, 0);
  const known = {};
  if (n) sh.getRange(2, 1, n, 1).getValues().forEach(function (r) { known[norm_(r[0])] = true; });
  const extra = [];
  Object.keys(byFigure).forEach(function (k) { if (!known[k]) extra.push([byFigure[k][0].figure, '', 'Posted', '', '', '', '', '', '', '', 'Added automatically from the log.']); });
  if (extra.length) { sh.getRange(n + 2, 1, extra.length, 11).setValues(extra); n += extra.length; setPortraitFormulas_(sh, n); }
  if (!n) return { figures: 0 };

  const plan = sh.getRange(2, 1, n, 11).getValues();
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const auto = [], nextDates = [];
  let unmatched = 0;
  plan.forEach(function (p) {
    const list = byFigure[norm_(p[0])] || [];
    // Next hard date: keep yours while it is still ahead; roll it forward once it has passed or is blank.
    let nd = p[5];
    if (!(isDate_(nd)) || nd < t0) nd = nextHardDate_(p[4], today) || (isDate_(nd) ? '' : nd);
    nextDates.push([nd]);
    if (!list.length) { if (String(p[2]) === 'Posted') unmatched++; auto.push(['', '', '', '', '', '', '', '', '', '', '', '', '']); return; }
    let best = list[0], last = list[0];
    list.forEach(function (r) {
      const a = num_((metrics[r.post_id] || {}).views) || 0, b = num_((metrics[best.post_id] || {}).views) || 0;
      if (a > b) best = r;
      if (new Date(r.posted_at) > new Date(last.posted_at)) last = r;
    });
    const m = metrics[best.post_id] || {}, s = snaps[best.post_id] || {};
    auto.push([last.posted_at, list.length, best.link, v_(m.views), v_(m.hook_rate), v_(m.reactions), v_(m.shares),
      v_(m.avg_watch_sec), v_(m.score), v_(s['24h']), v_(s['72h']), v_(s['10d']), v_(s['3mo'])]);
  });
  sh.getRange(2, PORT_AUTO_FROM, n, 13).setValues(auto);
  sh.getRange(2, 6, n, 1).setValues(nextDates).setNumberFormat('yyyy-mm-dd');
  sh.getRange(2, PORT_AUTO_FROM, n, 1).setNumberFormat('yyyy-mm-dd');
  sh.getRange(2, PORT_AUTO_FROM + 4, n, 1).setNumberFormat('0.0%');
  return { figures: n, added: extra.length, marked_posted_but_no_post_found: unmatched };
}
