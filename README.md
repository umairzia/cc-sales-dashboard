# Card Sales Dashboard

An **offline, single-file dashboard** for credit card transaction exports. Open
`dashboard.html` by double-clicking it, drop in a CSV from the card processor, and
see how card sales are trending: how much is being charged, which customers drive
it, who is growing, who is slowing down, and where charges are failing.

No Python, no server, no internet connection, no install. **Your data never leaves
your browser.**

![Dashboard overview: KPI tiles with period-over-period changes and the revenue trend chart](docs/screenshots/overview.png)

> Every screenshot in this repository uses **synthetic data with made-up customer
> names** (`sample-data/sample_transactions.csv`). No real transactions are stored here.

## Why it exists

I'm an account manager at a fresh-produce distributor. Our customers pay by card on
file, and the processor's export is the best early-warning signal we have: a
customer whose orders shrink, whose card keeps declining, or who stops ordering
shows up there weeks before it shows up anywhere else. The analysis used to live in
a Jupyter notebook that had to be re-run by hand. This replaces it with one HTML
file that anyone on the team can open.

## Using it

1. Download [`dashboard.html`](dashboard.html) (in GitHub, use **Download raw file**).
2. Open it in a desktop browser (Chrome, Edge, Firefox or Safari). It works
   straight from your downloads folder (`file://`) with Wi-Fi switched off.
3. Drag one or more transaction exports onto the page, or click to browse. The
   processor exports at most 90 days at a time, so several files can be loaded
   together (or added later with **Add files…**): they are combined, overlapping
   days are counted once, and a stretch with no data at all (a missing export) is
   reported and treated as unknown days, shown as "No data" rather than $0.
4. Use the filter bar to narrow the date range, change the grouping
   (day / week / month / quarter), or show successful charges only.
5. Switch to the **Customer explorer** tab to tick one or more customers and see
   only their figures and charts, side by side.
6. **Print / PDF** produces a clean, light-themed report to send to someone else.
   The **Light / Dark** switch in the top-right corner changes the screen theme.

To try it without real data, load [`sample-data/sample_transactions.csv`](sample-data/sample_transactions.csv).

## Browsers and computers

Desktop browsers only; nothing to install. Tested headless in Chromium (the engine
of Chrome, Brave and Edge) from `file://`, offline.

| Computer | Browser | Status |
|---|---|---|
| Windows 10 / 11 | Chrome, Brave, Edge (current) | supported, tested engine |
| macOS Monterey 12.3+ / Ventura (incl. 2015 iMacs) | Safari 15.4 or newer | supported; Safari 16.2+ for every colour detail |
| macOS Monterey / Ventura | Chrome or Brave | supported, while Google and Brave still update them for that macOS |
| Any | Firefox 98+ | should work, not tested |

The page needs `<dialog>` (Safari 15.4, Chrome 37), modern JavaScript
(optional chaining: Safari 13.1, Chrome 80) and `Blob.arrayBuffer` (Safari 14,
Chrome 76). A small check at the top of the page, written in old-style
JavaScript, tests for these first; a browser that lacks one shows a plain
"This browser is too old" message naming what's missing and how to update, instead
of a half-working dashboard. Safari before 16.2 ignores `color-mix()`, so every
such colour has a plain fallback; the frosted filter bar uses the `-webkit-`
prefix Safari needed before version 18.

Files saved from Excel are read whatever their encoding: UTF-8 (the processor's
exports, Excel's "CSV UTF-8") or Windows-1252 (Excel's plain "CSV" on Windows), so
a name such as "Café" still matches. Groups, notes and the theme are kept in
each browser's own storage: Chrome, Brave and Safari on the same computer each
need the groups and notes files loaded once.

## Privacy

This tool handles real financial data for real customers, so privacy is built in,
not bolted on:

- **The CSV is read locally with the browser's File API.** Nothing is uploaded,
  stored or sent anywhere. The footer of the dashboard says so too.
- **The page cannot reach the network.** It ships with a Content-Security-Policy of
  `default-src 'none'; connect-src 'none'; …`, so even an accidental `fetch()` would
  be blocked by the browser. There are no CDN links, web fonts or analytics; Chart.js
  and all CSS/JS are inlined.
