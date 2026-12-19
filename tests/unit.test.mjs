// Unit tests for the pure parse + metrics layers.   node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../src/parse.js');
const M = require('../src/metrics.js');
const G = require('../src/groups.js');
const N = require('../src/notes.js');
const X = require('../src/combine.js');
const fs = require('node:fs');

const iso = (day) => M.isoDate(day);
const HDR = 'Date & Time,Customer Number,Amount,Currency,Card Type,Status';
const csv = (...lines) => [HDR, ...lines].join('\n');

test('CSV tokenizer: quotes, escaped quotes, CRLF, BOM, newlines in quotes', () => {
  const t = '﻿a,b,c\r\n"x, y","he said ""hi""",3\r\n"multi\nline",,\r\n';
  const { rows } = P.parseCSV(t);
  assert.deepEqual(rows, [['a', 'b', 'c'], ['x, y', 'he said "hi"', '3'], ['multi\nline', '', '']]);
  assert.throws(() => P.parseCSV('a,b\n"open,1\n'), /Unterminated quoted field starting on line 2/);
});

test('dates: day-first slashes or year-first ISO, never guessed', () => {
  const D = (v) => P.parseDate(v);
  assert.equal(iso(D('03/11/2025 14:05').day), '2025-11-03');
  assert.equal(D('03/11/2025 14:05').second, (14 * 60 + 5) * 60);
  assert.equal(D('03/11/2025 14:05').fmt, 'dmy');
  assert.equal(iso(D('3/1/2025').day), '2025-01-03');
  assert.equal(iso(D('29/02/2024 00:00').day), '2024-02-29');
  assert.equal(D('31/02/2025 10:00'), null);
  assert.equal(D('12/31/2025'), null); // month-first (US) input is rejected, not swapped
  // Year-first (the 2026 export): unambiguous, seconds kept for ordering.
  assert.equal(iso(D('2026-06-30 21:44:36').day), '2026-06-30');
  assert.equal(D('2026-06-30 21:44:36').second, 21 * 3600 + 44 * 60 + 36);
  assert.equal(D('2026-06-30 21:44:36').fmt, 'ymd');
  assert.equal(iso(D('2026-01-02T16:16:25').day), '2026-01-02');
  assert.equal(iso(D('2026/03/11').day), '2026-03-11'); // never 3 November
  assert.equal(D('2026-02-30 10:00:00'), null);
  assert.equal(D('2026-13-01 10:00:00'), null);
  assert.equal(D('2026-06-30 25:00:00'), null);
  assert.equal(D('30-06-26'), null); // 2-digit years are ambiguous
  assert.equal(D(''), null);
});

test('the 2026 export layout: repeated column names, quoted values, year-first dates', () => {
  const hdr = 'Batch ID,Date & Time,Order ID,Customer Number,Amount,Currency,Card Type,Settle time,Status,type,field01,type,field01,CTP';
  const r = P.parseTransactions([hdr,
    '"1",2026-06-30 21:44:36,"a","Fig Deli","550248","CAD","VISA",,"Failed - Result [101] Message [Declined]","","","","","0"',
    '"1",2026-06-30 21:44:59,"b","Fig Deli","550248","CAD","VISA",,"Batched","","","","","0"',
    '"1",2026-06-30 21:44:10,"c","Fig Deli","100","CAD","VISA",,"Voided","","","","","0"'].join('\r\n'));
  assert.equal(r.rows.length, 3);
  assert.deepEqual(r.quality.dateFormats, { ymd: 3 });
  // Same minute, listed newest first: seconds put the failure before the success.
  assert.deepEqual(r.rows.map((x) => x.status), ['Voided', 'Failed', 'Batched']);
  assert.equal(M.retryChains(r.rows).chains.length, 1);
  assert.throws(() => P.parseTransactions(csv('12/31/2025 14:05,x,1,CAD,VISA,Batched')), (e) => /expected DD\/MM\/YYYY HH:MM \(day first\) or YYYY-MM-DD/.test(e.detail));
});

test('amounts are integer cents', () => {
  assert.equal(P.parseCents('263391'), 263391);
  assert.equal(P.parseCents(' -177120 '), -177120);
  assert.equal(P.parseCents('1,234'), 1234);
  assert.equal(P.parseCents('12.50'), null);
  assert.equal(P.parseCents(''), null);
});

test('status normalisation', () => {
  assert.deepEqual(P.normaliseStatus('Batched'), { status: 'Batched' });
  assert.deepEqual(P.normaliseStatus(' VOIDED '), { status: 'Voided' });
  assert.equal(P.normaliseStatus('').status, 'Failed');
  assert.equal(P.normaliseStatus('').blank, true);
  const f = P.normaliseStatus('Failed - Result [101] Message [Expiry Date incorrect]');
  assert.equal(f.status, 'Failed');
  assert.equal(f.reason, 'Expiry Date incorrect');
  assert.equal(P.normaliseStatus('Pending').status, null);
});

