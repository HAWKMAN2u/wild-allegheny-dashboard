const assert = require('assert');
const L = require('./load.js')();
const H = 3600000;

// lanes
assert.strictEqual(L.laneFor_({ media_type: 'photo', hour: 6, text: 'Hotel Rider, Cambridge Springs, 1908.' }), 'Morning photo');
assert.strictEqual(L.laneFor_({ media_type: 'video', hour: 20, text: 'A red fox walked into one of my mock scrapes' }), 'Trail cam and wildlife');
assert.strictEqual(L.laneFor_({ media_type: 'video', hour: 20, text: 'x', figure: 'John Heisman' }), 'Portrait');
assert.strictEqual(L.laneFor_({ media_type: 'photo', hour: 6, text: 'x', figure: 'Anthony Wayne' }), 'Morning photo');
assert.strictEqual(L.laneFor_({ media_type: 'video', hour: 20, text: 'The Austin Dam was finished in December 1909.' }), 'Place and lore');
assert.strictEqual(L.laneFor_({ media_type: 'video', hour: 7, text: 'Good morning, Polk. Grew up here' }), 'Personal and page');
assert.strictEqual(L.laneFor_({ media_type: 'video', hour: 20, text: 'x', companion: true }), 'Companion');
assert.strictEqual(L.formatFor_({ media_type: 'video', duration_sec: 300 }), 'long form');
assert.strictEqual(L.formatFor_({ media_type: 'video', duration_sec: 10 }), 'reel');
assert.strictEqual(L.formatFor_({ media_type: 'video', title: 'Pick One: Westinghouse or Rockefeller' }), 'Pick One short');

// companions
let c = L.pairCompanions_([
  { id: 'main', platform: 'FB', time: 0, media_type: 'video', reactions: 700, age_hours: 900 },
  { id: 'extra', platform: 'FB', time: 20 * 60000, media_type: 'photo', reactions: 0, age_hours: 900 },
  { id: 'alone', platform: 'FB', time: 10 * H, media_type: 'photo', reactions: 0, age_hours: 890 }]);
assert.deepStrictEqual(JSON.parse(JSON.stringify(c)), { extra: 'main' });
c = L.pairCompanions_([   // brand new pair, no reactions yet: the video is the main post
  { id: 'p', platform: 'FB', time: 0, media_type: 'photo', reactions: 0, age_hours: 1 },
  { id: 'v', platform: 'FB', time: 60000, media_type: 'video', reactions: 0, age_hours: 1 }]);
assert.deepStrictEqual(JSON.parse(JSON.stringify(c)), { p: 'v' });
c = L.pairCompanions_([   // two real posts close together
  { id: 'a', platform: 'FB', time: 0, media_type: 'photo', reactions: 103, age_hours: 900 },
  { id: 'b', platform: 'FB', time: 50 * 60000, media_type: 'video', reactions: 169, age_hours: 900 }]);
assert.deepStrictEqual(JSON.parse(JSON.stringify(c)), {});

// figures
const idx = L.figureIndex_(['George Washington', 'Nessmuk (George Washington Sears)', 'John Heisman', 'Veterans Day roll call (Washington first)', 'Coal Oil Johnny (John W. Steele)']);
assert.strictEqual(L.matchFigure_('John Heisman was born 157 years ago today', idx), 'John Heisman');
assert.strictEqual(L.matchFigure_('George Washington Sears wrote as Nessmuk', idx), 'Nessmuk (George Washington Sears)');
assert.strictEqual(L.matchFigure_('In December 1753 George Washington fell in', idx), 'George Washington');
assert.strictEqual(L.matchFigure_('The Austin Dam', idx), '');
assert.strictEqual(L.canonFigure_('John W. Steele', idx), 'Coal Oil Johnny (John W. Steele)');

// ids
assert.ok(L.postKeys_({ log_id: 'FB:manual_reel_1470039598502963' }).includes('1470039598502963'));
assert.ok(L.postKeys_({ post_id: 'FB:696063400256667_122203271804920591' }).includes('122203271804920591'));
assert.ok(L.postKeys_({ link: 'https://www.facebook.com/reel/2040645219889037/' }).includes('2040645219889037'));

// snapshots
assert.deepStrictEqual(Array.from(L.dueWindows_(24.4, {})), ['24h']);
assert.deepStrictEqual(Array.from(L.dueWindows_(23.9, {})), []);
assert.deepStrictEqual(Array.from(L.dueWindows_(28, {})), []);          // past the grace time: never back-filled
assert.deepStrictEqual(Array.from(L.dueWindows_(24.4, { '24h': true })), []);
assert.deepStrictEqual(Array.from(L.dueWindows_(2161, {})), ['3mo']);
assert.deepStrictEqual(Array.from(L.missedWindows_(100, { '24h': true })), ['72h']);

