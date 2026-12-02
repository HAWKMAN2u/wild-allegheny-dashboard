# Wild Allegheny Log v2

One standard log for every Wild Allegheny post, with labeled metrics, fixed-age
snapshots, a Portraits tab that reads from the log, and one Dashboard tab.

## Layout

- `apps-script/` the Google Apps Script source, one file per job
- `dist/Code.gs` the same code joined into one file, for pasting into the editor
- `test/logic.test.js` unit tests for the rules (lanes, companions, snapshots, scores, dates)
- `test/dryrun.js` runs the whole system in node against fake Google services and a fake Meta

Run the tests with `node test/logic.test.js` and `node test/dryrun.js`.
After changing anything in `apps-script/`, rebuild `dist/Code.gs`:

    for n in RunMe Config Logic Graph Posts Metrics Portraits Dashboard Email Briefing; do cat apps-script/$n.gs; echo; done > dist/Code.gs

## Install (test copy first)

1. Go to script.new, delete what is there, paste all of `dist/Code.gs`, name the project "WA Log v2".
2. Project Settings, Script Properties: add `FB_PAGE_ACCESS_TOKEN` (same value as in WA Scoring Engine).
3. Run `step1_build` and approve the permission prompt. It builds on the TEST COPY only.
4. Once the numbers check out, run `step3_turnOnSchedule` (hourly snapshots, full refresh 5:30 AM Eastern).

The project writes only to its own tabs: Posts, Metrics, Post Snapshots, Portraits, Dashboard, Run Log.
It never changes the old tabs or the old script projects. `goLive` points it at the real workbook.

## Tabs

| Tab | What it holds |
|---|---|
| Posts | One row per post per platform: time, platform, format, lane, title, subject, figure, link |
| Metrics | Latest numbers per post. Row 2 names the exact source of every column |
| Post Snapshots | Numbers at 24h, 72h, 10 days and 3 months, with the exact age at capture |
| Portraits | Planning columns A to K are hand-kept; L onward fills from the log |
| Dashboard | Top performers by lane, packaged and waiting, next hard dates, data health |

## Not built yet

- YouTube (needs a new Google permission)
- Instagram is written but switched off and untested against the live account; `turnOnInstagram` enables it