- **The source file is never modified.** It is only ever read.
- **No real data in the repo.** `.gitignore` ignores every `*.csv`, `*.xlsx` and any
  `data/` folder, with explicit exceptions only for the synthetic sample and test
  fixtures. The tests that check a real export write their results to a temporary
  folder outside the repo.
- **Customer groups stay on your computer.** They are your customers' names, so they
  are never part of this code. They are saved in the browser's local storage, and
  optionally in a `customer-groups.csv` you export yourself (also covered by
  `.gitignore`).

## Input format

A Global Payments / Realcontrol-style export has 35 to 117 columns, depending on its age; six are used.
Columns are matched case-insensitively, in any order, and missing optional columns
are tolerated. If a required column is missing, the dashboard says which one.

| Source column | Becomes | Notes |
|---|---|---|
| `Date & Time` | date | `DD/MM/YYYY HH:MM` (**day first**) or `YYYY-MM-DD HH:MM:SS`. Parsed explicitly, never with `Date.parse()`. |
| `Customer Number` | customer name | Despite the name, it holds the customer name. |
| `Amount` | amount | **Integer cents**, divided by 100. |
| `Currency` | currency | Usually CAD. Optional. |
| `Card Type` | card type | VISA / MC / AMEX. |
| `Status` | status | Batched (successful), Failed, Voided. |
| `Cardholder's Name` | – | Optional. Only used to suggest customer groups. |
| `Card Number` | – | Optional, already masked by the processor. Only the last 4 digits are read, to suggest customer groups. |

The full contract (aliases, encodings, edge cases) is in
[docs/csv-format.md](docs/csv-format.md).

### Cleaning rules

- **Explicit dates.** Slash dates are always day first (`03/11/2025` is 3 November);
  year-first dates (`2026-06-30 21:44:36`) are read as written. Month-first US dates
  and anything else unreadable are rejected and listed with their line numbers.
- **Cents.** Amounts are divided by 100; internally everything stays in integer cents
  so the totals are exact.
- **Blank status = Failed.** An unsuccessful attempt is exported with an empty status.
  Statuses like `Failed - Result [101] Message [Declined]` are also Failed, and the
  message is kept as the failure reason.
- **Blank customer = One-Time Manual Charge.** These are cards keyed in once. They
  are treated as one pseudo-customer, marked † "aggregate" wherever they could rank,
  and left out of per-customer trend analysis.
- **Negative amounts** (refunds, chargebacks) are never netted silently. Gross and net
  revenue are both shown, and the refunds are listed in the data-quality panel.
- **Zero amounts** are flagged, not dropped.
- **Revenue counts `Batched` charges only**, except in the sections about failures
  and voids.
- **Retry chains.** For each customer + amount + card type, one or more failures
  followed by a later success make a chain. Only the successful row counts as
  revenue. Identical amounts on different dates are treated as normal repeat orders
  (customers order from a fixed order guide); only same-day, same-amount, both-successful
  rows are flagged as possible duplicates, and they are never removed automatically.

### Failed and voided transactions

| | Failed | Voided |
|---|---|---|
| **What it is** | A charge the bank declined. Exported with a blank status or as `Failed - Result [101] Message [Declined]` (or another message). | A charge an admin cancelled, often a `$1.00` card-on-file test with the comment "Test". |
| **Revenue, transactions, average, customer rankings, trends, RFM, cadence, acquisition** | Never counted | Never counted |
| **Success rate** | In the denominator: successful ÷ (successful + failed + voided). | In the denominator too, as the brief specified. The tile also shows the rate without voids. |
| **Failure rate** (by customer, 10+ attempts; by card type) | Counted as failures | Counted as attempts, not failures |
| **Decline reasons** | Grouped by the processor's message; a blank status shows as "Blank status" | – |
| **Retry chains** | A failure followed by a later success for the same customer, amount and card type is *recovered*. The success is the only row counted as revenue. | Ignored |
| **Own reporting** | Retry recovery rate tile, retry-chain panel (chains, attempts, days to recover, unrecovered amount) | Voided amount tile (an increase shows red), voided-transactions table with the void comment |
| **Status filter "Successful only"** | Hidden | Hidden |