// numbers
assert.strictEqual(L.hookRate_(21458, 40000), 0.536);
assert.strictEqual(L.hookRate_('', 40000), '');
const sc = L.scores_([{ id: 'a', views: 100, reactions: 10, shares: 1 }, { id: 'b', views: 50, reactions: 5, shares: 0 }, { id: 'c', views: '', reactions: 9, shares: 9 }]);
assert.strictEqual(sc.a, 100); assert.strictEqual(sc.b, 0); assert.strictEqual(sc.c, undefined);
assert.strictEqual(L.median_([3, 1, 2]), 2);

// hard dates
const d = L.nextHardDate_('Died Dec 6, 1955; born Feb 24, 1874', new Date(2026, 11, 1));
assert.strictEqual(d.getMonth() + '-' + d.getDate() + '-' + d.getFullYear(), '11-6-2026');
const d2 = L.nextHardDate_('Died Dec 6, 1955; born Feb 24, 1874', new Date(2026, 11, 7));
assert.strictEqual(d2.getMonth() + '-' + d2.getDate() + '-' + d2.getFullYear(), '1-24-2027');
assert.strictEqual(L.nextHardDate_('See package', new Date()), null);

assert.strictEqual(L.audienceFor_('Companion'), 'Subscriber');
assert.strictEqual(L.audienceFor_('Portrait'), 'Public');
c = L.pairCompanions_([   // Facebook's answer beats the reactions guess
  { id: 'm', platform: 'FB', time: 0, media_type: 'video', reactions: 0, age_hours: 900, sub: false },
  { id: 's', platform: 'FB', time: 60000, media_type: 'photo', reactions: 40, age_hours: 900, sub: true },
  { id: 'pub', platform: 'FB', time: 120000, media_type: 'photo', reactions: 0, age_hours: 900, sub: false },
  { id: 'lone', platform: 'FB', time: 50 * H, media_type: 'photo', reactions: 9, age_hours: 800, sub: true }]);
assert.deepStrictEqual(JSON.parse(JSON.stringify(c)), { s: 'm', lone: '' });
assert.ok(L.wordOverlap_('The bridge inspector on the Kinzua Viaduct, a man named Charles P. Sta', 'The bridge inspector on the Kinzua Viaduct in McKean County was a man named Charles') > 0.6);
assert.ok(L.wordOverlap_('The Austin Dam was finished in December 1909.', 'A buck was walking straight toward one of my cameras') < 0.4);
console.log('all logic tests pass');
{ // sun and moon sanity for Franklin, PA on 2026-12-02 (expect sunrise near 7:27 AM EST, sunset near 4:51 PM EST)
  const s = L.sunTimes_(new Date(Date.UTC(2026, 11, 2, 15)), 41.3978, -79.8314);
  const est = d => { const x = new Date(d.getTime() - 5 * H); return x.getUTCHours() + x.getUTCMinutes() / 60; };
  assert.ok(Math.abs(est(s.sunrise) - 7.45) < 0.2, 'sunrise ' + est(s.sunrise));
  assert.ok(Math.abs(est(s.sunset) - 16.85) < 0.2, 'sunset ' + est(s.sunset));
  const j = L.sunTimes_(new Date(Date.UTC(2026, 5, 21, 15)), 41.3978, -79.8314);
  const edt = d => { const x = new Date(d.getTime() - 4 * H); return x.getUTCHours() + x.getUTCMinutes() / 60; };
  assert.ok(Math.abs(edt(j.sunrise) - 5.78) < 0.25 && Math.abs(edt(j.sunset) - 20.95) < 0.25, 'june ' + edt(j.sunrise) + ' ' + edt(j.sunset));
  // full moon was 2026-11-24 (the Beaver Moon post); 2026-12-02 is about 8 days later
  const m = L.moonInfo_(new Date(Date.UTC(2026, 10, 24, 15)));
  assert.ok(m.phase === 'Full moon' && m.lit_percent > 97, JSON.stringify(m));
  const m2 = L.moonInfo_(new Date(Date.UTC(2026, 11, 2, 15)));
  assert.ok(/Waning|Last/.test(m2.phase) && m2.days_to_full >= 20 && m2.days_to_full <= 23, JSON.stringify(m2));
}
console.log('sun and moon tests pass');