test('column detection is case/spacing-insensitive and does not confuse "type" with "Card Type"', () => {
  const { found, missing } = P.detectColumns(['STATUS', ' amount ', 'type', 'card type', 'date & time', 'Customer Number']);
  assert.deepEqual(missing, []);
  assert.equal(found.card, 3);
  assert.equal(P.detectColumns(['type', 'Date & Time', 'Customer Number', 'Amount', 'Status']).missing[0], 'Card Type');
});

test('cleaning rules: blanks, negatives, zeros, readable failures', () => {
  const r = P.parseTransactions(csv(
    '03/11/2025 14:05,,10000,CAD,VISA,Batched',
    '04/11/2025 14:05,Fig Deli,20000,CAD,visa,',
    '05/11/2025 14:05,Fig Deli,-5000,CAD,VISA,Batched',
    '06/11/2025 14:05,Fig Deli,0,CAD,VISA,Batched',
    'not a date,Fig Deli,1,CAD,VISA,Batched',
    '',
  ));
  assert.equal(r.rows.length, 4);
  assert.equal(r.rows[0].customer, P.ONE_TIME);
  assert.equal(r.rows[0].oneTime, true);
  assert.equal(r.rows[1].status, 'Failed');
  assert.equal(r.rows[1].card, 'VISA');
  assert.equal(r.quality.blankCustomer, 1);
  assert.equal(r.quality.blankStatus, 1);
  assert.equal(r.quality.negative.length, 1);
  assert.equal(r.quality.zero.length, 1);
  assert.equal(r.quality.badDate[0].line, 6);

  assert.throws(() => P.parseTransactions('Date & Time,Customer Number,Amount\n01/01/2025,x,1'), /Missing required columns: Card Type, Status/);
  assert.throws(() => P.parseTransactions(csv('2025.01.01.,x,1,CAD,VISA,Batched')), (e) => /None of the 1 rows/.test(e.message) && /expected DD\/MM\/YYYY/.test(e.detail));
  assert.throws(() => P.parseTransactions('PK\u0003\u0004\u0000\u0000'), /does not look like a CSV/);
  assert.throws(() => P.parseTransactions(''), /empty/);
});

test('adaptive bucketing thresholds', () => {
  assert.equal(M.autoUnit(60), 'day');
  assert.equal(M.autoUnit(61), 'week');
  assert.equal(M.autoUnit(90), 'week');
  assert.equal(M.autoUnit(183), 'week');
  assert.equal(M.autoUnit(184), 'month');
  assert.equal(M.autoUnit(365), 'month');
  assert.equal(M.autoUnit(1825), 'month');
  assert.equal(M.autoUnit(1826), 'quarter');
});

test('buckets: Monday weeks, calendar months/quarters, partial edges', () => {
  const d = (s) => P.parseDate(s).day;
  const weeks = M.buildBuckets(d('08/01/2025'), d('22/01/2025'), 'week'); // Wed → Wed
  assert.deepEqual(weeks.map((b) => iso(b.start)), ['2025-01-06', '2025-01-13', '2025-01-20']);
  assert.deepEqual(weeks.map((b) => b.partial), [true, false, true]);
  const months = M.buildBuckets(d('06/01/2025'), d('28/11/2025'), 'month');
  assert.equal(months.length, 11);
  assert.equal(months[0].partial && months[10].partial && !months[5].partial, true);
  const q = M.buildBuckets(d('01/01/2021'), d('31/12/2025'), 'quarter');
  assert.equal(q.length, 20);
  assert.equal(q.some((b) => b.partial), false);
  assert.equal(q[0].short, "Q1 '21");
});

test('retry chains: sequential failure → success, never double counted', () => {
  const row = (day, status, cents = 5000, card = 'VISA', customer = 'A') => ({ day, second: 0, line: day, customer, cents, card, status, oneTime: false });
  let r = M.retryChains([row(1, 'Failed'), row(2, 'Failed'), row(4, 'Batched')]);
  assert.equal(r.chains.length, 1);
  assert.equal(r.chains[0].attempts, 3);
  assert.equal(r.chains[0].days, 3);
  assert.equal(r.recoveryRate, 1);
  r = M.retryChains([row(1, 'Batched'), row(8, 'Failed')]); // success came first: not a retry
  assert.equal(r.chains.length, 0);
  assert.equal(r.unrecovered.length, 1);
  assert.equal(r.mixedGroups, 1);
  r = M.retryChains([row(1, 'Failed'), row(2, 'Batched'), row(9, 'Batched'), row(15, 'Failed'), row(16, 'Batched')]);
  assert.equal(r.chains.length, 2);
  r = M.retryChains([row(1, 'Failed'), row(2, 'Batched', 5000, 'MC')]); // different card: separate groups
  assert.equal(r.chains.length, 0);
});

test('quartile scores match pandas qcut(rank(method="first"), 4)', () => {
  assert.deepEqual(M.quartileScores([5, 5, 5, 5, 1, 2, 3, 4]), [3, 3, 4, 4, 1, 1, 2, 2]);
  assert.deepEqual(M.quartileScores([10, 10, 10, 10, 10]), [1, 1, 2, 3, 4]);
  assert.deepEqual(M.quartileScores([3, 1, 2, 9, 9, 9, 4, 7, 7, 1, 0]), [2, 1, 2, 4, 4, 4, 2, 3, 3, 1, 1]);
});