Refunds (negative `Batched` amounts) are a third case. They are kept out of gross
revenue, subtracted only in net revenue, and listed in the data-quality panel.

### Customer groups

The processor saves each card on file under its own customer name, so one business
can appear as several customers. For example, a customer might appear under its own
name, as `<name> OTO` for a one-time-only card, as `<name> 4242` named after a card
ending, or as a parent company whose cardholder is the restaurant. Until those names
are grouped, every chart, ranking and trend splits the customer. A customer who
switches cards then looks like one account going quiet and a new one appearing.

**Customer groups** (in the filter bar) fixes this:

- **Suggestions from the export.** Two names are suggested as one customer when:
  - one is the other plus a card tag: `OTO`, `One Time Only`, `Temp`, `V2`, or **the
    last 4 digits of its own card**; or
  - the cardholder name on one is the other's customer name.

  Store numbers that aren't card endings (`Harbour Grill 7018`) and different locations
  (`Copper Bistro Midtown` / `Copper Bistro Lakeshore`) are never suggested. Neither is a
  card shared between names: chains often pay for several locations with one
  corporate card, and those locations are still separate customers.
- **Manual charges too.** A charge keyed in with no customer name normally joins the
  "One-Time Manual Charge" aggregate. If its cardholder identifies a customer (for
  example `Fig Deli Temp`), it can be assigned to that customer by cardholder name.
  Matching tags are suggested automatically; anything else can be picked by hand.
- **You confirm.** Nothing is merged until you click *Group as one customer*. You
  can rename the group, mark a suggestion *Not the same*, group any names by hand,
  or ungroup later.
- **Remembered.** Groups are saved in this browser and applied to every export you
  open, including next year's. *Save groups file* / *Load groups file* move them to
  another computer.
- **Visible.** Grouped customers carry a "3 names" tag in tables, chart tooltips list
  the names they combine, and the data-quality panel counts them.

![Customer groups dialog](docs/screenshots/customer-groups.png)

**Customer notes: what the export can't show.** The export only lists card
payments, so on its own it cannot tell a customer who stopped ordering from one
who now pays by EFT, a monthly payer from a weekly one who is late, or a seasonal
customer from a lost one. The people who run the accounts can. A small
`customer-notes.csv` (edited in a spreadsheet or in the dialog, kept in the
browser like groups) records it, and every list applies it:

| Column | Values | Effect |
|---|---|---|
| Pays by | card, **EFT**, **cheque**, **mixed** | EFT / cheque: stopped paying by card at once, with the reason shown; mixed: never flagged for a drop or lateness |
| Cycle | measured, **weekly**, **every *N* days**, **monthly**, **seasonal**, **sporadic**, **on request** | a declared cycle replaces the measured gap; customers on cycles of 14+ days are compared month to month and count as stopped only after 3 missed cycles; seasonal customers are "off season", never stopped; sporadic / on request have no rhythm to be late against |
| Status | active, **stopped ordering**, **closed** | moves the customer to a **Lost customers** list as of *Since*, and out of every other list |
| Since, Note | a date, free text | shown in the tables |

Hand-typed values are read as clearly meant (a typo such as `Cheuqe`, `sporadic`
under Status, `semi-active`, `on 21 days` as a 21-day cycle), and the dialog lists
every value it interpreted or skipped, by line. A lost customer who paid by card
after the date in *Since* is flagged for a check.

![Customer notes dialog](docs/screenshots/customer-notes.png)

## What's on the dashboard

