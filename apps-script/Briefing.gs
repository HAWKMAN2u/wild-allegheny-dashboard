// ===========================================================================
// Briefing.gs. The extra parts of the morning email: weather, sun and moon,
// page followers, the inbox, and the Plan tab (the posting schedule).
// Every part is optional. If one fails, the email still sends without it.
// ===========================================================================
const HOME = { name: 'Franklin, PA', lat: 41.3978, lon: -79.8314 };
const PLAN_TAB = 'Plan', DAILY_TAB = 'Daily Totals';
const PLAN_H = ['Date', 'Slot', 'What', 'Lane', 'Status', 'Notes', 'Queued on Facebook', 'Posted', 'Post'];
const PLAN_SLOTS = ['Morning photo', 'Evening reel'];
function ymd_(d) { return Utilities.formatDate(new Date(d), WA2.TZ, 'yyyy-MM-dd'); }

// ---- Weather: National Weather Service, free, no key. ----
function fetchWeather_() {
  const opt = { muteHttpExceptions: true, headers: { 'User-Agent': 'wa-log-v2 (apps-script)', 'Accept': 'application/geo+json' } };
  let url = props_().getProperty('WA2_NWS_FORECAST_URL');
  if (!url) {
    const p = UrlFetchApp.fetch('https://api.weather.gov/points/' + HOME.lat + ',' + HOME.lon, opt);
    if (p.getResponseCode() !== 200) throw new Error('weather lookup ' + p.getResponseCode());
    url = JSON.parse(p.getContentText()).properties.forecast;
    props_().setProperty('WA2_NWS_FORECAST_URL', url);
  }
  const r = UrlFetchApp.fetch(url, opt);
  if (r.getResponseCode() !== 200) { props_().deleteProperty('WA2_NWS_FORECAST_URL'); throw new Error('forecast ' + r.getResponseCode()); }
  return (JSON.parse(r.getContentText()).properties.periods || []).slice(0, 4).map(function (p) {
    const rain = p.probabilityOfPrecipitation && typeof p.probabilityOfPrecipitation.value === 'number' ? p.probabilityOfPrecipitation.value : null;
    return { when: p.name, temp: p.temperature, unit: p.temperatureUnit, wind: (p.windDirection || '') + ' ' + (p.windSpeed || ''), sky: p.shortForecast, chance_of_precip: rain };
  });
}

// ---- Followers: one row a day in the Daily Totals tab, so the change can be shown. ----
function recordFollowers_() {
  const r = gGet_(G_BASE + pageId_() + '?fields=followers_count,fan_count&access_token=' + encodeURIComponent(token_()));
  if (r.code !== 200) throw new Error('followers ' + r.code);
  const b = JSON.parse(r.text);
  const now = typeof b.followers_count === 'number' ? b.followers_count : null;
  const ss = ss_();
  let sh = ss.getSheetByName(DAILY_TAB);
  if (!sh) { sh = ss.insertSheet(DAILY_TAB); sh.appendRow(['date', 'followers', 'page likes', 'source']); sh.setFrozenRows(1); }
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues() : [];
  const today = ymd_(new Date());
  const seen = rows.filter(function (x) { return x[0] && ymd_(x[0]) === today; }).length;
  if (!seen && now !== null) sh.appendRow([new Date(), now, typeof b.fan_count === 'number' ? b.fan_count : '', 'FB page fields followers_count, fan_count']);
  const earlier = rows.filter(function (x) { return x[0] && ymd_(x[0]) < today && typeof x[1] === 'number'; });
  const prev = earlier.length ? earlier[earlier.length - 1] : null;
  const weekAgo = earlier.filter(function (x) { return (new Date() - new Date(x[0])) >= 6.5 * 86400000; }).pop();
  return { followers: now, change_since_last_day: prev && now !== null ? now - prev[1] : null, change_7_days: weekAgo && now !== null ? now - weekAgo[1] : null };
}

