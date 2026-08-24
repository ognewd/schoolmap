import { setCors, handleOptions, requireApiKey, fetchGoogle } from './_lib/googleFetch.js';
import { nextWeekdayMorning } from '../docs/trip-logic.js';

const DIRECTIONS_URL = 'https://maps.googleapis.com/maps/api/directions/json';
const ALLOWED_MODES = new Set(['transit', 'bicycling']);

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  setCors(res);

  const { originLat, originLng, destLat, destLng, mode } = req.query;

  if (!originLat || !originLng || !destLat || !destLng || !ALLOWED_MODES.has(mode)) {
    res.status(400).json({ error: 'Expected originLat, originLng, destLat, destLng and mode=transit|bicycling' });
    return;
  }

  try {
    const apiKey = requireApiKey();
    const params = {
      origin: `${originLat},${originLng}`,
      destination: `${destLat},${destLng}`,
      mode,
      key: apiKey,
    };
    if (mode === 'transit') {
      params.departure_time = nextWeekdayMorning();
    }
    const data = await fetchGoogle(DIRECTIONS_URL, params);
    res.status(200).json(data);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
}