test('slope is OLS $/bucket', () => {
  assert.equal(M.slope([0, 100, 200, 300]), 100);
  assert.equal(M.slope([5, 5, 5, 5]), 0);
  assert.ok(Math.abs(M.slope([400, 300, 250, 100]) - -95) < 1e-9);
});

test('revenue uses Batched only; refunds separate; one-time charge is not a named customer', () => {
  const { rows } = P.parseTransactions(csv(
    '06/01/2025 10:00,A,10000,CAD,VISA,Batched',
    '07/01/2025 10:00,A,10000,CAD,VISA,',
    '08/01/2025 10:00,A,10000,CAD,VISA,Batched',
    '09/01/2025 10:00,,99900,CAD,MC,Batched',
    '10/01/2025 10:00,B,-2500,CAD,VISA,Batched',
    '11/01/2025 10:00,B,7000,CAD,AMEX,Voided',
  ));
  const a = M.analyse(rows, {});
  assert.equal(a.unit, 'day');
  assert.equal(a.totals.gross, 10000 + 10000 + 99900);
  assert.equal(a.totals.refunds, 2500);
  assert.equal(a.totals.net, 10000 + 10000 + 99900 - 2500);
  assert.equal(a.totals.count, 3);
  assert.equal(a.totals.activeCustomers, 1);
  assert.equal(a.totals.oneTimeCharges, 1);
  assert.equal(a.totals.successRate, 3 / 5);
  assert.equal(a.retry.chains.length, 1);
  assert.equal(a.totals.voidCents, 7000);
  assert.equal(a.top15.find((c) => c.oneTime).name, P.ONE_TIME);
  assert.equal(a.pareto[a.pareto.length - 1].oneTime, true); // aggregate placed last
});

test('customer groups: card tags, own card endings and cardholder links are suggested; locations and store numbers are not', () => {
  const r = (customer, last4, cardholder, cents = 10000, status = 'Batched', card = 'VISA') => ({ day: 1, second: 0, line: 1, customer, oneTime: false, cents, card, status, last4, cardholder });
  assert.deepEqual(G.cardTagBase('Fig Deli OTO', new Set()).base, 'fig deli');
  assert.deepEqual(G.cardTagBase('Northwind OTO V2', new Set()).base, 'northwind');
  assert.deepEqual(G.cardTagBase('Saffron Temp', new Set()).base, 'saffron');
  assert.deepEqual(G.cardTagBase('Fig Deli 4242', new Set(['4242'])).base, 'fig deli');
  assert.deepEqual(G.cardTagBase('Harbour Grill 7018', new Set(['1234'])).base, 'harbour grill 7018'); // store number, not the card
  assert.equal(G.cardLast4('45207100XXX6592'), '6592');

  const rows = [
    r('Fig Deli', '1111', 'Ana Rivera', 90000), r('Fig Deli OTO', '2222', 'J. Okafor'), r('Fig Deli 4242', '4242', 'Fig Deli'),
    r('Cedar Grill', '3333', 'M. Chen', 50000), r('Northwind Group One Time Only', '5555', 'Cedar Grill'),
    r('Copper Bistro Midtown', '6666', 'S. Patel'), r('Copper Bistro Lakeshore', '7777', 'S. Patel'),       // two locations
    r('Harbour Grill 7018', '8888', 'Harbour Grill'), r('Harbour Grill 7061', '9999', 'Harbour Grill'),               // store numbers
    Object.assign(r('', '0000', 'Fig Deli'), { customer: P.ONE_TIME, oneTime: true }),        // manual charge by "Fig Deli"
    Object.assign(r('', '0001', ''), { customer: P.ONE_TIME, oneTime: true }),                // manual, no cardholder: never grouped
  ];
  const sug = G.suggestGroups(rows);
  assert.deepEqual(sug.map((s) => [s.name, s.members.slice().sort()]), [
    ['Fig Deli', [G.manualKey('Fig Deli'), 'Fig Deli', 'Fig Deli 4242', 'Fig Deli OTO']],
    ['Cedar Grill', ['Cedar Grill', 'Northwind Group One Time Only']],
  ]);
  assert.ok(sug[1].reasons.some((x) => /cardholder on “Northwind Group One Time Only” is “Cedar Grill”/.test(x)));

  // Applying groups: one customer, original label kept; retries now chain across the customer's labels.
  const mapping = { 'Fig Deli OTO': 'Fig Deli', 'Fig Deli 4242': 'Fig Deli' };
  const g = G.applyGroups([r('Fig Deli OTO', '2222', '', 5000, 'Failed'), r('Fig Deli 4242', '4242', '', 5000, 'Batched'), rows[10]], mapping);
  assert.deepEqual(g.map((x) => [x.customer, x.alias || null]), [['Fig Deli', 'Fig Deli OTO'], ['Fig Deli', 'Fig Deli 4242'], [P.ONE_TIME, null]]);
  assert.equal(M.retryChains(g).chains.length, 1);
});

