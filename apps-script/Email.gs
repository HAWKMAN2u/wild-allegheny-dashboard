// ===========================================================================
// Email.gs. The 5 AM email: the numbers, plus a short written read on the most
// recent posts. The numbers part is plain code and always sends. The written
// read comes from Claude when CLAUDE_API_KEY is set in Script Properties; with
// no key, or if that call fails, a simpler rule-based read is used instead and
// the email says so.
// ===========================================================================
const CLAUDE_MODEL = 'claude-opus-5-5';

// Everything the email says, as plain data. No Google services in here.
function buildDigest_(posts, metricsRows, snaps, figs, now) {
  const H = 3600000, D = 24 * H;
  const m = {};
  metricsRows.forEach(function (x) { m[x.post_id] = x; });
  const snap24 = {};
  snaps.forEach(function (s) { if (s.window === '24h') snap24[s.post_id] = num_(s.views); });
  const pub = posts.filter(function (r) { return r.platform === 'FB' && r.lane !== LANE.COMPANION && r.audience !== AUD.SUB; });
  const age = function (r) { return (now.getTime() - new Date(r.posted_at).getTime()) / H; };
  const per1k = function (x) { const v = num_(x.views), s = num_(x.shares); return (v && s !== null) ? Math.round(s / v * 10000) / 10 : null; };

  // What is normal for each lane: lifetime numbers from posts over 10 days old, and 24h numbers once 5 exist.
  const lanes = {};
  LANE_ORDER.forEach(function (lane) {
    const mature = pub.filter(function (r) { return r.lane === lane && age(r) > 240 && age(r) < 120 * 24; });
    const col = function (k) { return median_(mature.map(function (r) { return num_((m[r.post_id] || {})[k]); }).filter(function (v) { return v !== null; })); };
    const d1 = pub.filter(function (r) { return r.lane === lane && snap24[r.post_id] !== undefined && snap24[r.post_id] !== null; }).map(function (r) { return snap24[r.post_id]; });
    lanes[lane] = { typical_views_lifetime: col('views'), typical_hook_rate: col('hook_rate'), typical_shares: col('shares'),
      typical_views_at_24h: d1.length >= 5 ? median_(d1) : null, posts_measured: mature.length };
  });

  const card = function (r) {
    const x = m[r.post_id] || {};
    const a = age(r), lane = lanes[r.lane] || {};
    const o = { post: labelFor_(r), lane: r.lane, format: r.format, posted_at: r.posted_at, age_hours: Math.round(a),
      views: num_(x.views), hook_rate: num_(x.hook_rate), reactions: num_(x.reactions), comments: num_(x.comments),
      shares: num_(x.shares), shares_per_1000_views: per1k(x), follows: num_(x.follows), avg_watch_sec: num_(x.avg_watch_sec),
      views_at_24h: snap24[r.post_id] === undefined ? null : snap24[r.post_id], link: r.link, caption_start: r.caption_start };
    // A plain verdict from the numbers alone.
    if (o.views === null) o.verdict = 'no numbers yet';
    else if (o.views_at_24h !== null && lane.typical_views_at_24h) o.verdict = paceWord_(o.views_at_24h / lane.typical_views_at_24h) + ' at 24 hours for ' + r.lane;
    else if (a < 24) o.verdict = 'too early to judge';
    else if (lane.typical_views_lifetime) {
      const ratio = o.views / lane.typical_views_lifetime;
      // A young post is still collecting views, so being under the lifetime figure is not a verdict yet.
      if (a < 168 && ratio < 1) o.verdict = 'at ' + Math.round(ratio * 100) + '% of a typical ' + r.lane + ' post so far, with time still to run';
      else o.verdict = (a < 168 ? 'already ' : '') + paceWord_(ratio) + ' against a typical ' + r.lane + ' post';
    }
    else o.verdict = 'no baseline yet';
    return o;
  };

  const recent = pub.filter(function (r) { return age(r) < 72; }).sort(function (a, b) { return new Date(b.posted_at) - new Date(a.posted_at); }).map(card);
  const week = pub.filter(function (r) { return age(r) < 7 * 24; }).map(card);
  const sum = function (list, k) { return list.reduce(function (t, x) { return t + (x[k] || 0); }, 0); };
  const top = function (list, k, n) { return list.filter(function (x) { return x[k] !== null; }).sort(function (a, b) { return b[k] - a[k]; }).slice(0, n); };

  // Older posts still gaining views since the previous pull.
  const movers = pub.filter(function (r) { return age(r) >= 72; }).map(function (r) {
    const x = m[r.post_id] || {};
    const v = num_(x.views), p = num_(x.views_prev);
    if (v === null || p === null || !x.views_prev_at || !x.updated_at) return null;
    const span = (new Date(x.updated_at).getTime() - new Date(x.views_prev_at).getTime()) / H;
    if (span < 6 || v - p <= 0) return null;
    return { post: labelFor_(r), lane: r.lane, age_days: Math.round(age(r) / 24), views: v, gained: v - p, over_hours: Math.round(span),
      gained_per_day: Math.round((v - p) / span * 24), link: r.link };
  }).filter(Boolean).sort(function (a, b) { return b.gained_per_day - a.gained_per_day; }).slice(0, 5);

  const subs = posts.filter(function (r) { return r.platform === 'FB' && r.audience === AUD.SUB && age(r) < 7 * 24; });
  const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const upcoming = figs.filter(function (f) { return f.next && f.next >= t0; }).sort(function (a, b) { return a.next - b.next; }).slice(0, 6)
    .map(function (f) { return { figure: f.figure, date: f.next, days_out: Math.round((f.next - t0) / D), status: f.status, hard_dates: f.hard }; });

  return {
    date: now, recent_posts: recent, lane_baselines: lanes,
    last_7_days: { posts: week.length, total_views: sum(week, 'views'), total_reactions: sum(week, 'reactions'), total_shares: sum(week, 'shares'),
      total_follows: sum(week, 'follows'), top_by_views: top(week, 'views', 3), best_hook_rate: top(week, 'hook_rate', 1)[0] || null,
      most_shared_per_1000_views: top(week.filter(function (x) { return (x.views || 0) >= 1000; }), 'shares_per_1000_views', 1)[0] || null },
    older_posts_still_climbing: movers,
    subscriber_posts_last_7_days: { posts: subs.length, total_views: subs.reduce(function (t, r) { return t + (num_((m[r.post_id] || {}).views) || 0); }, 0) },
    upcoming_hard_dates: upcoming,
    packaged_and_waiting: figs.filter(function (f) { return f.status === 'Packaged'; }).length
  };
}
function paceWord_(ratio) {
  if (ratio >= 2) return 'well ahead (' + (Math.round(ratio * 10) / 10) + 'x)';
  if (ratio >= 1.2) return 'ahead (' + (Math.round(ratio * 10) / 10) + 'x)';
  if (ratio >= 0.8) return 'about normal';
  if (ratio >= 0.5) return 'behind (' + (Math.round(ratio * 10) / 10) + 'x)';
  return 'well behind (' + (Math.round(ratio * 10) / 10) + 'x)';
}

