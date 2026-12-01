// ===========================================================================
// WA Log v2. One standard log for every post, with labeled metrics, fixed-age
// snapshots, a Portraits tab that reads from the log, and one Dashboard tab.
//
// SAFETY: this project writes ONLY to its own tabs (Posts, Metrics,
// Post Snapshots, Portraits, Dashboard, Run Log). It reads the old Posted Log
// and Portrait Tracker once, to carry history over, and never changes them.
// It points at the TEST COPY until goLive() is run.
// ===========================================================================
const WA2 = {
  TZ: 'America/New_York',
  GRAPH: 'v21.0',
  PAGE_ID: '696063400256667',
  TEST_SHEET_ID: '1DVBg3kmoQ-rbfFTAd6HJSmirt0wsWqOEgrkKL5HVeGg',
  LIVE_SHEET_ID: '12nbnpzAchKLagsVo9MMFAebBIBlr0cmI7QyqVlnjFGI',
  BUDGET_MS: 230 * 1000,   // measured from the start of the whole run; Google stops a run at 360 s
  TAB: { POSTS: 'Posts', METRICS: 'Metrics', SNAPS: 'Post Snapshots', PORTRAITS: 'Portraits',
         DASH: 'Dashboard', RUNLOG: 'Run Log', PROBE: 'Audience Probe', OLD_LOG: 'Posted Log', OLD_TRACKER: 'Portrait Tracker' }
};

const POSTS_H = ['post_id', 'platform', 'posted_at', 'format', 'lane', 'title', 'subject', 'figure',
  'link', 'caption_start', 'media_type', 'video_id', 'duration_sec', 'companion_of', 'ranked',
  'auto_lane', 'notes', 'audience'];   // new columns are only ever added at the end

// Metrics: row 1 is the column name, row 2 is the exact source of that number.
const METRICS_H = ['post_id', 'posted_at', 'lane', 'format', 'label', 'updated_at', 'age_hours',
  'views', 'views_3s', 'hook_rate', 'unique_viewers_3s', 'reach', 'reactions', 'comments', 'shares',
  'follows', 'avg_watch_sec', 'watch_time_sec', 'duration_sec', 'score', 'served', 'fetch_note', 'views_prev', 'views_prev_at'];
const METRICS_SRC = ['', 'Posts tab', 'Posts tab', 'Posts tab', 'Posts tab', 'time of last pull', 'calculated',
  'FB: insights post_media_view, lifetime (the Business Suite Views number). IG: media insights views',
  'FB: insights post_video_views, lifetime (the narrower count the old log used)',
  'calculated: views_3s / views. Check against Business Suite before trusting',
  'FB: insights post_video_views_unique, lifetime',
  'FB: only if the reach test found a metric the page serves, else blank. IG: media insights reach',
  'FB: post field reactions.summary.total_count. IG: like_count',
  'FB: post field comments.summary.total_count. IG: comments_count',
  'FB: post field shares.count. IG: media insights shares',
  'FB: video_insights post_video_followers (reels only)',
  'FB: insights post_video_avg_time_watched, ms to seconds. IG: ig_reels_avg_watch_time',
  'FB: insights post_video_view_time, ms to seconds',
  'FB: video object field length',
  'calculated: percentile vs other ranked posts. 40% views, 30% reactions, 30% shares',
  'the exact metric that answered for each number on this row', 'problems on the last pull',
  'the views number from an earlier pull, about a day back; used for "still climbing"', 'when that earlier pull was made'];

const SNAP_H = ['post_id', 'label', 'window', 'captured_at', 'age_hours', 'views', 'views_3s', 'hook_rate',
  'unique_viewers_3s', 'reach', 'reactions', 'comments', 'shares', 'follows', 'avg_watch_sec', 'served'];

const PORT_H = ['Figure', 'Status', 'Plan status', 'Package / where it lives', 'Hard dates',
  'Next hard date', 'Days out', 'Planned slot', 'Local tie', 'Photo source', 'Notes',
  'Posted (ET)', 'Times posted', 'Best post', 'Views', 'Hook rate', 'Reactions', 'Shares',
  'Avg watch sec', 'Score', '24h views', '72h views', '10d views', '3mo views'];