test('manual charges: suggested by cardholder card tag, assigned by cardholder, never grouped on their own', () => {
  const r = (customer, cardholder, cents = 10000, status = 'Batched') => ({ day: 1, second: 0, line: 1, customer: customer || P.ONE_TIME, oneTime: !customer, cents, card: 'VISA', status, last4: '1234', cardholder });
  const rows = [r('Fig Deli', 'Ana Rivera', 50000), r('', 'Fig Deli Temp', 30000), r('', 'Fig Deli Temp', 12000, ''), r('', 'Walk-in Temp'), r('', 'Walk-in')];
  const sug = G.suggestGroups(rows);
  assert.deepEqual(sug.map((s) => [s.name, s.members.map(G.display)]), [['Fig Deli', ['Fig Deli', 'Manual charge · Fig Deli Temp']]]);
  const g = G.applyGroups(rows, { [G.manualKey('Fig Deli Temp')]: 'Fig Deli' });
  assert.deepEqual(g.map((x) => [x.customer, x.oneTime]), [['Fig Deli', false], ['Fig Deli', false], ['Fig Deli', false], [P.ONE_TIME, true], [P.ONE_TIME, true]]);
  const a = M.analyse(g, {});
  assert.equal(a.totals.oneTimeCharges, 2);
  assert.equal(a.top15[0].name, 'Fig Deli');
  assert.equal(a.top15[0].gross, 80000);
});

test('groups file round-trips through CSV, including commas and quotes', () => {
  const mapping = { 'Fig Deli OTO': 'Fig Deli', 'Smith, J "Temp"': 'Fig Deli', 'Cedar Grill': 'Cedar Grill', [G.manualKey('Fig Deli Temp, AMEX')]: 'Fig Deli' };
  assert.deepEqual(G.fromCSV(G.toCSV(mapping), P.parseCSV), mapping);
  assert.match(G.toCSV(mapping), /^Customer Number,Cardholder \(manual charges\),Group As\r\n/);
  assert.deepEqual(G.fromCSV('customer,group\nA OTO,A\n,\n', P.parseCSV), { 'A OTO': 'A' });
  assert.throws(() => G.fromCSV('name,amount\nA,1', P.parseCSV), /Customer Number.*Group As/);
});

test('the synthetic sample suggests exactly its two multi-card customers', () => {
  const { rows } = P.parseTransactions(fs.readFileSync(new URL('../sample-data/sample_transactions.csv', import.meta.url), 'utf8'));
  const want = G.fromCSV(fs.readFileSync(new URL('./fixtures/sample_customer_groups.csv', import.meta.url), 'utf8'), P.parseCSV);
  const got = {};
  for (const s of G.suggestGroups(rows)) for (const m of s.members) got[m] = s.name;
  assert.deepEqual(got, want);
});

test('timeframe profiles: what each comparison means for 3 weeks, 3 months, a year, 3 years', () => {
  assert.deepEqual([21, 45, 46, 90, 183, 184, 365, 395, 396, 1095].map((d) => M.timeframeOf(d).key),
    ['short', 'short', 'medium', 'medium', 'medium', 'long', 'long', 'long', 'multi', 'multi']);
  const d = (s) => P.parseDate(s).day;
  // 7-day tracking blocks are counted back from the last day, so each is complete.
  const weeks = M.trackingPeriods(d('06/10/2025'), d('01/11/2025'), 'week');
  assert.deepEqual(weeks.map((w) => [M.isoDate(w.start), M.isoDate(w.end)]),
    [['2025-10-12', '2025-10-18'], ['2025-10-19', '2025-10-25'], ['2025-10-26', '2025-11-01']]);
  assert.equal(M.trackingPeriods(d('06/01/2025'), d('28/11/2025'), 'month').length, 9); // Feb–Oct complete

  // Build a regular weekly customer and check each profile's comparison.
  const rows = (from, to) => {
    const out = [];
    for (let day = d(from); day <= d(to); day += 7) out.push({ day, second: 0, line: out.length, customer: 'A', oneTime: false, cents: 10000, card: 'VISA', status: 'Batched' });
    out.push({ day: d(to), second: 1, line: out.length, customer: 'B', oneTime: false, cents: 5000, card: 'VISA', status: 'Batched' });
    return out;
  };
  let a = M.analyse(rows('06/10/2025', '01/11/2025'), {});
  assert.equal(a.timeframe.key, 'short');
  assert.equal(a.deltas.label, 'Last 7 days vs previous 7 days');
  assert.equal(a.popLag, 7);                // daily bars: same weekday a week earlier
  assert.equal(a.acq.newKnown, false);      // too short to tell new from existing
  a = M.analyse(rows('02/06/2025', '30/08/2025'), {});
  assert.equal(a.timeframe.key, 'medium');
  assert.equal(a.deltas.label, 'Last 4 weeks vs previous 4 weeks');
  assert.equal(a.momentum.periodNoun, 'week');
  assert.equal(a.acq.newC.reduce((x, y) => x + y, 0), 1);  // B first seen after the 35-day settling-in
  a = M.analyse(rows('01/01/2025', '31/12/2025'), {});
  assert.equal(a.timeframe.key, 'long');
  assert.equal(a.deltas.kind, 'month');
  assert.equal(a.deltas.label, "Dec '25 vs Nov '25");
  assert.equal(a.yoy, null);
  a = M.analyse(rows('01/01/2023', '31/12/2025'), {});
  assert.equal(a.timeframe.key, 'multi');
  assert.equal(a.deltas.kind, 'yoy');
  assert.equal(a.deltas.label, "Dec '25 vs Dec '24");
  assert.equal(a.popLag, 12);                // monthly bars: same month a year earlier
  assert.equal(a.momentum.window.kind, 'yoy');
  assert.equal(a.momentum.trendFrom, "Jan '25"); // trend over the last 12 months
  assert.deepEqual(a.yoy.years.map((y) => y.year), [2023, 2024, 2025]);
  // A regular weekly customer is never stopped, late or flagged, at any timeframe.
  assert.deepEqual([a.cardStop.stopped.length, a.drifting.length, a.momentum.attention.length], [0, 0, 0]);
});

