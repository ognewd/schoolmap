// Pure trip-planning logic, shared between the browser app and the test suite.
// No network calls happen here directly — a `fetchDirections(origin, dest, mode)`
// function is injected so this module can be tested against fixtures.

export const WALK_TO_BIKE_THRESHOLD_METERS = 400;

/**
 * @param {{lat:number,lng:number}} origin
 * @param {{lat:number,lng:number}} destination
 * @param {(origin, destination, mode: 'transit'|'bicycling') => Promise<GoogleDirectionsResponse>} fetchDirections
 * @returns {Promise<{mode: 'bike-full'|'transit'|'transit+bike', seconds: number, bikeSegments: number}>}
 */
export async function getTripPlan(origin, destination, fetchDirections) {
  const transitResp = await fetchDirections(origin, destination, 'transit');

  if (transitResp.status !== 'OK' || !transitResp.routes || transitResp.routes.length === 0) {
    const bikeResp = await fetchDirections(origin, destination, 'bicycling');
    if (bikeResp.status !== 'OK' || !bikeResp.routes || bikeResp.routes.length === 0) {
      return { mode: 'unreachable', seconds: null, bikeSegments: 0 };
    }
    const seconds = sumLegDurations(bikeResp.routes[0]);
    return { mode: 'bike-full', seconds, bikeSegments: 1 };
  }

  const leg = transitResp.routes[0].legs[0];
  let totalSeconds = 0;
  let bikeSegments = 0;

  for (const step of leg.steps) {
    if (step.travel_mode === 'WALKING' && step.distance.value > WALK_TO_BIKE_THRESHOLD_METERS) {
      const bikeResp = await fetchDirections(
        toLatLng(step.start_location),
        toLatLng(step.end_location),
        'bicycling'
      );
      if (bikeResp.status === 'OK' && bikeResp.routes && bikeResp.routes.length > 0) {
        totalSeconds += sumLegDurations(bikeResp.routes[0]);
        bikeSegments += 1;
      } else {
        // Bike routing failed for this segment — fall back to the original walking time
        // rather than dropping the segment entirely.
        totalSeconds += step.duration.value;
      }
    } else {
      totalSeconds += step.duration.value;
    }
  }

  return {
    mode: bikeSegments > 0 ? 'transit+bike' : 'transit',
    seconds: totalSeconds,
    bikeSegments,
  };
}

function sumLegDurations(route) {
  return route.legs.reduce((sum, leg) => sum + leg.duration.value, 0);
}

function toLatLng(location) {
  return { lat: location.lat, lng: location.lng };
}

/** Next weekday (Mon-Fri) at 08:00 in the given IANA timezone, as a Unix timestamp (seconds). */
export function nextWeekdayMorning(timeZone = 'Europe/Copenhagen', now = new Date()) {
  const parts = getZonedParts(now, timeZone);
  let daysToAdd = 0;
  let dow = parts.weekday; // 0=Sun..6=Sat
  const pastEightAM = parts.hour >= 8;

  if (dow === 0) daysToAdd = 1; // Sunday -> Monday
  else if (dow === 6) daysToAdd = 2; // Saturday -> Monday
  else if (pastEightAM) {
    // Weekday but already past 8am — roll to the next weekday.
    daysToAdd = dow === 5 ? 3 : 1;
  }

  const targetUtcMidnight = Date.UTC(parts.year, parts.month - 1, parts.day + daysToAdd, 0, 0, 0);
  // parts.utcOffsetMinutes is the offset of `now` at `timeZone`; DST edge cases within the
  // few added days are acceptable for an 08:00 commute estimate.
  return Math.floor((targetUtcMidnight - parts.utcOffsetMinutes * 60_000 + 8 * 60 * 60_000) / 1000);
}

function getZonedParts(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const map = {};
  for (const part of dtf.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    map.hour === '24' ? 0 : Number(map.hour),
    Number(map.minute),
    Number(map.second)
  );
  const utcOffsetMinutes = Math.round((asUtc - date.getTime()) / 60_000);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: map.hour === '24' ? 0 : Number(map.hour),
    weekday: weekdayMap[map.weekday],
    utcOffsetMinutes,
  };
}