**Header and filters.** File name, data range, row count, currency; a date-range
filter with presets; grouping (auto-picked from the data's span); status filter.

### Any length of export: 3 weeks, 3 months or 3 years

The dashboard reads the span of the export (or of the selected date range) and
picks a **timeframe**. The timeframe decides what every comparison means, so each
section gives the version of its answer that's meaningful for that much history.
Chart grouping is separate and only decides how the bars are drawn. A notice at
the top says, in one sentence, how the current export is being read.

| | **A few weeks** (≤ 45 days) | **A few months** (46–183 days) | **About a year** (184–395 days) | **More than a year** (396+ days) |
|---|---|---|---|---|
| Charts grouped by | day | day (≤ 60 days), then week | month | month (quarter from 5 years) |
| KPI tiles compare | last 7 days vs previous 7 | last 4 weeks vs previous 4 | last complete month vs the month before | last complete month vs **the same month a year earlier** |
| % change chart compares | each day with the same weekday a week before | each week with the week before | each month with the month before | each month with **the same month a year earlier** |
| Customers tracked by | 7-day blocks counted back from the last day | 7-day blocks | complete months | complete months; trends over the last 12 |
| Needs attention | last 2 weeks vs 2 before | last 4 weeks vs 4 before | last 3 months vs 3 before | last 3 months vs **the same 3 months a year earlier** |
| Stopped paying by card | not shown: too short to tell | no card payment in the last 60 days | no card payment in the last 60 days | no card payment in the last 60 days |
| Started paying by card | not shown: too little history to tell | first card payment after a 35-day settling-in window | after a 45-day settling-in window | after a 45-day settling-in window |
| Extra | | | | **Year over year** chart and annual totals |

Why these choices:
- **Customers are tracked in whole weeks or months, never days.** In real exports
  about 75% of customers order at least every 2 weeks and about 95% at least every
  5 weeks, so a day-by-day comparison would flag regular customers on their normal
  off days.
- **Year-on-year comparisons cancel out seasonality.** A summer peak or a quiet
  January doesn't look like growth or a slowdown.
- **60 days without a card payment means a customer has stopped paying by card.**
  This is the business's own rule: a gap that long almost always means the account
  moved to EFT or another method (occasionally that it stopped trading), so it is
  recorded as "stopped paying by card as of" the last card payment, not as lost
  sales. The rule is fixed, not scaled to the export, because it describes how
  customers pay rather than how much history is loaded.
- **Starting to pay by card needs a settling-in window.** Every export starts
  part-way through existing relationships, so customers first seen in its opening
  weeks count as already paying by card. A later first card payment is labelled
  "started paying by card", not "new customer", because it can also be an existing
  account moving from EFT or returning after a break.

**KPI tiles.** Gross and net revenue, transactions, average transaction, active
customers, success rate, retry recovery rate and voided amount. Each tile shows
the change between the two windows the timeframe picks (above), with an arrow, a
sign and a colour. The gross tile also shows the average per week or per month.

**Revenue over time.** Revenue per period with a rolling average (3-month, 4-week,
7-day or 4-quarter) and the highest and lowest periods annotated. Below it, a
diverging chart of % change against a comparable earlier period, which makes a
*slowdown* visible and not just a level. Exports covering more than a year add a
**Year over year** chart, with one line per calendar year and annual and
year-to-date totals.

**Momentum and slowdown.** A linear trend ($ per week or month) for every customer
with enough history, drawn as a diverging bar chart (deeper red = steeper
decline). Next to it: a **Needs attention** table (recent spending at least *X*%
below a baseline, with an adjustable threshold) and a **Stopped paying by card**
list: customers with no card payment in the last 60 days, with the date of their
last card payment, presumed to pay another way now, and a *Why* column filled from
the customer notes. Customers who stopped paying by card are left out of the trend
chart and Needs attention. Customers who came back to card after a 60+ day break
are named under the list, and the periods they spent off card are skipped in their
trend rather than counted as $0. A **Lost customers** table lists the customers the
notes mark as stopped ordering or closed: the one list the export can never
produce by itself.

![Customer trend, needs attention and stopped paying by card](docs/screenshots/momentum.png)

**Customers.** Top 15 by revenue, a Pareto concentration curve with a plain-English
risk call-out when the top 5 hold more than 25%, average revenue per *active* month,
payment cadence (usual gap vs days since the last card payment, for customers still
paying by card), and a list of customers who are overdue against their own rhythm
but under 60 days: the list worth a call.

![Revenue concentration](docs/screenshots/concentration.png)

**Segments (RFM).** Recency, frequency and monetary value, each scored 1–4 by
quartile (with `rank(method='first')` tie-breaking) and summed: High-Value Regular
(10–12), Loyal (7–9), At Risk (5–6), Dormant (3–4). Click a segment to list its
customers.

![RFM segments](docs/screenshots/segments.png)

**Acquisition.** Customers starting to pay by card vs those already paying by card,
per period, with a cumulative line of unique card-paying customers. A first card
payment isn't necessarily a new customer (it can be an existing account moving
from EFT), and the caption says so.