test('60+ days without a card payment: stopped paying by card, not slipping; breaks are skipped', () => {
  const d = (s) => P.parseDate(s).day;
  const from = d('05/01/2026'), to = from + 175;  // 176 days: weekly tracking
  const rows = [];
  const add = (customer, day, cents) => rows.push({ day, second: rows.length, line: rows.length, customer, oneTime: false, cents, card: 'VISA', status: 'Batched' });
  for (let day = from; day <= to; day += 7) add('Weekly', day, 10000);
  // Switched to EFT: weekly until 61 days before the end, then nothing.
  for (let day = from; day <= to - 61; day += 7) add('Switched', day, 20000);
  // Off card for 13 weeks in the middle (91 days between card payments), then back.
  for (let day = from; day <= to; day += 7) if (day < from + 35 || day > from + 112) add('Break', day, 15000);
  // Late but not stopped: weekly, then 30 days of silence.
  for (let day = from; day <= to - 30; day += 7) add('Late', day, 12000);
  rows.sort((x, y) => x.day - y.day || x.second - y.second);
  const a = M.analyse(rows, {});
  assert.equal(a.timeframe.key, 'medium');
  assert.equal(M.CARD_STOP_DAYS, 60);
  assert.deepEqual(a.cardStop.stopped.map((x) => x.name), ['Switched']);
  assert.equal(a.cardStop.stopped[0].since >= 60, true);
  assert.deepEqual(a.cardStop.back.map((x) => [x.name, x.days]), [['Break', 91]]);
  // The stopped customer is a record, not a declining trend or an attention item.
  assert.equal(a.momentum.slopes.some((x) => x.name === 'Switched'), false);
  assert.equal(a.momentum.attention.some((x) => x.name === 'Switched'), false);
  assert.equal(a.cadence.some((x) => x.name === 'Switched'), false);
  // Off-card weeks are skipped, so a steady customer who took a break is flat.
  const br = a.momentum.slopes.find((x) => x.name === 'Break');
  assert.equal(Math.abs(br.slope) < 1e-9, true);
  assert.equal(br.offCard > 0, true);
  assert.equal(a.cadence.find((x) => x.name === 'Break').avgGap, 7);   // the break is not part of the rhythm
  // Late (30 days, usual gap 7) is the list worth a call.
  assert.deepEqual(a.drifting.map((x) => x.name), ['Late']);
  // Too short to tell: 45 days can never show a 60-day silence.
  const b = M.analyse(rows.filter((r) => r.day >= to - 44), {});
  assert.equal(b.cardStop.known, false);
  assert.equal(b.cardStop.stopped.length, 0);
});