const PORT_AUTO_FROM = 12;   // column L onward is written by the script

const RUN_STARTED = Date.now();
function props_() { return PropertiesService.getScriptProperties(); }
function ss_() { return SpreadsheetApp.openById(props_().getProperty('WA2_SHEET_ID') || WA2.TEST_SHEET_ID); }
function isLive_() { return (props_().getProperty('WA2_SHEET_ID') || WA2.TEST_SHEET_ID) === WA2.LIVE_SHEET_ID; }
function token_() {
  const t = props_().getProperty('FB_PAGE_ACCESS_TOKEN');
  if (!t) throw new Error('FB_PAGE_ACCESS_TOKEN is not set. Project Settings > Script Properties.');
  return t;
}
function pageId_() { return props_().getProperty('FB_PAGE_ID') || WA2.PAGE_ID; }
function etHour_(d) { return Number(Utilities.formatDate(d, WA2.TZ, 'H')); }
function scrub_(s) { return String(s || '').replace(/access_token=[^&"\s]+/g, 'access_token=REDACTED'); }

function ensureTab_(name, headers, srcRow) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  if (srcRow) sh.getRange(2, 1, 1, srcRow.length).setValues([srcRow]).setFontStyle('italic').setWrap(true);
  sh.setFrozenRows(srcRow ? 2 : 1);
  return sh;
}

// Read a tab into objects keyed by header. headRows is 1, or 2 when a source row sits under the header.
function readTable_(name, headRows) {
  const sh = ss_().getSheetByName(name);
  if (!sh) return { sheet: null, rows: [] };
  const v = sh.getDataRange().getValues();
  const h = (v[0] || []).map(String);
  const rows = [];
  for (let r = (headRows || 1); r < v.length; r++) {
    if (v[r].every(function (c) { return c === ''; })) continue;
    const o = {};
    h.forEach(function (k, c) { if (k) o[k] = v[r][c]; });
    rows.push(o);
  }
  return { sheet: sh, rows: rows };
}

// Replace everything under the header with rows. textCols are forced to plain text first
// so long ids never turn into scientific notation.
function writeTable_(name, headers, rows, headRows, textCols) {
  const sh = ss_().getSheetByName(name);
  const top = (headRows || 1) + 1;
  const last = sh.getLastRow();
  if (last >= top) sh.getRange(top, 1, last - top + 1, headers.length).clearContent();
  (textCols || []).forEach(function (k) {
    const c = headers.indexOf(k) + 1;
    if (c > 0) sh.getRange(top, c, Math.max(rows.length, 1), 1).setNumberFormat('@');
  });
  if (!rows.length) return;
  const out = rows.map(function (o) {
    return headers.map(function (k) { const x = o[k]; return (x === undefined || x === null) ? '' : x; });
  });
  sh.getRange(top, 1, out.length, headers.length).setValues(out);
}

function log_(fn, result, detail) {
  try {
    const ss = ss_();
    let sh = ss.getSheetByName(WA2.TAB.RUNLOG);
    if (!sh) { sh = ss.insertSheet(WA2.TAB.RUNLOG); sh.appendRow(['when', 'job', 'result', 'detail']); sh.setFrozenRows(1); }
    sh.appendRow([new Date(), fn, String(result || ''), scrub_(detail).slice(0, 900)]);
  } catch (e) { Logger.log(fn + ' ' + result + ' ' + scrub_(detail)); }
}

// Run a job under a lock so the hourly and daily jobs never overlap, and log any failure.
function guarded_(name, fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) { log_(name, 'skipped', 'another job is running'); return null; }
  try { const r = fn(); log_(name, 'ok', JSON.stringify(r || {})); return r; }
  catch (e) { log_(name, 'ERROR', String(e && e.stack || e)); throw e; }
  finally { lock.releaseLock(); }
}