**Risk and operations.** Failure rate by customer (10+ attempts only, stated on
screen), card type mix, failure rate by card network, decline reasons, retry chains
(attempt counts, days to recover, recovery rate) and voided transactions.

![Risk and operations](docs/screenshots/risk.png)

**Data quality.** Collapsed by default. Shows rows parsed, rejected rows with line
numbers, relabelled blanks, negative and zero amounts, same-day duplicates, retry
chains, currencies and the columns used. This panel is what makes the numbers above
it trustworthy.

![Data quality panel](docs/screenshots/data-quality.png)

**Customer explorer (second tab).** A "Select customers" drop-down lists every
customer, biggest first or A–Z, with a search box and a tick box beside each name.
Tick one customer to see only their figures; tick several to compare them. The
same period, grouping and status filters apply. Everything on the tab is
recalculated for the ticked customers only:

- **Eight tiles** (revenue, net, payments, average, active, success rate, retry
  recovery, voided) with the same period comparison as the Overview.
- **Revenue per period**: bars for one customer, one coloured line per customer
  for several (the first seven individually, the rest as one grey line).
- **Every payment**: each charge as a dot, date across and amount up, with failed
  charges as ✕ and voids hollow, so rhythm, order size and gaps are visible at a
  glance.
- **Share of the ticked customers' revenue** and **cards used**.
- **Side by side**: revenue, share of all revenue, payments, average, revenue per
  active period, last payment, days since, usual gap, trend, success rate,
  failures, voids and RFM segment, with a status from the same lists as the
  Overview (Needs attention, Overdue, Stopped paying by card, Lost, Back on card,
  Off season) including the customer notes.
- **Failed and voided charges**, newest first, with the reason and whether a
  retry went through.

Quick picks fill the selection from the Top 5, Needs attention, Overdue or Stopped
lists, and any customer name in an Overview table opens that customer here.

![Customer explorer with three customers ticked](docs/screenshots/explorer.png)

Every chart has a title, axis labels and a one-line caption in plain English. Colour
is never the only signal: growth and decline also carry ▲ / ▼ and a sign, partial
periods are hatched and starred, and the one-time aggregate is tagged. **Light is the
default**; the Light / Dark switch applies a navy dark theme and is remembered in that
browser. Printing is always light.

| Empty state | Error state | Dark mode |
|---|---|---|
| ![Drop zone with the expected format](docs/screenshots/empty-state.png) | ![Readable error naming the missing column](docs/screenshots/error-state.png) | ![Dark mode](docs/screenshots/overview-dark.png) |

## Judgement calls

The brief left these open, or real data didn't match an assumption. Each is noted
here so it isn't hidden in the code.

**Layout**
- **Desktop only.** The brief asked for a grid that collapses to one column under
  ~900px; after the first version this was changed to desktop browsers only. The
  layout keeps two columns at every width and has a 1,240px minimum (narrower
  windows scroll sideways). On wide monitors (1,700px+) the eight KPI tiles sit in
  one row and the charts get taller.

**Data and cleaning**
- **Customer identity.** The brief treats `Customer Number` as the customer. In real
  exports it's one label per card on file, so names are suggested for grouping and
  only merged once you confirm (see *Customer groups*). Grouping happens before every
  calculation. A failure on one of a customer's cards followed by a success on
  another card of the same type, for the same amount, now counts as a recovered
  retry. Manual charges (no customer name) stay in the one-time aggregate unless you
  assign them to a customer by their cardholder name.
- **Two date formats.** The brief specified `DD/MM/YYYY` (day first). Newer exports
  write `YYYY-MM-DD HH:MM:SS`, which is unambiguous because the year comes first,
  so both are accepted. Slash dates are still always day first; month-first dates
  are rejected, never swapped. Seconds, when present, order same-minute attempts,
  which matters because exports list the newest rows first.
