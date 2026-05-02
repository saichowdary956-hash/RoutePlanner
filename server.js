const express = require('express');
const path = require('path');
const fs = require('fs');
const fetch = require('node-fetch');

const app = express();
app.use(express.json());
app.use(require('cors')());

// Load cities JSON once
const citiesPath = path.join(__dirname, 'usStatesCities.json');
let cities = [];
try {
  const raw = fs.readFileSync(citiesPath, 'utf8');
  cities = JSON.parse(raw);
  console.log(`Loaded ${cities.length} city entries from usStatesCities.json`);
} catch (err) {
  console.warn('Could not load usStatesCities.json:', err.message);
  cities = [];
}

// Helper: find first city entry by state_id + city name (exact match), fallback by state only
function findCityCoords(stateId, cityName) {
  if (!stateId || !cityName) return null;
  const exact = cities.find(c => c.state_id === stateId && c.city === cityName);
  if (exact) return { lat: exact.lat, lng: exact.lng };
  const byState = cities.find(c => c.state_id === stateId);
  if (byState) return { lat: byState.lat, lng: byState.lng };
  return null;
}

// Convert provider geometry [lng,lat]... to {lat,lng} array
function convertCoordsArray(coords) {
  return coords.map(c => ({ lat: +c[1], lng: +c[0] }));
}

async function fetchRouteFromMapbox(points, token) {
  // Mapbox expects lng,lat pairs separated by semicolons
  const coordsStr = points.map(p => `${p.lng},${p.lat}`).join(';');
  const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${coordsStr}?geometries=geojson&overview=full&access_token=${token}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Mapbox error ${resp.status}`);
  const j = await resp.json();
  const coords = j?.routes?.[0]?.geometry?.coordinates;
  if (!coords) throw new Error('Mapbox returned no geometry');
  return convertCoordsArray(coords);
}

async function fetchRouteFromORS(points, apiKey) {
  const coords = points.map(p => [p.lng, p.lat]);
  const url = 'https://api.openrouteservice.org/v2/directions/driving-car/geojson';
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': apiKey
    },
    body: JSON.stringify({ coordinates: coords, instructions: false })
  });
  if (!resp.ok) throw new Error(`ORS error ${resp.status}`);
  const j = await resp.json();
  const coordsOut = j?.features?.[0]?.geometry?.coordinates;
  if (!coordsOut) throw new Error('ORS returned no geometry');
  return convertCoordsArray(coordsOut);
}

// Serve static files
app.use(express.static(path.join(__dirname)));

// Planning categories (kept in sync with client)
const planningCategories = [
  { category: "Weather", conditions: ["Sunny", "Low Sun", "Cloudy", "Rain", "Fog", "Snow"] },
  { category: "Road Type", conditions: ["City", "Country", "Highway", "Construction", "Tunnel"] },
  { category: "Lighting", conditions: ["Day", "Dawn", "Lit Night", "Dark Night"] },
  { category: "Traffic", conditions: ["Flow", "Jam"] },
  { category: "Speed", conditions: ["3–18 mph", "18–37 mph", "37–55 mph", "55–80 mph", "80–155 mph"] }
];

app.post('/api/route-plan', async (req, res) => {
  try {
    const { state, city, hours } = req.body || {};
    const plannedMinutes = Math.max(1, Math.round((Number(hours) || 1) * 60));

    // Find city coords from JSON if possible
    const coords = findCityCoords(state, city) || { lat: 39.8283, lng: -98.5795 }; // US center fallback

    // Synthetic anchor points around the city for routing
    const baseLat = Number(coords.lat) || 39.8283;
    const baseLng = Number(coords.lng) || -98.5795;
    const offsets = [
      [0, 0],
      [0.02, 0.01],
      [-0.01, 0.03],
      [-0.02, -0.01],
      [0.01, -0.03]
    ];
    const points = offsets.map(off => ({ lat: +(baseLat + off[0]).toFixed(6), lng: +(baseLng + off[1]).toFixed(6) }));

    // Try routing provider if configured
    let route = null;
    const provider = process.env.ROUTING_PROVIDER || '';
    try {
      if (provider.toLowerCase() === 'mapbox' && process.env.MAPBOX_TOKEN) {
        route = await fetchRouteFromMapbox(points, process.env.MAPBOX_TOKEN);
        console.log('Route from Mapbox used.');
      } else if (provider.toLowerCase() === 'ors' && process.env.ORS_API_KEY) {
        route = await fetchRouteFromORS(points, process.env.ORS_API_KEY);
        console.log('Route from OpenRouteService used.');
      }
    } catch (err) {
      console.warn('Routing provider failed, falling back to synthetic route:', err.message);
      route = null;
    }

    // Fallback: use synthetic points if no provider route
    if (!route) {
      route = points;
    }

    // Build planning table: distribute total minutes evenly across all conditions
    const allConditions = planningCategories.flatMap(pc => pc.conditions.map(cond => ({ category: pc.category, condition: cond })));
    const perCond = Math.floor(plannedMinutes / allConditions.length);
    const remainder = plannedMinutes - perCond * allConditions.length;

    const planningTable = allConditions.map((c, i) => {
      return {
        category: c.category,
        condition: c.condition,
        planned: perCond + (i < remainder ? 1 : 0),
        achieved: 0,
        remaining: perCond + (i < remainder ? 1 : 0)
      };
    });

    planningTable.push({ category: "TOTAL", planned: plannedMinutes, achieved: 0, remaining: plannedMinutes });

    res.json({ route, planningTable });
  } catch (err) {
    console.error('Error in /api/route-plan:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Server running at http://localhost:${port}`));