// ---- Inbox: threads in the last 4 days where someone else spoke last. Read-only. ----
// Uses the Gmail service with the read-only permission. Only sender, subject, date and
// Gmail's own short preview are read. Message bodies are never fetched.
function fetchInbox_() {
  if (typeof Gmail === 'undefined') return { skipped: 'the Gmail service is not switched on for this script' };
  const q = 'in:inbox newer_than:4d -category:promotions -category:social -category:updates -category:forums';
  const list = Gmail.Users.Threads.list('me', { q: q, maxResults: 30 });
  const out = [];
  (list.threads || []).forEach(function (t) {
    const th = Gmail.Users.Threads.get('me', t.id, { format: 'metadata', metadataHeaders: ['From', 'Subject', 'Date'] });
    const msgs = th.messages || [];
    if (!msgs.length) return;
    const last = msgs[msgs.length - 1], labels = last.labelIds || [];
    if (labels.indexOf('SENT') > -1 || labels.indexOf('DRAFT') > -1) return;      // you spoke last
    const head = function (n) { const h = ((last.payload && last.payload.headers) || []).filter(function (x) { return x.name.toLowerCase() === n; })[0]; return h ? h.value : ''; };
    const from = head('from');
    out.push({ id: t.id, from: from.replace(/<[^>]*>/g, '').replace(/"/g, '').trim() || from, subject: head('subject'),
      preview: String(last.snippet || '').slice(0, 220), received: new Date(Number(last.internalDate)), unread: labels.indexOf('UNREAD') > -1,
      messages_in_thread: msgs.length, you_replied_earlier: msgs.some(function (m) { return (m.labelIds || []).indexOf('SENT') > -1; }),
      automated: /no-?reply|do-?not-?reply|notification|mailer-daemon|noreply|newsletter|receipt|billing@|support@/i.test(from) });
  });
  return { threads: out };
}

// ---- The Plan tab: two slots a day. You fill What, Lane, Status and Notes. ----
// The script adds the coming days, suggests from the Portraits tab, and fills Queued and Posted.
function fetchScheduledFb_() {
  const r = gGet_(G_BASE + pageId_() + '/scheduled_posts?fields=id,message,scheduled_publish_time&limit=50&access_token=' + encodeURIComponent(token_()));
  if (r.code !== 200) return null;      // not served for this page or token: the column stays blank
  return (JSON.parse(r.text).data || []).filter(function (p) { return p.scheduled_publish_time; }).map(function (p) {
    return { time: new Date(Number(p.scheduled_publish_time) * 1000), text: String(p.message || '').replace(/\s+/g, ' ').slice(0, 50) };
  });
}

function updatePlan_() {
  const ss = ss_();
  let sh = ss.getSheetByName(PLAN_TAB);
  if (!sh) { sh = ss.insertSheet(PLAN_TAB, 2); }
  sh.getRange(1, 1, 1, PLAN_H.length).setValues([PLAN_H]).setFontWeight('bold');
  sh.setFrozenRows(1);
  const now = new Date(), DAY = 86400000;
  const existing = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, PLAN_H.length).getValues().filter(function (r) { return r[0]; }) : [];
  const key = function (d, slot) { return ymd_(d) + '|' + slot; };
  const have = {};
  existing.forEach(function (r) { have[key(r[0], r[1])] = r; });
  const rows = existing.slice();
  for (let i = -2; i <= 14; i++) {
    // Noon keeps the date steady across daylight saving changes.
    const d = new Date(Utilities.formatDate(new Date(now.getTime() + i * DAY), WA2.TZ, "yyyy-MM-dd'T'12:00:00"));
    PLAN_SLOTS.forEach(function (slot) { if (!have[key(d, slot)]) { const r = [d, slot, '', '', '', '', '', '', '']; rows.push(r); have[key(d, slot)] = r; } });
  }

  // Suggestions from the Portraits tab, written only into blank cells.
  const figs = readFigsForEmail_();
  const hardByDay = {};
  figs.forEach(function (f) {
    if (f.next) (hardByDay[ymd_(f.next)] = hardByDay[ymd_(f.next)] || []).push(f.figure + ' (' + f.status + ')');
    if (f.slot && f.status !== 'Posted') { const r = have[key(f.slot, 'Evening reel')]; if (r && !r[2]) { r[2] = f.figure; if (!r[3]) r[3] = LANE.PORTRAIT; if (!r[4]) r[4] = f.status; } }
  });
  rows.forEach(function (r) { const h = hardByDay[ymd_(r[0])]; if (h && !r[5] && r[1] === 'Evening reel') r[5] = 'Hard date: ' + h.join('; '); });

  // Posted and queued, filled from the log and from Facebook.
  const posts = readTable_(WA2.TAB.POSTS, 1).rows.filter(function (p) { return p.platform === 'FB' && p.lane !== LANE.COMPANION && p.audience !== AUD.SUB; });
  const slotOf = function (isVideo, hour) { return (!isVideo && hour < 12) ? 'Morning photo' : (isVideo && hour >= 15 ? 'Evening reel' : ''); };
  const postedBy = {};
  posts.forEach(function (p) {
    const s = p.lane === LANE.MORNING ? 'Morning photo' : slotOf(p.media_type === 'video', etHour_(new Date(p.posted_at)));
    if (s && !postedBy[key(p.posted_at, s)]) postedBy[key(p.posted_at, s)] = p;
  });
  let queued = null;
  try { queued = fetchScheduledFb_(); } catch (e) { queued = null; }
  const queuedBy = {};
  (queued || []).forEach(function (q) { const s = etHour_(q.time) < 12 ? 'Morning photo' : 'Evening reel'; queuedBy[key(q.time, s)] = Utilities.formatDate(q.time, WA2.TZ, 'h:mm a') + ' ' + q.text; });
  rows.forEach(function (r) {
    const k = key(r[0], r[1]), p = postedBy[k];
    r[6] = queued === null ? r[6] : (queuedBy[k] || '');
    r[7] = p ? labelFor_(p) : ''; r[8] = p ? p.link : '';
  });

  rows.sort(function (a, b) { return new Date(a[0]) - new Date(b[0]) || PLAN_SLOTS.indexOf(a[1]) - PLAN_SLOTS.indexOf(b[1]); });
  sh.getRange(2, 1, rows.length, PLAN_H.length).setValues(rows);
  sh.getRange(2, 1, rows.length, 1).setNumberFormat('ddd mmm d');
  return { rows: rows, facebook_queue_readable: queued !== null };
}