- **Failed statuses carry a reason.** Real exports write
  `Failed - Result [101] Message [Declined]` rather than a blank, so any status
  *starting with* "Failed" counts as Failed and the message is kept as the reason.
  Blank still means Failed.
- **`Void Comment` is read if present** and shown next to voided transactions.
  The brief said to drop other columns, but the comment explains most voids
  (often `$1.00` card-on-file tests).
- **Currency is optional.** Mixed currencies raise a warning; amounts are not
  converted.
- **Amounts with decimals are rejected**, because the contract is whole cents. A
  file exported in dollars fails with a clear message rather than being silently
  divided by 100.

**Periods**
- **Timeframes.** The brief only adapted the chart grouping. Comparisons, customer
  tracking and "started paying by card" now adapt to the export's length as well
  (see *Any length of export*). The thresholds come from real ordering gaps.
- **Partial periods.** A period is partial when the selected range doesn't cover
  all of it, for example an export that starts on 6 January. Partial periods are
  hatched and starred in charts and skipped in the % change chart and rolling
  average. The tiles and customer tracking use complete 7-day blocks or complete
  months, so partial periods never affect them. Otherwise a 28-day November would
  look like a slowdown. If an export really covers the whole first or last month,
  set *From/To* to the month boundaries and that month counts as complete.
- **The 5-year boundary.** The brief's table puts "2–5 years" under monthly and
  "> 5 years" under quarterly, but also expects a 5-year file to be quarterly. A
  span of **1,826 days or more** (five full calendar years) is quarterly.
- **Rolling windows** are 3 months, 4 weeks, 7 days or 4 quarters. The brief
  specified the first two.
- **"Days since last charge"** is measured to the end of the selected range, not
  to today, so an old export reads the same whenever it is opened.

**Metrics**
- **Success rate** = successful ÷ all charge attempts (Batched + Failed + Voided,
  refunds excluded), as specified. Voids are mostly admin test charges, so the tile
  also shows the rate without them.
- **Transactions** counts successful charges; the number of attempts is shown
  underneath.
- **Active customers** counts named customers. One-time manual charges are shown
  separately so the aggregate isn't counted as one customer.
- **The One-Time Manual Charge aggregate** is included in revenue totals, the
  top-15 list, the per-active-month chart and failure/void lists, always tagged †.
  It is placed last on the Pareto curve and never counts towards top-5
  concentration. It is excluded from trends, needs attention, stopped paying by
  card, cadence, RFM and acquisition.
- **Retry chains are sequential.** The brief defines a chain as a group holding
  ≥1 Failed and ≥1 Batched. Here, only failures *followed by* a later success
  count as recovered, because a success that came before a failure isn't a
  recovery. A group can hold several chains. Both counts are shown in the
  data-quality panel.
- **No time window on retries.** As specified, a failure and a same-amount success
  weeks later still form a chain. Chains that took more than 14 days are counted
  on screen, since with fixed order guides they may be a new order.
- **"Possibly paid another way"** is a context-only figure: unrecovered failures
  where the same customer paid a *different* amount or card within 7 days. It is
  not part of the recovery rate.
- **Momentum** uses each customer's periods from their first one, so a customer
  who joined in month 9 isn't fitted with eight leading zeros. It needs at least 4
  periods with 3 active (3 with 2 for a few weeks of data). *Needs attention* is
  sorted by dollar shortfall (an extra column).
- **Stopped paying by card (business rule, replaces "gone quiet").** No successful
  card payment for 60+ days up to the end of the range. The customer is listed
  with the date of their last card payment and the card revenue up to then, and is
  left out of trends, Needs attention and cadence, because the slide to $0 is a
  change of payment method, not a decline. One-off customers are included: the
  list is a record of when card payments ended, not a churn alarm.