test('customer notes: lost, EFT, monthly, seasonal and sporadic customers are treated as the notes say', () => {
  const d = (s) => P.parseDate(s).day;
  const from = d('05/01/2026'), to = from + 175;  // 176 days, weekly tracking
  const rows = [];
  const add = (customer, day, cents) => rows.push({ day, second: rows.length, line: rows.length, customer, oneTime: false, cents, card: 'VISA', status: 'Batched' });
  for (const name of ['Weekly', 'Retired', 'On EFT', 'Monthly Late', 'Summer Only', 'Catering']) {
    const step = name === 'Monthly Late' ? 30 : 7;
    const end = name === 'Retired' ? to - 70 : name === 'On EFT' ? to - 20 : name === 'Monthly Late' ? to - 70 : name === 'Summer Only' ? to - 100 : name === 'Catering' ? to - 40 : to;
    for (let day = from; day <= end; day += step) add(name, day, 10000);
  }
  rows.sort((x, y) => x.day - y.day || x.second - y.second);
  const csv = [
    'Customer,Pays by,Cycle,Status,Since,Note',
    '"Retired","","","stopped ordering","2026-05","owner retired"',
    '"on eft","E-transfer","","","2026-06",""',        // name matching ignores case; e-transfer is an EFT alias
    '"Monthly Late","","30 day terms","","",""',
    '"Summer Only","","Seasonal","","",""',
    '"Catering","","sporadic","","","orders for events"',
    '"Nobody","","monthly","","",""',                   // not in the file: loaded, not applied
  ].join('\n');
  const { byKey, count } = N.fromCSV(csv, P.parseCSV);
  assert.equal(count, 6);
  assert.equal(byKey['on eft'].paysBy, 'EFT');
  assert.equal(byKey['monthly late'].cycle, 'monthly');
  assert.equal(byKey['retired'].since, d('01/05/2026'));
  assert.equal(N.fromCSV('Customer,Cycle\n"X","fortnightly"', P.parseCSV).byKey.x.cycle, 'every 14 days');
  assert.match(N.fromCSV('Customer,Cycle,Since\n"X","weekly","June 2026"', P.parseCSV).ignored[0], /Since "June 2026"/);
  assert.match(N.fromCSV('Customer,Cycle\n"X","whenever"', P.parseCSV).ignored[0], /Cycle "whenever" is not one of/);
  assert.equal(N.fromCSV(N.toCSV(byKey), P.parseCSV).count, 6);  // round-trips

  const plain = M.analyse(rows, {});
  const a = M.analyse(rows, { notes: byKey });
  assert.equal(a.notesApplied, 5);
  // Without notes the data alone says: Monthly Late, Retired and Summer Only stopped (70, 70 and 100 days); On EFT and Catering are late.
  assert.deepEqual(plain.cardStop.stopped.map((x) => x.name).sort(), ['Monthly Late', 'Retired', 'Summer Only']);
  assert.deepEqual(plain.drifting.map((x) => x.name).sort(), ['Catering', 'On EFT']);
  // With notes: Retired is lost (not stopped); On EFT is stopped now with the reason, 20 days in;
  // Monthly Late (70 days) is overdue, not stopped, until 3 cycles; Summer Only is off season; Catering has no rhythm.
  assert.deepEqual(a.cardStop.lost.map((x) => [x.name, x.status, x.sinceText]), [['Retired', 'stopped ordering', '2026-05']]);
  assert.deepEqual(a.cardStop.stopped.map((x) => [x.name, x.declared, x.why]), [['On EFT', true, 'pays by EFT since 2026-06']]);
  assert.deepEqual(a.cardStop.seasonal.map((x) => x.name), ['Summer Only']);
  assert.deepEqual(a.drifting.map((x) => [x.name, x.avgGap.toFixed(1), x.declared]), [['Monthly Late', '30.4', 'monthly']]);
  assert.equal(a.cardStop.stopped.find((x) => x.name === 'Monthly Late'), undefined);
  // Lists that need a rhythm or a baseline leave the noted customers out; the weekly customer is untouched.
  for (const list of [a.momentum.slopes, a.momentum.attention]) {
    assert.equal(list.some((x) => ['Retired', 'On EFT', 'Summer Only', 'Catering', 'Monthly Late'].includes(x.name)), false);
  }
  assert.equal(a.momentum.monthlySkipped, 1);     // monthly payers are only compared month to month
  assert.deepEqual(a.cadence.map((x) => x.name), ['Weekly', 'Monthly Late']);  // a declared cycle still has a rhythm to be late against
});