// Today's and tomorrow's slots in plain terms, plus how many of the next 7 days' slots are empty.
function planSummary_(planRows, now) {
  const today = ymd_(now), tomorrow = ymd_(new Date(now.getTime() + 86400000)), weekEnd = ymd_(new Date(now.getTime() + 7 * 86400000));
  const state = function (r) {
    if (r[7]) return { state: 'posted', detail: r[7] };
    if (r[6]) return { state: 'queued on Facebook', detail: r[6] };
    if (r[2]) return { state: 'planned', detail: r[2] + (r[4] ? ' (' + r[4] + ')' : '') };
    return { state: 'EMPTY', detail: r[5] || '' };
  };
  const pick = function (day) { return planRows.filter(function (r) { return ymd_(r[0]) === day; }).map(function (r) { const s = state(r); return { slot: r[1], state: s.state, detail: s.detail, note: r[5] }; }); };
  const ahead = planRows.filter(function (r) { const d = ymd_(r[0]); return d >= today && d < weekEnd; });
  return { today: pick(today), tomorrow: pick(tomorrow), empty_slots_next_7_days: ahead.filter(function (r) { return state(r).state === 'EMPTY'; }).length, slots_next_7_days: ahead.length };
}

// The short list at the top of the email. Plain rules, so it is the same kind of list every day.
function doToday_(d) {
  const out = [];
  const canSeeQueue = !!(d.schedule && d.schedule.facebook_queue_readable);
  const empty = canSeeQueue ? 'nothing planned or queued.' : 'nothing written on the Plan tab.';
  (d.schedule ? d.schedule.today : []).forEach(function (s) {
    if (s.state === 'EMPTY') out.push('Today, ' + s.slot.toLowerCase() + ': ' + empty + (s.detail ? ' ' + s.detail + '.' : ''));
    else if (s.state === 'planned' && canSeeQueue) out.push('Today, ' + s.slot.toLowerCase() + ': ' + s.detail + ' is planned but not queued on Facebook.');
  });
  (d.schedule ? d.schedule.tomorrow : []).forEach(function (s) {
    if (s.slot !== 'Morning photo') return;
    if (s.state === 'EMPTY') out.push('Tomorrow morning photo: ' + empty);
    else if (s.state === 'planned' && canSeeQueue) out.push('Tomorrow morning photo: ' + s.detail + ' is planned but not queued.');
  });
  d.upcoming_hard_dates.forEach(function (u) {
    if (u.status === 'Packaged' && u.days_out <= 3) out.push(u.figure + ': hard date ' + (u.days_out === 0 ? 'is today' : 'in ' + u.days_out + (u.days_out === 1 ? ' day' : ' days')) + '. Packaged, not posted.');
    else if ((u.status === 'Idea' || u.status === 'Banked' || u.status === 'Unsure') && u.days_out <= 7) out.push(u.figure + ': hard date in ' + u.days_out + ' days and no package yet.');
  });
  if (d.inbox && d.inbox.waiting && d.inbox.waiting.length) out.push(d.inbox.waiting.length + (d.inbox.waiting.length === 1 ? ' email looks' : ' emails look') + ' like someone is waiting on you.');
  if (d.script_errors_last_24h) out.push('The log script reported ' + d.script_errors_last_24h + ' error(s) in the last day. See the Run Log tab.');
  return out.slice(0, 7);
}
