// ===========================================================================
// RunMe.gs. START HERE. Pick a function in the Run menu and press Run.
//
//   step1_build          Builds everything on the TEST COPY. Safe to run again.
//   step2_refreshNow     Fresh numbers, portraits and dashboard, right now.
//   step2b_rereadAllPosts Re-reads every post (lanes, figures, audience). Not the numbers.
//   step3_turnOnSchedule Hourly snapshots, a full refresh about 4 AM, the email about 5 AM.
//   step4_sendEmailNow   Sends the daily email right now.
//   checkStatus          Shows which workbook, which jobs, what is switched on.
//   turnOffSchedule      Stops this project's jobs. Touches nothing else.
//
// Nothing here posts, sends, deletes, or changes the old tabs or old scripts.
// ===========================================================================
function ensureTabs_() {
  const fmt = function (sh, headers, cols, f, top) {
    cols.forEach(function (k) { const c = headers.indexOf(k) + 1; if (c > 0) sh.getRange(top, c, sh.getMaxRows() - top + 1, 1).setNumberFormat(f); });
  };
  fmt(ensureTab_(WA2.TAB.POSTS, POSTS_H), POSTS_H, ['posted_at'], 'yyyy-mm-dd hh:mm', 2);
  fmt(ensureTab_(WA2.TAB.METRICS, METRICS_H, METRICS_SRC), METRICS_H, ['posted_at', 'updated_at'], 'yyyy-mm-dd hh:mm', 3);
  fmt(ensureTab_(WA2.TAB.SNAPS, SNAP_H), SNAP_H, ['captured_at'], 'yyyy-mm-dd hh:mm', 2);
  ensureTab_(WA2.TAB.PORTRAITS, PORT_H);
}

function step1_build() {
  return guarded_('step1_build', function () {
    ensureTabs_();
    const res = { workbook: isLive_() ? 'LIVE' : 'TEST COPY' };
    res.portraits_carried_over = migratePortraits_();
    res.posts = syncPosts_(true);
    const newestVideo = readTable_(WA2.TAB.POSTS, 1).rows.filter(function (r) { return r.platform === 'FB' && r.media_type === 'video' && /^FB:\d+_\d+$/.test(r.post_id); })[0];
    if (newestVideo) res.reach_metric = probeReachMetric_(String(newestVideo.post_id).replace('FB:', ''));
    res.metrics = refreshAllMetrics_();
    res.lanes_after_numbers = syncPosts_(false).posts;
    res.portraits = updatePortraits_();
    try { res.plan = updatePlan_().rows.length; } catch (e) { res.plan = 'failed: ' + scrub_(String(e)).slice(0, 120); }
    res.dashboard = buildDashboard_();
    return res;
  });
}

function step2_refreshNow() {
  return guarded_('step2_refreshNow', function () {
    ensureTabs_();
    const res = { posts: syncPosts_(false) };
    res.metrics = refreshAllMetrics_();
    res.portraits = updatePortraits_();
    try { res.plan = updatePlan_().rows.length; } catch (e) { res.plan = 'failed: ' + scrub_(String(e)).slice(0, 120); }
    res.dashboard = buildDashboard_();
    return res;
  });
}

// Re-reads every post on the page (not the numbers). Use after a code change that affects
// lanes, figures or audience. About one minute.
function step2b_rereadAllPosts() {
  return guarded_('step2b_rereadAllPosts', function () {
    ensureTabs_();
    return { posts: syncPosts_(true), metrics_rows: writeMetrics_(readTable_(WA2.TAB.POSTS, 1).rows, {}), portraits: updatePortraits_(), dashboard: buildDashboard_() };
  });
}

function hourlyTick() {
  return guarded_('hourlyTick', function () {
    const res = { posts: syncPosts_(false), snaps: takeSnapshots_() };
    if (res.posts.added || res.snaps.snapshots) { updatePortraits_(); buildDashboard_(); }
    return res;
  });
}

function dailyRefresh() { return step2_refreshNow(); }

function step3_turnOnSchedule() {
  ensureTabs_();
  turnOffSchedule();
  ScriptApp.newTrigger('hourlyTick').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('dailyRefresh').timeBased().atHour(4).nearMinute(0).everyDays(1).inTimezone(WA2.TZ).create();
  ScriptApp.newTrigger('sendDailyEmail').timeBased().atHour(5).nearMinute(0).everyDays(1).inTimezone(WA2.TZ).create();
  log_('step3_turnOnSchedule', 'ok', 'hourlyTick every hour; dailyRefresh about 4 AM Eastern; sendDailyEmail about 5 AM Eastern');
  return checkStatus();
}

function turnOffSchedule() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['hourlyTick', 'dailyRefresh', 'sendDailyEmail'].indexOf(t.getHandlerFunction()) > -1) ScriptApp.deleteTrigger(t);
  });
}

function checkStatus() {
  const out = {
    workbook: isLive_() ? 'LIVE workbook' : 'TEST COPY',
    facebook_token_present: !!props_().getProperty('FB_PAGE_ACCESS_TOKEN'),
    instagram: props_().getProperty('WA2_IG') === 'on' ? 'on' : 'off',
    claude_key_present: !!props_().getProperty('CLAUDE_API_KEY'),
    reach_metric: props_().getProperty('WA2_FB_REACH_METRIC') || 'none found',
    jobs: ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); })
  };
  Logger.log(JSON.stringify(out, null, 2));
  return out;
}

// Instagram uses the same page token. This checks the token can read it before switching it on.
// stepIG1 only tests and reports to the Run Log. stepIG2 switches it on.
function stepIG1_testInstagram() {
  try { const r = testInstagram_(); log_('stepIG1_testInstagram', 'ok', JSON.stringify(r)); Logger.log(JSON.stringify(r, null, 2)); return r; }
  catch (e) { log_('stepIG1_testInstagram', 'FAILED', String(e)); throw e; }
}
function stepIG2_turnOnInstagram() {
  return guarded_('stepIG2_turnOnInstagram', function () {
    if (props_().getProperty('WA2_IG_REEL_METRICS') === null && props_().getProperty('WA2_IG_POST_METRICS') === null) throw new Error('Run stepIG1_testInstagram first, and switch Instagram on only once it shows metrics that answered.');
    props_().setProperty('WA2_IG', 'on');
    ensureTabs_();
    return { posts: syncPosts_(true), metrics: refreshAllMetrics_(), dashboard: buildDashboard_() };
  });
}
function turnOffInstagram() { props_().deleteProperty('WA2_IG'); }

// Only after Hawks says go. Points this project at the real Wild Allegheny Log.
// It adds its own tabs there and still never changes the old ones. Run step1_build after.
function goLive() { props_().setProperty('WA2_SHEET_ID', WA2.LIVE_SHEET_ID); return checkStatus(); }
function backToTestCopy() { props_().deleteProperty('WA2_SHEET_ID'); return checkStatus(); }