test('several exports combine into one: overlaps counted once, across layouts; gaps and mismatches reported', () => {
  const read = (n) => P.parseTransactions(fs.readFileSync(new URL('./fixtures/' + n, import.meta.url), 'utf8'), { fileName: n });
  const file = (n) => Object.assign(read(n), { name: n });
  const whole = P.parseTransactions(fs.readFileSync(new URL('../sample-data/sample_transactions.csv', import.meta.url), 'utf8'));
  // Given in the "wrong" order: files are sorted by their first day.
  const c = X.combine([file('chunk_c_apr_oct.csv'), file('chunk_b_jan_apr_newer_layout.csv'), file('chunk_a_nov_jan.csv')]);
  assert.deepEqual(c.files.map((f) => f.name), ['chunk_a_nov_jan.csv', 'chunk_b_jan_apr_newer_layout.csv', 'chunk_c_apr_oct.csv']);
  assert.equal(c.rows.length, whole.rows.length);                 // B's seconds and layout still match A and C to the minute
  assert.equal(c.files[0].duplicates, 0);
  assert.equal(c.files[1].duplicates > 0 && c.files[2].duplicates > 0, true);
  assert.equal(c.overlaps.length, 2);
  assert.equal(c.overlaps.every((o) => o.ok), true);
  assert.deepEqual(c.gaps, X.findGaps(whole.rows));
  // Same figures as the single file.
  const a1 = M.analyse(c.rows, {}), a2 = M.analyse(whole.rows, {});
  assert.deepEqual([a1.totals.gross, a1.totals.count, a1.totals.attempts, a1.retry.chains.length, a1.totals.voidCents],
    [a2.totals.gross, a2.totals.count, a2.totals.attempts, a2.retry.chains.length, a2.totals.voidCents]);
  // Rows remember which file they came from, for line references.
  assert.match(X.where(c.rows[0]), /^chunk_a_nov_jan\.csv line \d+$/);
  assert.equal(c.quality.parsed, whole.rows.length);               // rows used, each once
  assert.equal(c.quality.repeatedAcrossFiles, c.files.reduce((n, f) => n + f.rows, 0) - whole.rows.length);
  assert.equal(c.quality.totalDataRows - c.quality.parsed, 0);     // repeats are not rejected rows

  // A file loaded twice adds nothing.
  const twice = X.combine([file('chunk_a_nov_jan.csv'), file('chunk_a_nov_jan.csv')]);
  assert.equal(twice.rows.length, read('chunk_a_nov_jan.csv').rows.length);
  assert.equal(twice.files[1].kept, 0);

  // A missing middle chunk shows up as a gap.
  const holed = X.combine([file('chunk_a_nov_jan.csv'), file('chunk_c_apr_oct.csv')]);
  assert.equal(holed.gaps.some((g) => g.empty >= 80), true);

  // Genuine duplicates inside one file are kept; across files the larger count wins.
  const r = (day, customer, cents, status) => ({ day, second: 600, line: 0, customer, cents, card: 'VISA', status, oneTime: false });
  const fa = { name: 'a.csv', rows: [r(1, 'X', 100, 'Batched'), r(1, 'X', 100, 'Batched'), r(2, 'Y', 5, 'Batched')], quality: read('chunk_a_nov_jan.csv').quality };
  const fb = { name: 'b.csv', rows: [r(2, 'Y', 5, 'Batched'), r(1, 'X', 100, 'Batched'), r(3, 'Z', 7, 'Batched')].sort((p, q) => p.day - q.day), quality: fa.quality };
  const m = X.combine([fa, fb]);
  assert.equal(m.rows.length, 4);            // X twice (a.csv's count), Y once, Z once
  // Overlapping days that don't match are flagged, not silently doubled.
  const fc = { name: 'c.csv', rows: [r(1, 'Q', 1, 'Batched'), r(2, 'Q', 2, 'Batched')], quality: fa.quality };
  assert.equal(X.combine([fa, fc]).overlaps[0].ok, false);
});

test('a stretch with no data at all is unknown, not silence: no false breaks, stops or $0 months', () => {
  const d = (s) => P.parseDate(s).day;
  const from = d('06/01/2025'), to = from + 300;
  const holeFrom = d('02/06/2025'), holeTo = d('03/07/2025');  // June missing for every customer (an export not loaded)
  const rows = [];
  const add = (customer, day) => { if (day < holeFrom || day > holeTo) rows.push({ day, second: rows.length, line: rows.length, customer, oneTime: false, cents: 10000, card: 'VISA', status: 'Batched' }); };
  for (let day = from; day <= to; day += 3) add('Steady', day);        // pays every 3 days
  for (let day = from; day <= to; day += 7) add('Weekly', day);
  for (let day = from; day <= from + 130; day += 7) add('Stopped early', day);   // 170 calendar days silent, 130 known
  for (let day = from; day <= from + 140; day += 7) add('Just before', day);     // last paid 10 days before the hole
  for (let day = from + 196; day <= to; day += 7) add('Just before', day);       // ...and back after it
  rows.sort((x, y) => x.day - y.day || x.second - y.second);

  // The unknown stretch runs from the day after the last transaction to the day before the next one.
  const before = Math.max(...rows.filter((r) => r.day < holeFrom).map((r) => r.day));
  const after = Math.min(...rows.filter((r) => r.day > holeTo).map((r) => r.day));
  assert.deepEqual(M.missingStretches(rows), [{ from: before + 1, to: after - 1 }]);
  assert.deepEqual(X.findGaps(rows).map((g) => g.empty), [after - before - 1]);
  const a = M.analyse(rows, {});
  assert.equal(a.missingDays, after - before - 1);
  // The month that is mostly inside the hole has no data: not $0, not in the trend.
  const nd = a.buckets.filter((b) => b.noData).map((b) => M.isoDate(b.start));
  assert.deepEqual(nd, ['2025-06-01']);
  assert.equal(a.series.rolling.every((v, i) => !a.buckets[i].noData || v === null), true);
  assert.deepEqual(a.momentum.noData, ["Jun '25"]);
  // Weekly payers aren't "off card" for the hole, and their usual gap ignores it.
  assert.deepEqual(a.cardStop.back.map((x) => x.name), []);
  assert.equal(a.cadence.find((x) => x.name === 'Weekly').avgGap < 8, true);
  assert.equal(a.cadence.find((x) => x.name === 'Just before').avgGap < 8, true);
  // A customer silent for 170 calendar days (about 137 known) has stopped.
  assert.deepEqual(a.cardStop.stopped.map((x) => x.name), ['Stopped early']);
  // Without the hole logic the weekly customers would show a 40+ day break.
  const naive = M.analyse(rows, { missing: [] });
  assert.equal(naive.cadence.find((x) => x.name === 'Weekly').avgGap > a.cadence.find((x) => x.name === 'Weekly').avgGap, true);
});