// The fallback read, when Claude is not available.
function ruleComment_(d) {
  const out = [];
  const judged = d.recent_posts.filter(function (p) { return p.views !== null; });
  if (!judged.length) return 'No recent public posts have numbers yet.';
  const best = judged.slice().sort(function (a, b) { return b.views - a.views; })[0];
  out.push('Strongest recent post: ' + best.post + ' (' + best.lane + ') with ' + fmtN_(best.views) + ' views in ' + best.age_hours + ' hours' +
    (best.hook_rate ? ' and a ' + fmtP_(best.hook_rate) + ' hook rate' : '') + '. It is ' + best.verdict + '.');
  const weak = judged.filter(function (p) { return /behind/.test(p.verdict) || (p.age_hours >= 48 && /^at (\d|[1-3]\d)% /.test(p.verdict)); })[0];
  if (weak && weak !== best) out.push(weak.post + ' is ' + weak.verdict + ' with ' + fmtN_(weak.views) + ' views.');
  const w = d.last_7_days;
  if (w.most_shared_per_1000_views) out.push('Most shared this week: ' + w.most_shared_per_1000_views.post + ' at ' + w.most_shared_per_1000_views.shares_per_1000_views + ' shares per 1,000 views.');
  if (d.older_posts_still_climbing.length) { const c = d.older_posts_still_climbing[0]; out.push('Still climbing: ' + c.post + ', about ' + fmtN_(c.gained_per_day) + ' more views a day at ' + c.age_days + ' days old.'); }
  if (d.upcoming_hard_dates.length) { const u = d.upcoming_hard_dates[0]; out.push('Next hard date: ' + u.figure + ' in ' + u.days_out + ' days (' + u.status + ').'); }
  return out.join(' ');
}