- **Customer notes beat the data.** Where a note says EFT or cheque, the customer is
  stopped at once; where it says stopped ordering or closed, they are lost, not
  stopped; monthly payers are stopped only after three cycles (91 days) and are
  compared month to month, so not on a weekly export; seasonal customers are never
  stopped; sporadic, on-request and mixed payers have no rhythm, so are never
  overdue or in Needs attention. Names are matched after groups, ignoring case and
  punctuation. A note for a name not in the file is kept and reported, not applied.
- **Breaks from card.** 60+ days between two card payments is a spell off card.
  Tracking periods wholly inside it are skipped (not counted as $0) in that
  customer's trend and Needs attention averages, and the break is left out of
  their usual gap. Periods that only partly overlap a break are kept, so a
  customer's first and last months around a break can still read low.
- **Average revenue per active week or month** (week for exports up to ~6 months)
  divides by the weeks or months with at least one successful charge.
- **Payment cadence** covers customers still paying by card, uses distinct charge
  days and needs at least 2 gaps under 60 days. A customer is overdue when the
  days since their last charge are at least twice their usual gap and at least 7
  days (and, since stopped customers are excluded, under 60). The axis is capped at 3× the largest usual gap; markers
  off the scale show as ▶.
- **RFM** covers named customers only, breaks ties alphabetically, and needs at
  least 4 customers.
- **Acquisition** counts "started paying by card" only after a settling-in window
  (35 or 45 days), because everyone in the first weeks of an export was almost
  certainly paying by card already. It is deliberately not called "new
  customers": the export only shows card payments, so it can't tell a new
  customer from an existing one moving from EFT or returning after a break. That
  needs the customer list or earlier exports. Exports of a few weeks don't show
  the split at all, and the caption says why.
- **Customer rankings and card mix** use gross revenue.
- **The status filter.** Revenue is always Batched-only, so *Successful only*
  mostly serves as a clean view for printing: failure, retry and void sections are
  hidden, with a note explaining why.
- **Printing** snapshots each chart as an image, so charts scale to any paper size,
  and caps long tables at 15 rows with a note.

## Methodology notebook

[`notebooks/cc_sales_analysis.ipynb`](notebooks/cc_sales_analysis.ipynb) reproduces **every number, table and chart
in the dashboard** with pandas and matplotlib, step by step: loading, cleaning, customer groups, timeframes, then
each section of the dashboard in order. Every calculation is explained, and the code comments give the business
reason for it. It ends with a table of what changed from the original 2025 analysis notebook, and why.

The committed copy runs on the synthetic sample. To run it on a real export, put the CSV (and optionally a
`customer-groups.csv` saved from the dashboard) next to the notebook, set `CSV_PATH` / `GROUPS_PATH` in the first
cell, and run all cells. Its figures match the dashboard's on 34 cross-checks (totals to the cent, revenue per
period, every customer's trend, segments, needs attention, stopped paying by card, back on card, overdue
customers and their usual gaps, started paying by card, KPI windows and suggested groups, customer notes and the lost list) for every timeframe: 3 weeks, 6 months, a year and 3 years. Needs `pandas`,
`numpy` and `matplotlib`.

## Rebuilding from source

The distributable is one file, but the source is modular:

```
cc-sales-dashboard/
├── dashboard.html              ← built, self-contained deliverable (~480 KB)
├── build.py                    ← inlines src/ + vendor/ into dashboard.html
├── src/
│   ├── index.html              ← page structure (open directly while developing)
│   ├── styles.css              ← all colours are CSS custom properties on :root
│   ├── parse.js                ← CSV reading + cleaning rules (pure functions)
│   ├── combine.js              ← several 90-day exports → one dataset (overlaps once, gaps reported)
│   ├── groups.js               ← customer groups: one business, several cards
│   ├── notes.js                ← customer notes: payment method, cycle, lost
│   ├── metrics.js              ← all calculations (pure functions, integer cents)
│   ├── charts.js               ← formatting + Chart.js construction
│   └── app.js                  ← wiring, filters, state, rendering
├── vendor/chart.umd.min.js     ← Chart.js 4.4.7 (MIT), committed, never from a CDN
├── sample-data/                ← synthetic export, fake names
├── scripts/
│   ├── generate_sample.py      ← deterministic synthetic data + edge-case fixtures
│   ├── make_chunk_fixtures.py  ← splits the sample into overlapping exports
│   └── screenshots.mjs         ← regenerates docs/screenshots from the sample
├── tests/
│   ├── run_all.sh              ← the whole verification suite
│   ├── unit.test.mjs           ← parser + metric unit tests (node --test)
│   ├── e2e.mjs                 ← headless-browser test of the built file
│   ├── verify_metrics.py       ← independent pandas re-computation
│   └── fixtures/               ← 90-day, 5-year, one-customer, malformed, overlapping-chunk… files
├── notebooks/cc_sales_analysis.ipynb  ← step-by-step pandas methodology for every chart
├── docs/csv-format.md          ← input contract + cleaning rules
└── docs/runbook.md             ← the weekly routine for the people who use it
```

