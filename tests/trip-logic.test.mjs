import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getTripPlan, nextWeekdayMorning } from '../docs/trip-logic.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadFixture(name) {
  return JSON.parse(readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
}

const ORIGIN = { lat: 55.6, lng: 12.4 };
const DEST = { lat: 55.68, lng: 12.57 };

test('plain transit route with no walking segment over 400m stays "transit"', async () => {
  const transitFixture = loadFixture('transit-no-long-walk.json');
  let bikeCalls = 0;

  const fetchDirections = async (_o, _d, mode) => {
    if (mode === 'transit') return transitFixture;
    bikeCalls += 1;
    throw new Error('should not request bicycling for this route');
  };

  const plan = await getTripPlan(ORIGIN, DEST, fetchDirections);

  assert.equal(plan.mode, 'transit');
  assert.equal(plan.bikeSegments, 0);
  assert.equal(bikeCalls, 0);
  // 180 (walk) + 1200 (transit) + 420 (walk) = 1800
  assert.equal(plan.seconds, 1800);
});

test('a >400m walking leg inside a transit route is replaced by a bike segment', async () => {
  const transitFixture = loadFixture('transit-long-walk.json');
  const bikeFixture = loadFixture('bike-segment.json');
  const calls = [];

  const fetchDirections = async (origin, destination, mode) => {
    calls.push({ origin, destination, mode });
    if (mode === 'transit') return transitFixture;
    return bikeFixture;
  };

  const plan = await getTripPlan(ORIGIN, DEST, fetchDirections);

  assert.equal(plan.mode, 'transit+bike');
  assert.equal(plan.bikeSegments, 1);
  // bike segment (240) replaces the 700s walk, + 1500 transit + 300 short walk = 2040
  assert.equal(plan.seconds, 240 + 1500 + 300);

  const bikeCall = calls.find((c) => c.mode === 'bicycling');
  assert.deepEqual(bikeCall.origin, { lat: 55.6, lng: 12.4 });
  assert.deepEqual(bikeCall.destination, { lat: 55.605, lng: 12.405 });
});

test('no transit route at all falls back to biking the whole trip', async () => {
  const zeroResults = loadFixture('zero-results.json');
  const bikeFullFixture = loadFixture('bike-full.json');

  const fetchDirections = async (_o, _d, mode) => {
    if (mode === 'transit') return zeroResults;
    return bikeFullFixture;
  };

  const plan = await getTripPlan(ORIGIN, DEST, fetchDirections);

  assert.equal(plan.mode, 'bike-full');
  assert.equal(plan.bikeSegments, 1);
  assert.equal(plan.seconds, 1100);
});

test('no transit and no bike route reports unreachable instead of throwing', async () => {
  const zeroResults = loadFixture('zero-results.json');

  const fetchDirections = async () => zeroResults;

  const plan = await getTripPlan(ORIGIN, DEST, fetchDirections);

  assert.equal(plan.mode, 'unreachable');
  assert.equal(plan.seconds, null);
});

test('a failed bike-segment lookup falls back to the original walking time', async () => {
  const transitFixture = loadFixture('transit-long-walk.json');
  const failedBike = { status: 'ZERO_RESULTS', routes: [] };

  const fetchDirections = async (_o, _d, mode) => {
    if (mode === 'transit') return transitFixture;
    return failedBike;
  };

  const plan = await getTripPlan(ORIGIN, DEST, fetchDirections);

  assert.equal(plan.mode, 'transit'); // bikeSegments stayed 0 since the bike lookup failed
  // original walk (700) + transit (1500) + short walk (300) = 2500
  assert.equal(plan.seconds, 2500);
});

test('nextWeekdayMorning rolls Saturday/Sunday to Monday 08:00 Copenhagen time', () => {
  // Saturday 2026-08-22 12:00 UTC -> Monday 2026-08-24 08:00 Europe/Copenhagen (UTC+2 in August)
  const saturdayNoon = new Date('2026-08-22T12:00:00Z');
  const ts = nextWeekdayMorning('Europe/Copenhagen', saturdayNoon);
  const asDate = new Date(ts * 1000);

  assert.equal(asDate.toISOString(), '2026-08-24T06:00:00.000Z'); // 08:00 CEST = 06:00 UTC
});

test('nextWeekdayMorning keeps a weekday morning before 08:00 on the same day', () => {
  // Wednesday 2026-08-19 05:00 UTC = 07:00 CEST, still before 08:00 local.
  const earlyWednesday = new Date('2026-08-19T05:00:00Z');
  const ts = nextWeekdayMorning('Europe/Copenhagen', earlyWednesday);
  const asDate = new Date(ts * 1000);

  assert.equal(asDate.toISOString(), '2026-08-19T06:00:00.000Z');
});
