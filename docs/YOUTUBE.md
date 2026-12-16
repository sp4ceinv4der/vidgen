# Flibustier channel intelligence

The studio reads local results. Only the CLI contacts Google. It cannot upload, edit, publish or
delete YouTube content. One YouTube channel is supported per `DOCUMENTARY_DATA_DIR`. Use the same
directory as the studio to match existing renders. The first application launch applies migration
0008 to SQLite. As with any migration, keep a backup of the stopped studio's data directory.

## Connect once

1. In [Google Cloud API Library](https://console.cloud.google.com/apis/library), select the project
   that issued the Desktop OAuth client. Enable **YouTube Data API v3**, **YouTube Analytics API**
   and **YouTube Reporting API**. A regular API key cannot authorize private analytics.
2. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). Complete Branding
   with the app name and support email. In Audience choose External for a personal account.
   While Testing, add the account managing Flibustier under Test users.
3. Under Data Access add only `https://www.googleapis.com/auth/youtube.readonly` and
   `https://www.googleapis.com/auth/yt-analytics.readonly`. See
   [consent configuration](https://developers.google.com/workspace/guides/configure-oauth-consent)
   and [Google's Analytics authorization guide](https://developers.google.com/youtube/reporting/guides/authorization).
4. Under Clients use the existing **Desktop app** client. The CLI can discover a single
   `client_secret_*.json` in the repository root. Prefer keeping the downloaded file in a
   private location outside the checkout. You can supply its path after `auth`.
5. From the repository root, run the following command in an interactive terminal.

```sh
npm run cli -- youtube auth
```

Choose a unique local passphrase of at least 12 characters and keep it in your password manager.
Open the printed URL in a browser on this machine. Select the correct channel if prompted,
inspect both read-only scopes, and return to the terminal. Verify the returned channel name and
ID before typing `YES`. The loopback listener waits five minutes. Leave the terminal open.
Google's [desktop flow](https://developers.google.com/identity/protocols/oauth2/native-app)
uses a temporary localhost port. There is no hosted callback to register.

The encrypted vault contains the client details and refresh token. The CLI uses scrypt with a
fresh salt and AES-256-GCM, writes atomically to `<data>/youtube.ytvault` and keeps access tokens
in memory. No token enters the studio, job queue or database. Keep the original download private.
The vault passphrase is requested for each online command. The code refreshes access tokens during
the operation. Google [expires external Testing grants after seven days](https://developers.google.com/identity/protocols/oauth2#expiration)
for these scopes. Reauthorize if needed. For longer use, review Google's production and verification
requirements before changing the app's publishing status. Never send tokens or a passphrase in chat.

## Retrieve history

```sh
npm run cli -- youtube status
npm run cli -- youtube enable-reach
npm run cli -- youtube reach-status   # lists Google reach jobs and delivered reports
npm run cli -- youtube sync
npm run cli -- youtube overview --age 7
```

`enable-reach` is optional. It explicitly creates or reuses a Google daily reach report subscription
under the read-only Analytics scope. This is the sole Google resource created. Ordinary sync never
creates jobs. Existing basic and combined reach jobs are discovered automatically. New jobs can
take about 48 hours to deliver data. Run sync again then and regularly thereafter. Google supplies
about 30 prior days for new jobs. Historical files expire after 30 days, ordinary files after 60.
[Bulk reporting behavior](https://developers.google.com/youtube/reporting/v1/reports) ·
[Reach reports](https://developers.google.com/youtube/reporting/v1/reports/channel_reports) ·
[Job authorization](https://developers.google.com/youtube/reporting/v1/reference/rest/v1/jobs/create)

Sync loads the accessible uploads playlist, current titles and publication dates. It compares
thumbnail bytes by SHA-256, even when URLs stay unchanged. A hash change can also mean an image
was re-encoded. Observations show when the app saw a change. They cannot recover unseen changes,
the exact switch time or YouTube experiments. Historical observations are kept for up to 30 days
and refreshed on sync. For a longer editorial record, keep dated owner notes or import them via CSV.

Analytics queries request channel history from channel creation and each accessible video's history
from its publication date through yesterday in Pacific time. They cover the metrics listed below,
subject to availability, delay, privacy thresholds and API limits. Empty rows are unknown.
Closed annual and age windows are reused after a seven-day settling period. Re-run after interruption.
`youtube sync --full` also refreshes closed Analytics windows. Newer bulk revisions replace the same
day's data. Sync is manual, makes multiple requests per video and can consume significant quota.
If Google returns 403, check the chosen channel, enabled services, scopes and quota. Read the final
warnings for unsupported queries or reporting failures.

Open **Channel** in the local studio after rebuilding it with `npm run ui`. The studio can also
resume queued production work. Reload reports after CLI sync. The dashboard shows lifetime totals,
recent source and country leaders, matched-age comparisons, packaging observations, Suggested
referrers and local editorial suggestions. Keep Shorts and long-form comparisons separate.
Ages use the first 1, 7 or 28 full Pacific calendar days after the publication date. These windows
exclude the partial launch day. Provisional means the daily report has yet to confirm coverage
through the window's final day. Recent totals can change.

## Current counters and how fresh each source is

The studio shows two kinds of numbers and never mixes them. **Current counters** are lifetime totals
from the Data API (`videos.list` and `channels.list`, `part=statistics`), refreshed every few minutes.
**Reports** (everything above) come from the Analytics and Reporting APIs, cover an explicit date range
and arrive late. A counter is not a report total with a newer date: they are measured differently, can
disagree, and are never added, subtracted or used to fill gaps in one another.

| Source | What it gives | Freshness (typical, not guaranteed by Google) | Stored |
| --- | --- | --- | --- |
| Data API counters | Lifetime views, likes, comments per video; channel subscribers, views, video count | Minutes. YouTube may still lag, adjust or freeze view counts while it validates them. Public subscriber counts are rounded by YouTube and may be hidden. | `yt_counters`, `yt_counter_samples`, `yt_channel_counters`; `retrievedAt` on every row |
| Analytics API reports | Totals, daily series, traffic, countries, matched-age windows, retention | Delayed, commonly one to several days; the latest days are provisional. Dates are Pacific. Low-volume videos get no rows (privacy thresholds), which means unknown. | `yt_reports`; `start`, `end`, `fetched` |
| Reporting API (reach) | Daily impressions and CTR | A new job takes about 48 hours to deliver, then daily files roughly a day behind. Google supplies about 30 prior days. | `yt_reports`; `start`, `end`, `fetched` |
| Retention curves | Audience watch ratio per 1% of runtime | Analytics delay plus a volume threshold; often empty for small videos | `yt_reports` |
| Title and thumbnail observations | What the app saw at each sync | Only as fresh as the last `youtube sync`; changes between syncs are invisible | `yt_packages` |

A missing value is `null` everywhere: hidden likes, disabled comments, hidden subscribers, a report
YouTube withheld. A video that YouTube stops returning keeps its last counters, marked
`notReturnedSince`; it is never set to zero. Every MCP answer states `retrievedAt` for counters and
`from`, `to` and `retrievedAt` for each report.

### Keep counters fresh

```sh
npm run cli -- youtube live                 # every 15 minutes until Ctrl+C
npm run cli -- youtube live --interval 30   # 5 to 1440 minutes; saved
npm run cli -- youtube live --once          # one refresh, then exit
npm run cli -- youtube counters             # print saved counters, no Google request
```

`youtube live` asks for the vault passphrase once and keeps the access token in memory. The studio holds
no credentials, so its **Refresh now** button on the Channel page only leaves a request that the running
`youtube live` answers within about five seconds. If the process is not running, the page says so and shows
the command. The interval can also be changed on that page. It uses only the existing read-only scope.

Quota (Data API default 10,000 units a day, 1 unit per list call): one cycle costs one `channels.list`,
one `videos.list` per 50 videos, and one `playlistItems.list` only when the channel's public video count
changed (to find a new upload). A channel with 40 videos at 15 minutes spends about 2 units a cycle, about
200 a day. The Analytics and Reporting APIs have their own separate quotas and are untouched. A refresh
within 60 seconds of the last one is answered from the saved copy without a request. Only changed values are
written; the live status shows the units used today by this process. After a 403 or 401 the loop waits four
intervals before trying again. Disconnecting removes the counters, samples and live status.

## Inspect reports and link scenes

Replace the illustrative IDs below with real ones. The CLI prints JSON and supports redirection
to a private location outside Git. Omit `--video` for channel-level queries.

```sh
npm run cli -- youtube report daily
npm run cli -- youtube report traffic --video VIDEO_ID
npm run cli -- youtube report suggested --video VIDEO_ID
npm run cli -- youtube report reach --video VIDEO_ID
npm run cli -- youtube renders
npm run cli -- youtube link VIDEO_ID RENDER_ID
npm run cli -- youtube report retention --video VIDEO_ID
npm run cli -- youtube report retention7 --video VIDEO_ID
```

| Report | Coverage |
| --- | --- |
| `daily`, `total` | Views, minutes watched, average duration and percentage viewed, subscribers gained and lost |
| `traffic`, `geography` | Daily sources and annual country breakdowns |
| `suggested` | Up to 25 referring video IDs per annual window from RELATED_VIDEO |
| `recentTraffic`, `recentCountries`, `recentSuggested` | Rolling windows of up to 28 days |
| `reach`, `reachCombined` | Daily per-video impressions and CTR as supplied by the Reporting API, with optional breakdowns |
| `format`, `retention` | Video content type and lifetime audience retention |
| `age1`, `age7`, `age28` | Per-video matched-age statistics |
| `retention1`, `retention7`, `retention28`, `suggested1`, `suggested7`, `suggested28` | Matched-age curves and top referrers |
| `csv` | Owner imports with original headers and units |

Only link the exact uploaded cut. Links with duration differences above 1.5 seconds are refused.
Use `youtube link VIDEO_ID none` to unlink. Each [retention interval](https://developers.google.com/youtube/analytics/dimensions#elapsedVideoTimeRatio)
covers 1% of runtime. The local overlay includes all overlapping scene IDs and template names
from the saved render, including transitions. At 25 minutes this means 15 seconds per interval.
A watch ratio can exceed 1 on rewatches. Use these intervals to investigate specific edits.
No single-scene attribution is possible from a multi-scene interval.
[Available Analytics queries](https://developers.google.com/youtube/analytics/channel_reports)

Review prompts are local editorial heuristics, independent of YouTube. They flag small audiences
under 100 views, potential topics from referrers with at least 10 views, a low relative retention
interval below 0.25 and packaging tests from 1,000 daily impressions. These thresholds are
starting points for review. They are neither statistical significance tests nor channel targets.

## Import Studio exports

Use UTF-8 comma-separated tables with a header row. The importer recognizes `Date` or `Day`
in YYYY-MM-DD format, `Video ID`, `video_id` or Studio's `Content` video ID column. For an
aggregate report, supply `--start` and `--end`. For a single video without an ID column,
supply `--video`. The importer skips Total lines and keeps other fields, including quoted titles,
percent signs and additional metrics. For example, a local CSV could look like this.

```csv
Date,Video ID,Unique viewers,Impressions click-through rate (%)
2026-12-01,abcdefghijk,125,3.4
```

```sh
npm run cli -- youtube import "/private/path/Table data.csv" --start 2026-12-01 --end 2026-12-07
npm run cli -- youtube report csv --video abcdefghijk
```

Imports are stored separately. The same video, period and ordered columns replace a prior import.
CSV rows do not overwrite API results or automatically feed the dashboard's recommendations.

## Privacy and removal

The SQLite history contains private analytics. Protect the entire data directory and backups
with user-only access and disk encryption. The dashboard is loopback-only. Run sync at least
every 30 days to verify access and refresh the inventory. The viewer blocks expired snapshots.
If access is revoked or no longer needed, run `npm run cli -- youtube disconnect --confirm`.
It removes the vault and local API data including links. Owner CSV imports and source files
remain. Remove the grant separately in [Google Account connections](https://myaccount.google.com/connections).
The local command leaves Google reporting jobs and all YouTube content untouched.
[YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies)