```bash
python3 build.py              # rebuild dashboard.html (deterministic)
python3 build.py --check      # fail if dashboard.html is stale
tests/run_all.sh              # full verification on synthetic data
tests/run_all.sh export.csv   # …and on a real export (results kept outside the repo)
tests/run_all.sh a.csv,b.csv  # …several exports combined
```

Requirements for building and testing only: Python 3.10+ with pandas and numpy,
and Node 18+ with Playwright/Chromium. The dashboard itself needs nothing but a
browser. The JavaScript is vanilla, with no framework and no npm runtime
dependency.

## How it was verified

`tests/run_all.sh` runs these checks, and they all pass:

1. **Unit tests** for the tokenizer (quotes, commas, `\r\n`, BOM, newlines in
   fields), day-first dates, cents, status normalisation, column detection,
   bucket boundaries, retry-chain sequencing, quartile scoring against pandas
   output, and customer-group suggestions (card tags and endings suggested; store
   numbers, locations and one-time charges not).
2. **The built file in headless Chromium**, loaded from `file://` in an *offline*
   browser context. The test fails on any network request or console error, loads
   the CSV through the real file input, checks that all 8 tiles and every chart
   rendered (or show a designed empty state), clicks every control (including
   grouping and ungrouping customers) and prints a PDF.
3. **Independent maths.** `verify_metrics.py` recomputes the figures in pandas and
   asserts they match the rendered dashboard: gross, net and refunds to the cent,
   transaction and attempt counts, success rates, top-5/top-10 concentration,
   retry chains and recovery rate, revenue per bucket, **every customer's trend
   slope**, RFM segment sizes, the timeframe and its KPI comparison windows,
   year-over-year totals, who stopped paying by card (and when), who came back
   after a break, every usual payment gap, the overdue and needs-attention lists
   (with their averages), the customer notes (lost, seasonal, declared cycles and
   payment methods) and the text shown on the tiles. 44/44 checks pass on the
   sample, on every timeframe fixture and on real exports, with and without
   customer groups and customer notes.
4. **Several exports.** The sample is split into three overlapping files, one of
   them in a newer layout (year-first dates with seconds, other column order).
   Loaded together, or two at first and the third through *Add files…*, they
   give exactly the single file's figures (47/47 checks against both the single
   file and the three files). Leaving the middle file out raises the gap warning.
5. **Timeframes and edge cases.** A 3-week file reads as "a few weeks" (daily
   charts, 7-day comparisons, no "started paying by card" split or 60-day list), a 90-day file as "a few months", the
   12-month sample as "about a year", and 3- and 5-year files as "more than a year"
   (year-on-year comparisons and the year-over-year chart; quarterly charts at 5
   years). A
   one-customer file renders (with explanatory empty states where a chart needs
   more customers), the newer 117-column export layout (repeated column names,
   quoted values, year-first dates) renders weekly, and a missing column, an
   unterminated quote, month-first US dates and a binary file each fail with a
   readable message.
5. **Offline.** The build fails if any `src`, `href`, `fetch`, `url()` or
   `@import` points off the page, and the CSP blocks requests at runtime.
6. **Size.** 100,000 rows (21 MB) parse and analyse in about 2 seconds.

## Licence

MIT. Chart.js is © Chart.js Contributors, MIT (see `vendor/chart.js-LICENSE.md`).
