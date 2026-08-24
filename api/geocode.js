import { setCors, handleOptions, requireApiKey, fetchGoogle } from './_lib/googleFetch.js';

const GEOCODE_URL = 'https://maps.googleapis.com/maps/api/geocode/json';

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  setCors(res);

  const { address } = req.query;
  if (!address || !address.trim()) {
    res.status(400).json({ error: 'Expected an address query param' });
    return;
  }

  try {
    const apiKey = requireApiKey();
    const data = await fetchGoogle(GEOCODE_URL, { address, key: apiKey });
    res.status(200).json(data);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
}
