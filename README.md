# Service usage dashboard

<table>
  <tr>
    <td align="center" valign="middle"><a href="https://safeai-submission.vercel.app/?from=2026-10-24&to=2026-10-30"><strong>Open live dashboard ↗</strong></a></td>
    <td align="center" valign="middle"><a href="https://github.com/jainilsolanki/safeai-submission/actions/workflows/ci.yml"><img src="https://github.com/jainilsolanki/safeai-submission/actions/workflows/ci.yml/badge.svg" alt="CI status" height="20"></a></td>
  </tr>
</table>

## Screenshots

### Dashboard overview

![Dashboard overview](screenshots/dashboard.png)

### Chart detail

![Daily chart detail](screenshots/chart-detail.png)

## Key decisions

- Lead with the services that need attention and a clear reason for each alert.
- Calculate overall error rate as total errors divided by total requests, never as an average of daily rates.
- Relabel the Oct 19 `Payments-API` row to `web-gateway`: requests, errors, p95, and cost align with web-gateway's surrounding-day medians, while requests are about 8× payments-api's median requests. Keep the lowercase payments-api row.
- Never invent data: preserve missing values as gaps and never fill missing days with zero.

## How I checked my work

- Vitest covers cleaning decisions, date validation, weighted KPI math, service and search filters, chart summaries and alert behavior, plus the API handler against the real JSON dataset.
- Checked the selected 7-day KPI values by hand against summed requests, errors, and nonnegative cost.
- Spot-checked the raw JSON for the duplicate, Oct 19 relabel evidence, the null p95 rows, the negative cost, and search's rising p95 (since Oct 22) and error rate (since Oct 24).

## Time spent

- Implementation: ~1 hour for the core; ~1 hour more for the stretches and chart polish.
- Review and verification: ~20 minutes.

## Details

### Run locally

```sh
npm install && npm run dev
```

Run tests with `npm test`.

### Date range, search, and KPI reasoning

The From/To controls are limited to the data range, with Last 7 days selected by default and Last 14 days / All 30 days presets. The API accepts `?from=YYYY-MM-DD&to=YYYY-MM-DD`; dates must be valid, within the file's date range, and ordered. KPI cards compare the selected period with the immediately preceding period of equal length. All 30 days has no prior period for the cards. For worsening checks on ranges of 14 or more days without an external prior period, the dashboard compares the range's last 7 days with the 7 days before them inside that range. Shorter ranges without a prior period show no trend and no attention comparison. Worsening checks require at least 85% valid days (6 of 7 for the default window).

Error rate is weighted (`sum(errors) / sum(requests)`); cost is summed and negative entries are excluded until their meaning is confirmed. The search box filters service names and Data notes with case-insensitive partial matching. Date comparisons are anchored to the data, never today's date. Alert thresholds are centralized in `lib/kpis.ts`: error rate requires a 20% relative and 0.5 percentage point increase; p95 uses 15% and 25 ms; average daily cost uses 15% and $10/day.

### Data issues and handling

| Issue | Handling |
|---|---|
| Exact duplicate row (payments-api, Oct 12) | Drop the repeated copy. |
| `Payments-API` casing row (Oct 19) | Reassign to web-gateway based on the four metric comparisons; retain lowercase payments-api as its own daily row. |
| Missing day | After relabeling, no service has a missing day. Any missing day is flagged and never filled with zero. |
| Negative search cost (Oct 9) | Retain and flag; exclude from cost KPI until confirmed as a credit or bad value. |
| Null p95 (media-resize Oct 5; auth-api Oct 15) | Retain and flag; omit from latency calculations. |
| Noncanonical service spelling | Trim and lowercase the service key; record the original spelling. |
| Search rising since Oct 22 (p95) / Oct 24 (error rate) | Keep as observed and flag through the worsening rule. |

The API at `/api/usage` returns `{ records, issues, kpis }` and accepts `?service=search` (or `?service=all`) plus optional `from` and `to` dates. Service and date selections are shareable in the URL. The chart supports error rate, p95, requests, and cost, shades the selected range, and leaves gaps for missing measurements. Its summary row uses weighted error rate, average p95, requests/day, or cost/day. A dashed line marks the comparison-period median (or the first seven days when there is no prior period). Alert lines, accent dots, and the “Rising since” onset appear only for metrics that triggered that service's worsening flag; onset is the first day of a sustained run past the threshold. The axes use percentage, milliseconds, K requests, or dollar ticks appropriate to the selected metric.

The search field matches service names or their issue text in the table and filters Data notes by service or issue text.

### What I'd change with more time

Set per-service alert thresholds: the global 0.5 percentage-point / 20% error-rate rule can be too sensitive for low-traffic services (about 10K requests/day) and too loose for high-traffic services such as web-gateway (about 600K requests/day).