const CLAUDE_SYSTEM = [
  'You write the short morning note at the top of a daily numbers email for the owner of Wild Allegheny, a Facebook page about the history, lore, and wildlife of northwest Pennsylvania. He reads it on his phone at 5 AM and uses it to decide what to make next.',
  'You are given one JSON object with his real numbers. Definitions: views is the Business Suite Views number. hook_rate is 3 second views divided by views, as a fraction. shares_per_1000_views is how often people pass a post along, the best sign of reach to come. views_at_24h is a snapshot taken 24 hours after posting, and is null when none exists. lane_baselines says what is typical for each lane; typical_views_lifetime comes from posts that have had weeks to run, so a post under a few days old will usually sit below it. verdict is a plain reading already worked out from those baselines. Lanes: Portrait is a reel about a named historical figure. Place and lore is a history or legend story about a place. Morning photo is the early archival photo post. Trail cam and wildlife is his own camera footage. Personal and page is personal or page news.',
  'Write the note as 4 to 7 short plain sentences in one or two paragraphs. Cover: which recent post is doing best and what in the numbers explains it (hook rate, shares, lane, subject, the opening line of the caption); anything recent that is weak and the most likely reason; any older post still climbing; and one concrete suggestion for what to make or post next, tied to an upcoming hard date when one is close.',
  'Rules: use only numbers that appear in the data, and round them the way a person would say them. If a post is under 24 hours old, say it is early instead of judging it. If the data is thin, say so in one sentence instead of stretching. Do not restate every number; the table below your note has them. Plain words, no headings, no bullet points, no markdown, no em-dashes, no hype, and do not address him by name.'
].join('\n\n');