test('notes files are read as clearly meant: typos, values in the wrong column, "semi-active", "21 days"', () => {
  const csv = [
    'Customer,Pays by,Cycle,Status,Since,Note',
    'A,Cheuqe,,,,',                                   // typo
    'B,card,,sporadic,,',                             // a cycle in the Status column
    'C,card,,spordaic,,',                             // ...misspelt
    'D,card,sporadic,Semi-active,,',                  // still a customer
    'E,card,,"new customer, on 21 days",,terms',      // a cycle in days, the rest kept as a note
    'F,unknown,,stopped ordering,2025,',              // "unknown" = blank; Since as a year
    'G,card,monthly,sporadic,,',                      // the Cycle column wins; the stray value is skipped
    'H,fixed,,,,',                                    // short words are never fuzzy-matched ("fixed" is not "mixed")
    'I,card,weekly,active,June,',                     // an unreadable Since is skipped, the rest kept
  ].join('\n');
  const r = N.fromCSV(csv, P.parseCSV);
  const k = r.byKey;
  assert.equal(k.a.paysBy, 'cheque');
  assert.equal(k.b.cycle, 'sporadic');
  assert.equal(k.c.cycle, 'sporadic');
  assert.deepEqual([k.d.status, k.d.cycle], [null, 'sporadic']);
  assert.deepEqual([k.e.cycle, k.e.cycleDays, k.e.note], ['every 21 days', 21, 'new customer · terms']);
  assert.deepEqual([k.f.paysBy, k.f.status, k.f.sinceText, M.isoDate(k.f.sinceEnd)], [null, 'stopped ordering', '2025', '2025-12-31']);
  assert.deepEqual([k.g.cycle, k.g.status], ['monthly', null]);
  assert.equal(k.h, undefined);
  assert.deepEqual([k.i.cycle, k.i.since], ['weekly', null]);
  assert.equal(r.interpreted.length, 6);
  assert.deepEqual(r.ignored.map((x) => x.split(':')[0]), ['line 8 (G)', 'line 9 (H)', 'line 10 (I)']);
  // What the dashboard saves reads back unchanged, with nothing to report.
  const back = N.fromCSV(N.toCSV(k), P.parseCSV);
  assert.deepEqual([back.count, back.interpreted.length, back.ignored.length], [r.count, 0, 0]);

  // A 21-day cycle replaces the measured gap and stops only after 3 missed cycles (63 days).
  const d = (s) => P.parseDate(s).day;
  const from = d('05/01/2026'), to = from + 175;
  const rows = [];
  for (let day = from; day <= to; day += 7) rows.push({ day, second: rows.length, line: rows.length, customer: 'Weekly', oneTime: false, cents: 100, card: 'VISA', status: 'Batched' });
  for (let day = to - 61; day >= from; day -= 21) rows.push({ day, second: rows.length, line: rows.length, customer: 'E', oneTime: false, cents: 100, card: 'VISA', status: 'Batched' });   // last paid 61 days before the end
  rows.sort((x, y) => x.day - y.day || x.second - y.second);
  const a = M.analyse(rows, { notes: k });
  assert.equal(a.cadence.find((x) => x.name === 'E').avgGap, 21);
  assert.equal(a.cardStop.stopped.some((x) => x.name === 'E'), false);   // 61+ days silent, but under 63
  assert.equal(M.analyse(rows, {}).cardStop.stopped.some((x) => x.name === 'E'), true);
  // A lost customer who paid by card after the end of their Since period is flagged.
  const lostRows = rows.concat([{ day: d('20/01/2026'), second: 999, line: 999, customer: 'F', oneTime: false, cents: 100, card: 'VISA', status: 'Batched' }]).sort((x, y) => x.day - y.day || x.second - y.second);
  assert.equal(M.isoDate(M.analyse(lostRows, { notes: k }).cardStop.lost.find((x) => x.name === 'F').paidAfter), '2026-01-20');
});

test('files saved by Excel on Windows (Windows-1252) read the same as UTF-8 ones', () => {
  const body = (e) => [...'Customer Number,Cardholder (manual charges),Group As\n"Cobalt Caf'].map((c) => c.charCodeAt(0)).concat(e, [...'","","Cobalt Group"\n'].map((c) => c.charCodeAt(0)));
  const utf8 = Uint8Array.from(body([0xc3, 0xa9]));      // é in UTF-8
  const cp1252 = Uint8Array.from(body([0xe9]));          // é as Excel's plain "CSV" writes it on Windows
  const a = P.decodeText(utf8), b = P.decodeText(cp1252);
  assert.deepEqual([a.encoding, b.encoding], ['UTF-8', 'Windows-1252']);
  assert.equal(a.text, b.text);
  // Groups match export names exactly, so the accent must survive.
  assert.deepEqual(G.fromCSV(b.text, P.parseCSV), { 'Cobalt Café': 'Cobalt Group' });
  // Decoding as UTF-8 regardless would have broken the match.
  assert.equal(Object.keys(G.fromCSV(new TextDecoder('utf-8').decode(cp1252), P.parseCSV))[0] === 'Cobalt Café', false);
  // A UTF-8 byte-order mark (Excel's "CSV UTF-8") is fine too.
  assert.equal(P.decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8])).encoding, 'UTF-8');
});