function claudeComment_(digest) {
  const key = props_().getProperty('CLAUDE_API_KEY');
  if (!key) return { text: '', why: 'no CLAUDE_API_KEY in Script Properties' };
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', muteHttpExceptions: true, contentType: 'application/json',
    headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' },
    payload: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 16000, fallbacks: 'default',
      system: CLAUDE_SYSTEM, messages: [{ role: 'user', content: JSON.stringify(digest) }] })
  });
  if (res.getResponseCode() !== 200) return { text: '', why: 'Claude API answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200) };
  const body = JSON.parse(res.getContentText());
  if (body.stop_reason === 'refusal') return { text: '', why: 'Claude declined the request' };
  const text = (body.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('\n').trim();
  return text ? { text: text, why: '' } : { text: '', why: 'Claude returned no text (' + body.stop_reason + ')' };
}

function fmtN_(n) { return n === null || n === undefined || n === '' ? '' : String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function fmtP_(f) { return f === null || f === undefined || f === '' ? '' : (Math.round(f * 1000) / 10) + '%'; }
function escH_(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

function emailHtml_(d, comment, commentSource, fmtDate) {
  const h = [];
  const sec = function (t) { h.push('<h3 style="margin:22px 0 6px;font:bold 15px Arial,sans-serif;color:#1a3c34;border-bottom:1px solid #d0d7d4;padding-bottom:4px">' + escH_(t) + '</h3>'); };
  const stat = function (label, val) { return val === '' ? '' : '<span style="display:inline-block;margin:0 14px 2px 0;white-space:nowrap"><b>' + escH_(val) + '</b> <span style="color:#666">' + label + '</span></span>'; };
  const postCard = function (p, showVerdict) {
    h.push('<div style="margin:0 0 12px;padding:0 0 10px;border-bottom:1px solid #eee">' +
      '<div style="font:bold 14px Arial,sans-serif"><a href="' + escH_(p.link) + '" style="color:#1a3c34;text-decoration:none">' + escH_(p.post) + '</a></div>' +
      '<div style="font:12px Arial,sans-serif;color:#666;margin:2px 0 4px">' + escH_(p.lane) + ' · ' + escH_(p.format) + ' · ' + escH_(fmtDate(p.posted_at)) + ' · ' + (p.age_hours < 48 ? p.age_hours + ' hours old' : Math.round(p.age_hours / 24) + ' days old') + '</div>' +
      '<div style="font:14px Arial,sans-serif">' + stat('views', fmtN_(p.views)) + stat('hook', fmtP_(p.hook_rate)) + stat('reactions', fmtN_(p.reactions)) +
      stat('shares', fmtN_(p.shares)) + stat('comments', fmtN_(p.comments)) + stat('follows', fmtN_(p.follows)) + '</div>' +
      (showVerdict ? '<div style="font:13px Arial,sans-serif;color:#444;margin-top:3px">' + escH_(p.verdict.charAt(0).toUpperCase() + p.verdict.slice(1)) + '.</div>' : '') + '</div>');
  };
  h.push('<div style="max-width:620px;font:15px/1.5 Arial,sans-serif;color:#222">');
  h.push('<div style="background:#f3f6f4;border-left:4px solid #1a3c34;padding:12px 14px;margin:0 0 6px">' +
    comment.split(/\n+/).map(function (p) { return '<p style="margin:0 0 8px">' + escH_(p) + '</p>'; }).join('') +
    '<div style="font:11px Arial,sans-serif;color:#888">' + escH_(commentSource) + '</div></div>');

  sec('Posts from the last 3 days');
  if (d.recent_posts.length) d.recent_posts.forEach(function (p) { postCard(p, true); }); else h.push('<p>No public posts in the last 3 days.</p>');

  const w = d.last_7_days;
  sec('Last 7 days');
  h.push('<div style="font:14px Arial,sans-serif;margin-bottom:8px">' + stat('public posts', String(w.posts)) + stat('views', fmtN_(w.total_views)) +
    stat('reactions', fmtN_(w.total_reactions)) + stat('shares', fmtN_(w.total_shares)) + stat('follows', fmtN_(w.total_follows)) + '</div>');
  w.top_by_views.forEach(function (p, i) { h.push('<div style="font:14px Arial,sans-serif;margin:2px 0">' + (i + 1) + '. <a href="' + escH_(p.link) + '" style="color:#1a3c34">' + escH_(p.post) + '</a> · ' + fmtN_(p.views) + ' views' + (p.hook_rate ? ' · ' + fmtP_(p.hook_rate) + ' hook' : '') + '</div>'); });
  if (w.most_shared_per_1000_views) h.push('<div style="font:13px Arial,sans-serif;color:#444;margin-top:6px">Most passed along: ' + escH_(w.most_shared_per_1000_views.post) + ', ' + w.most_shared_per_1000_views.shares_per_1000_views + ' shares per 1,000 views.</div>');
  if (d.subscriber_posts_last_7_days.posts) h.push('<div style="font:13px Arial,sans-serif;color:#444;margin-top:4px">Subscriber posts: ' + d.subscriber_posts_last_7_days.posts + ', ' + fmtN_(d.subscriber_posts_last_7_days.total_views) + ' views. Not counted above.</div>');

  if (d.older_posts_still_climbing.length) {
    sec('Older posts still climbing');
    d.older_posts_still_climbing.forEach(function (c) { h.push('<div style="font:14px Arial,sans-serif;margin:2px 0"><a href="' + escH_(c.link) + '" style="color:#1a3c34">' + escH_(c.post) + '</a> · about ' + fmtN_(c.gained_per_day) + ' more views a day · ' + fmtN_(c.views) + ' total · ' + c.age_days + ' days old</div>'); });
  }

  sec('Coming up');
  d.upcoming_hard_dates.forEach(function (u) { h.push('<div style="font:14px Arial,sans-serif;margin:2px 0"><b>' + escH_(fmtDate(u.date).slice(0, 6)) + '</b> (' + u.days_out + ' days) · ' + escH_(u.figure) + ' · ' + escH_(u.status) + '</div>'); });
  h.push('<div style="font:13px Arial,sans-serif;color:#444;margin-top:6px">' + d.packaged_and_waiting + ' portraits packaged and waiting.</div>');

  h.push('<p style="font:11px Arial,sans-serif;color:#888;margin-top:22px">Views are the Business Suite Views number. Hook rate is 3 second views divided by views. Subscriber posts are left out of the comparisons. Full detail is on the Dashboard and Metrics tabs of the Wild Allegheny Log.</p></div>');
  return h.join('');
}

function readFigsForEmail_() {
  const sh = ss_().getSheetByName(WA2.TAB.PORTRAITS);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 12).getValues().filter(function (p) { return p[0]; }).map(function (p) {
    return { figure: p[0], status: p[11] !== '' ? 'Posted' : String(p[2]), hard: p[4], next: isDate_(p[5]) ? p[5] : null };
  });
}

function sendDailyEmail() {
  return guarded_('sendDailyEmail', function () {
    const now = new Date();
    const d = buildDigest_(readTable_(WA2.TAB.POSTS, 1).rows, readTable_(WA2.TAB.METRICS, 2).rows, readTable_(WA2.TAB.SNAPS, 1).rows, readFigsForEmail_(), now);
    let c = { text: '', why: '' };
    try { c = claudeComment_(d); } catch (e) { c = { text: '', why: String(e).slice(0, 200) }; }
    const comment = c.text || ruleComment_(d);
    const source = c.text ? 'Written by Claude from the numbers below.' : 'Automatic summary (' + c.why + ').';
    const fmtDate = function (x) { return Utilities.formatDate(new Date(x), WA2.TZ, 'MMM d, h:mm a'); };
    const best = d.recent_posts.filter(function (p) { return p.views !== null; }).sort(function (a, b) { return b.views - a.views; })[0];
    const subject = 'Wild Allegheny, ' + Utilities.formatDate(now, WA2.TZ, 'EEE MMM d') + (best ? ': ' + best.post.slice(0, 40) + ' at ' + fmtN_(best.views) + ' views' : '');
    const to = props_().getProperty('WA2_EMAIL_TO') || Session.getEffectiveUser().getEmail();
    MailApp.sendEmail({ to: to, subject: subject, htmlBody: emailHtml_(d, comment, source, fmtDate), body: comment });
    return { sent: true, written_by: c.text ? 'Claude' : 'rules', note: c.why, recent_posts: d.recent_posts.length };
  });
}
// Sends the email right now, so you can see it without waiting for 5 AM.
function step4_sendEmailNow() { return sendDailyEmail(); }
