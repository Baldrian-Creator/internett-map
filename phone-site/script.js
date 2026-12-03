
const globeElement = document.getElementById("globeViz");
const fromInput = document.getElementById("fromCity");
const toInput = document.getElementById("toCity");
const routeButton = document.getElementById("routeButton");
const routeStatus = document.getElementById("routeStatus");

const globe = Globe()(globeElement)
  .backgroundColor("#ffffff")
  .globeImageUrl(
    "https://supermap.world/rails/active_storage/representations/proxy/eyJfcmFpbHMiOnsibWVzc2FnZSI6IkJBaHBBdHNsIiwiZXhwIjpudWxsLCJwdXIiOiJibG9iX2lkIn19--d95f6cfd14214bd2c0abad258d91b430b62bb225/eyJfcmFpbHMiOnsibWVzc2FnZSI6IkJBaDdCem9MWm05eWJXRjBTU0lJY0c1bkJqb0dSVlE2RW5KbGMybDZaVjkwYjE5bWFYUmJCMmtDQUFWcEFnQUYiLCJleHAiOm51bGwsInB1ciI6InZhcmlhdGlvbiJ9fQ%3D%3D--7042eeba22d695f34a42d765afcf003502580421/765533.png"
  )
  .showAtmosphere(true)
  .atmosphereColor("#70cfff")
  .atmosphereAltitude(0.18)
  .width(window.innerWidth)
  .height(window.innerHeight);

const CABLE_ROUTES_URL =
  "https://raw.githubusercontent.com/JesseCallahanBryant/undersea-cables/main/data/cable_routes.csv";

const LANDING_ASSOC_URL =
  "https://raw.githubusercontent.com/JesseCallahanBryant/undersea-cables/main/data/landing_points.csv";

const LANDING_URL =
  "https://raw.githubusercontent.com/JesseCallahanBryant/undersea-cables/main/data/landing-point-geo.json";

let cablePaths = [];
let cableSegments = [];
let landingPoints = [];
let cableLandings = new Map();
let videoAnimationTimer = null;
let lastRoadRequestAt = 0;

const cityCache = new Map();
const roadRouteCache = new Map();

const toRad = d => d * Math.PI / 180;

// Coordinates are [latitude, longitude].
function distanceKm(a, b) {
  const lat1 = a[0] * toRad(1);
  const lon1 = a[1] * toRad(1);
  const lat2 = b[0] * toRad(1);
  const lon2 = b[1] * toRad(1);

  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) *
    Math.sin(dLon / 2) ** 2;

  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function normalizeCountry(country) {
  let value = String(country || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

  const aliases = {
    southkorea: "korea",
    republicofkorea: "korea",
    korearepublicof: "korea",
    unitedkingdom: "uk",
    greatbritain: "uk",
    uk: "uk",
    unitedstates: "usa",
    unitedstatesofamerica: "usa",
    usa: "usa"
  };

  return aliases[value] || value;
}

// CSV parser that handles quoted fields and commas in names.
function parseCSV(text) {
  const records = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }

      continue;
    }

    if (ch === '"' && field.length === 0) {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      records.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }

  if (field.length || row.length) {
    row.push(field);
    records.push(row);
  }

  const headers = (records.shift() || []).map(
    header => header.trim()
  );

  return records
    .filter(record => record.some(value => value.trim() !== ""))
    .map(record => {
      const result = {};

      headers.forEach((header, index) => {
        result[header] = (record[index] || "").trim();
      });

      return result;
    });
}

function appendCoords(target, points) {
  points.forEach(point => {
    const last = target[target.length - 1];

    if (!last || distanceKm(last, point) > 0.05) {
      target.push(point);
    }
  });
}

// Find a city and its country.
async function findCity(name) {
  const key = name.trim().toLowerCase();

  if (cityCache.has(key)) {
    return cityCache.get(key);
  }

  const url = new URL(
    "https://nominatim.openstreetmap.org/search"
  );

  url.searchParams.set("q", name);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "1");

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error("Could not look up the location.");
  }

  const results = await response.json();

  if (!results.length) {
    throw new Error(
      `Could not find "${name}". Try entering the city and country.`
    );
  }

  const city = {
    name: results[0].display_name.split(",")[0],
    lat: Number(results[0].lat),
    lng: Number(results[0].lon),
    country: results[0].address?.country || ""
  };

  cityCache.set(key, city);
  return city;
}

// Load route geometry, cable-to-landing-point relationships,
// and the coordinates of each landing point.
async function loadCables() {
  if (cableSegments.length) return;

  const [routesResponse, associationsResponse, landingResponse] =
    await Promise.all([
      fetch(CABLE_ROUTES_URL),
      fetch(LANDING_ASSOC_URL),
      fetch(LANDING_URL)
    ]);

  if (!routesResponse.ok) {
    throw new Error("Could not load cable route data.");
  }

  if (!associationsResponse.ok) {
    throw new Error("Could not load cable landing associations.");
  }

  if (!landingResponse.ok) {
    throw new Error("Could not load landing point locations.");
  }

  const [routesText, associationsText, landingGeo] =
    await Promise.all([
      routesResponse.text(),
      associationsResponse.text(),
      landingResponse.json()
    ]);

  const routeRows = parseCSV(routesText);
  const associationRows = parseCSV(associationsText);

  const countryByLandingId = new Map();
  cableLandings = new Map();

  associationRows.forEach(row => {
    const cableId = row.cable_id;
    const landingId = row.landing_point_id;

    if (!cableId || !landingId) return;

    if (!cableLandings.has(cableId)) {
      cableLandings.set(cableId, new Set());
    }

    cableLandings.get(cableId).add(landingId);

    if (!countryByLandingId.has(landingId)) {
      countryByLandingId.set(landingId, row.country || "");
    }
  });

  const landingById = new Map();

  landingGeo.features
    .filter(feature => feature.geometry?.type === "Point")
    .forEach(feature => {
      const [lng, lat] = feature.geometry.coordinates;
      const props = feature.properties || {};
      const id = props.id;

      if (!id) return;

      landingById.set(id, {
        id,
        name: props.name || "Cable landing point",
        lat,
        lng,
        country: countryByLandingId.get(id) || ""
      });
    });

  landingPoints = [...landingById.values()];
  window.cableLandingPoints = landingPoints;

  // Group route vertices by cable and segment.
  const groups = new Map();

  routeRows.forEach(row => {
    const cableId = row.cable_id;
    const segmentId = row.segment_id;

    const longitude = Number(row.longitude);
    const latitude = Number(row.latitude);
    const order = Number(row.point_order);

    if (
      !cableId ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(order)
    ) {
      return;
    }

    const key = `${cableId}::${segmentId}`;

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        cableId,
        cableName: row.cable_name || cableId,
        segmentId,
        rows: []
      });
    }

    groups.get(key).rows.push({
      order,
      point: [latitude, longitude]
    });
  });

  cableSegments = [];
  cablePaths = [];

  groups.forEach(group => {
    group.rows.sort((a, b) => a.order - b.order);

    const coords = group.rows.map(row => row.point);

    if (coords.length < 2) return;

    const segment = {
      key: group.key,
      cableId: group.cableId,
      name: group.cableName,
      segmentId: group.segmentId,
      coords,
      start: coords[0],
      end: coords[coords.length - 1]
    };

    cableSegments.push(segment);

    cablePaths.push({
      name: segment.name,
      type: "cable",
      coords: segment.coords
    });
  });
}

// Show the full cable map in cyan.
function showCableNetwork() {
  globe
    .pathsData(cablePaths)
    .pathPoints(d => d.coords)
    .pathPointLat(p => p[0])
    .pathPointLng(p => p[1])
    .pathColor(() => "#087c99")
    .pathStroke(0.25)
    .pathResolution(3);
}

// A small binary heap keeps Dijkstra efficient for larger graphs.
class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(item) {
    this.items.push(item);
    let index = this.items.length - 1;

    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);

      if (
        this.items[parent].distance <=
        this.items[index].distance
      ) {
        break;
      }

      [this.items[parent], this.items[index]] =
        [this.items[index], this.items[parent]];

      index = parent;
    }
  }

  pop() {
    if (!this.items.length) return null;

    const root = this.items[0];
    const last = this.items.pop();

    if (this.items.length && last) {
      this.items[0] = last;
      let index = 0;

      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;

        if (
          left < this.items.length &&
          this.items[left].distance <
            this.items[smallest].distance
        ) {
          smallest = left;
        }

        if (
          right < this.items.length &&
          this.items[right].distance <
            this.items[smallest].distance
        ) {
          smallest = right;
        }

        if (smallest === index) break;

        [this.items[index], this.items[smallest]] =
          [this.items[smallest], this.items[index]];

        index = smallest;
      }
    }

    return root;
  }
}

// Construct a graph from real cable-to-landing-point relationships.
// Route lines are split at nearby associated landing points so
// the route can enter and leave the cable system there.
function buildGraph(from, to) {
  const graph = {
    nodes: new Map(),
    edges: []
  };

  const segmentsByCable = new Map();

  cableSegments.forEach(segment => {
    if (!segmentsByCable.has(segment.cableId)) {
      segmentsByCable.set(segment.cableId, []);
    }

    segmentsByCable.get(segment.cableId).push(segment);
  });

  function addNode(node) {
    graph.nodes.set(node.id, node);
  }

  function addEdge(edge) {
    graph.edges.push(edge);
  }

  // Landing station nodes.
  landingPoints.forEach(landing => {
    addNode({
      id: `lp:${landing.id}`,
      point: [landing.lat, landing.lng],
      kind: "landing",
      landingPoint: landing,
      country: landing.country
    });
  });

  // Route points are created at both ends of each cable segment
  // and at route vertices nearest to stations associated with it.
  const anchorsBySegment = new Map();
  const matches = [];

  cableSegments.forEach(segment => {
    anchorsBySegment.set(
      segment.key,
      new Set([0, segment.coords.length - 1])
    );
  });

  const maximumLandingSnapKm = 100;

  for (const [cableId, landingIds] of cableLandings.entries()) {
    const associatedSegments = segmentsByCable.get(cableId) || [];

    if (!associatedSegments.length) continue;

    for (const landingId of landingIds) {
      const landing = landingPoints.find(
        item => item.id === landingId
      );

      if (!landing) continue;

      const stationPoint = [landing.lat, landing.lng];
      let best = null;

      for (const segment of associatedSegments) {
        for (let index = 0; index < segment.coords.length; index++) {
          const d = distanceKm(
            stationPoint,
            segment.coords[index]
          );

          if (!best || d < best.distance) {
            best = {
              segment,
              index,
              distance: d
            };
          }
        }
      }

      if (!best || best.distance > maximumLandingSnapKm) {
        continue;
      }

      anchorsBySegment.get(best.segment.key).add(best.index);

      matches.push({
        landingId,
        segmentKey: best.segment.key,
        index: best.index,
        distance: best.distance
      });
    }
  }

  const routeNodeIds = new Map();
  const endpointsByCable = new Map();

  function routeNodeId(segment, index) {
    return `route:${segment.key}:${index}`;
  }

  cableSegments.forEach(segment => {
    const indices = [...anchorsBySegment.get(segment.key)].sort(
      (a, b) => a - b
    );

    const idsByIndex = new Map();

    indices.forEach(index => {
      const id = routeNodeId(segment, index);

      idsByIndex.set(index, id);

      addNode({
        id,
        point: segment.coords[index],
        kind: "routePoint",
        cableId: segment.cableId,
        segmentKey: segment.key,
        segmentIndex: index
      });
    });

    routeNodeIds.set(segment.key, idsByIndex);

    if (!endpointsByCable.has(segment.cableId)) {
      endpointsByCable.set(segment.cableId, []);
    }

    endpointsByCable.get(segment.cableId).push(
      {
        id: idsByIndex.get(0),
        point: segment.coords[0],
        segmentKey: segment.key
      },
      {
        id: idsByIndex.get(segment.coords.length - 1),
        point: segment.coords[segment.coords.length - 1],
        segmentKey: segment.key
      }
    );

    // Each edge uses the actual coordinates from its cable segment.
    for (let i = 1; i < indices.length; i++) {
      const startIndex = indices[i - 1];
      const endIndex = indices[i];

      const coords = segment.coords.slice(
        startIndex,
        endIndex + 1
      );

      let length = 0;

      for (let j = 1; j < coords.length; j++) {
        length += distanceKm(coords[j - 1], coords[j]);
      }

      addEdge({
        from: idsByIndex.get(startIndex),
        to: idsByIndex.get(endIndex),
        weight: Math.max(length, 0.1),
        type: "cable",
        coords
      });
    }
  });

  // Attach each landing point only to route vertices on a cable
  // system that explicitly lists that landing point.
  matches.forEach(match => {
    const landing = landingPoints.find(
      item => item.id === match.landingId
    );

    const segment = cableSegments.find(
      item => item.key === match.segmentKey
    );

    if (!landing || !segment) return;

    const routeId =
      routeNodeIds.get(segment.key)?.get(match.index);

    if (!routeId) return;

    const landingNodeId = `lp:${landing.id}`;
    const landingCoord = [landing.lat, landing.lng];
    const routeCoord = graph.nodes.get(routeId).point;

    addEdge({
      from: landingNodeId,
      to: routeId,
      weight: match.distance + 20,
      type: "shoreLink",
      coords: [landingCoord, routeCoord]
    });
  });

  // Connect nearby ends of route segments belonging to the SAME
  // cable system. Never join different systems simply by proximity.
  for (const endpoints of endpointsByCable.values()) {
    const seen = new Set();

    for (let i = 0; i < endpoints.length; i++) {
      for (let j = i + 1; j < endpoints.length; j++) {
        const a = endpoints[i];
        const b = endpoints[j];

        if (a.segmentKey === b.segmentKey) continue;

        const d = distanceKm(a.point, b.point);

        if (d > 12) continue;

        const key = [a.id, b.id].sort().join("|");
        if (seen.has(key)) continue;
        seen.add(key);

        addEdge({
          from: a.id,
          to: b.id,
          weight: d + 10,
          type: "cableJoin",
          coords: [a.point, b.point]
        });
      }
    }
  }

  // Possible terrestrial transfers are considered only between
  // landing points in the same country. Every selected road link
  // must subsequently pass the OSRM route check.
  const countryGroups = new Map();

  landingPoints.forEach(landing => {
    const country = normalizeCountry(landing.country);

    if (!country) return;

    if (!countryGroups.has(country)) {
      countryGroups.set(country, []);
    }

    countryGroups.get(country).push(landing);
  });

  const landNeighbours = new Map();

  for (const group of countryGroups.values()) {
    group.forEach(landing => {
      landNeighbours.set(landing.id, []);
    });

    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];

        const d = distanceKm(
          [a.lat, a.lng],
          [b.lat, b.lng]
        );

        if (d < 3 || d > 250) continue;

        landNeighbours.get(a.id).push({
          landing: b,
          distance: d
        });

        landNeighbours.get(b.id).push({
          landing: a,
          distance: d
        });
      }
    }
  }

  const landEdgeKeys = new Set();

  for (const landing of landingPoints) {
    const choices = landNeighbours.get(landing.id) || [];

    choices.sort((a, b) => a.distance - b.distance);

    // A few nearest neighbours avoid creating a nearly complete graph.
    choices.slice(0, 3).forEach(choice => {
      const ids = [landing.id, choice.landing.id].sort();
      const key = ids.join("|");

      if (landEdgeKeys.has(key)) return;
      landEdgeKeys.add(key);

      addEdge({
        from: `lp:${ids[0]}`,
        to: `lp:${ids[1]}`,
        weight: choice.distance * 1.25 + 60,
        type: "roadCandidate",
        roadChecked: false,
        coords: null
      });
    });
  }

  // Connect each city to a few nearby landing stations using
  // road routing, rather than a straight line across the map.
  function addCityAccess(city, cityId) {
    const point = [city.lat, city.lng];

    addNode({
      id: cityId,
      point,
      kind: "city",
      country: city.country
    });

    const cityCountry = normalizeCountry(city.country);

    let candidates = landingPoints
      .map(landing => ({
        landing,
        distance: distanceKm(
          point,
          [landing.lat, landing.lng]
        )
      }))
      .filter(item => item.distance <= 700);

    const inCountry = candidates.filter(item =>
      normalizeCountry(item.landing.country) === cityCountry
    );

    if (inCountry.length) {
      candidates = inCountry;
    } else {
      candidates = candidates.filter(item => item.distance <= 350);
    }

    candidates.sort((a, b) => a.distance - b.distance);

    candidates.slice(0, 4).forEach(item => {
      addEdge({
        from: cityId,
        to: `lp:${item.landing.id}`,
        weight: item.distance * 1.3 + 80,
        type: "roadCandidate",
        roadChecked: false,
        coords: null
      });
    });
  }

  addCityAccess(from, "city:start");
  addCityAccess(to, "city:end");

  return graph;
}

// Rate-limit calls to the public routing demo service.
async function waitForRoadRateLimit() {
  const waitMs = Math.max(
    0,
    1100 - (Date.now() - lastRoadRequestAt)
  );

  if (waitMs > 0) {
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }

  lastRoadRequestAt = Date.now();
}

// Retrieve a driving route from one point to another.
// Routes involving ferries and excessive detours are rejected.
async function getRoadRoute(fromPoint, toPoint) {
  const cacheKey =
    `${fromPoint[0].toFixed(4)},${fromPoint[1].toFixed(4)}>` +
    `${toPoint[0].toFixed(4)},${toPoint[1].toFixed(4)}`;

  if (roadRouteCache.has(cacheKey)) {
    return roadRouteCache.get(cacheKey);
  }

  const directKm = distanceKm(fromPoint, toPoint);

  if (directKm < 2 || directKm > 700) {
    roadRouteCache.set(cacheKey, null);
    return null;
  }

  await waitForRoadRateLimit();

  const url =
    "https://router.project-osrm.org/route/v1/driving/" +
    `${fromPoint[1]},${fromPoint[0]};` +
    `${toPoint[1]},${toPoint[0]}` +
    "?overview=full&geometries=geojson&steps=true";

  try {
    const response = await fetch(url);

    if (!response.ok) {
      roadRouteCache.set(cacheKey, null);
      return null;
    }

    const data = await response.json();

    if (data.code !== "Ok" || !data.routes?.length) {
      roadRouteCache.set(cacheKey, null);
      return null;
    }

    const route = data.routes[0];
    const steps = (route.legs || []).flatMap(
      leg => leg.steps || []
    );

    const usesFerry = steps.some(step =>
      /ferry/i.test(
        `${step.name || ""} ${step.ref || ""} ${step.mode || ""}`
      )
    );

    if (usesFerry) {
      roadRouteCache.set(cacheKey, null);
      return null;
    }

    const roadDistanceKm = route.distance / 1000;

    if (
      roadDistanceKm > 800 ||
      roadDistanceKm > directKm * 3 + 80
    ) {
      roadRouteCache.set(cacheKey, null);
      return null;
    }

    const result = {
      distanceKm: roadDistanceKm,
      coords: route.geometry.coordinates.map(
        ([lng, lat]) => [lat, lng]
      )
    };

    roadRouteCache.set(cacheKey, result);
    return result;

  } catch (error) {
    console.warn("Road routing unavailable:", error);
    roadRouteCache.set(cacheKey, null);
    return null;
  }
}

// Dijkstra's algorithm with a binary heap.
function shortestPath(graph, startId, endId) {
  const adjacency = new Map();

  graph.nodes.forEach((node, id) => {
    adjacency.set(id, []);
  });

  graph.edges.forEach(edge => {
    if (!graph.nodes.has(edge.from) || !graph.nodes.has(edge.to)) {
      return;
    }

    adjacency.get(edge.from).push({
      id: edge.to,
      edge
    });

    adjacency.get(edge.to).push({
      id: edge.from,
      edge
    });
  });

  const distances = new Map();
  const previous = new Map();
  const queue = new MinHeap();

  graph.nodes.forEach((node, id) => {
    distances.set(id, Infinity);
  });

  if (!graph.nodes.has(startId) || !graph.nodes.has(endId)) {
    return null;
  }

  distances.set(startId, 0);
  queue.push({ id: startId, distance: 0 });

  while (queue.size) {
    const current = queue.pop();

    if (!current) break;

    if (current.distance !== distances.get(current.id)) {
      continue;
    }

    if (current.id === endId) {
      const steps = [];
      let cursor = endId;

      while (previous.has(cursor)) {
        const step = previous.get(cursor);

        steps.unshift({
          from: step.id,
          to: cursor,
          edge: step.edge
        });

        cursor = step.id;
      }

      return cursor === startId ? steps : null;
    }

    for (const next of adjacency.get(current.id) || []) {
      const candidate =
        current.distance + next.edge.weight;

      if (candidate < distances.get(next.id)) {
        distances.set(next.id, candidate);

        previous.set(next.id, {
          id: current.id,
          edge: next.edge
        });

        queue.push({
          id: next.id,
          distance: candidate
        });
      }
    }
  }

  return null;
}

// Validate candidate terrestrial routes before accepting them.
// Failed candidates are removed and the graph is searched again.
async function shortestPathWithLandRoutes(graph) {
  for (let attempt = 0; attempt < 24; attempt++) {
    const steps = shortestPath(
      graph,
      "city:start",
      "city:end"
    );

    if (!steps || !steps.length) return null;

    const pending = steps.find(step =>
      step.edge.type === "roadCandidate" &&
      !step.edge.roadChecked
    );

    if (!pending) {
      return steps;
    }

    const edge = pending.edge;
    edge.roadChecked = true;

    routeStatus.textContent =
      "Checking a possible land connection...";

    const a = graph.nodes.get(edge.from);
    const b = graph.nodes.get(edge.to);

    const road = await getRoadRoute(a.point, b.point);

    if (!road) {
      graph.edges = graph.edges.filter(
        candidate => candidate !== edge
      );

      continue;
    }

    edge.type = "road";
    edge.coords = road.coords;
    edge.weight = road.distanceKm + 50;
  }

  return null;
}

// Turn the selected graph edges into coordinates in travel order.
function getRouteCoordinates(graph, steps) {
  const coords = [];
  const landLinks = [];

  for (const step of steps) {
    const edge = step.edge;
    let line = [];

    if (edge.type === "cable") {
      line = edge.coords;

      if (step.from !== edge.from) {
        line = [...line].reverse();
      }
    } else if (edge.type === "road") {
      line = edge.coords;

      if (step.from !== edge.from) {
        line = [...line].reverse();
      }

      landLinks.push({
        name: "Illustrative overland route",
        type: "land",
        coords: line
      });
    } else {
      line = edge.coords || [];

      if (step.from !== edge.from) {
        line = [...line].reverse();
      }

      landLinks.push({
        name:
          edge.type === "shoreLink"
            ? "Cable landing access estimate"
            : "Possible connection within the cable system",
        type: "land",
        coords: line
      });
    }

    appendCoords(coords, line);
  }

  return { coords, landLinks };
}

// Generate a search for public coastal webcams near any city.
function webcamSearchUrl(cityName) {
  const query =
    `public live coastal webcam harbour sea ocean ${cityName}`;

  return (
    "https://www.google.com/search?q=" +
    encodeURIComponent(query)
  );
}

// Weather cards for the cities and nearby cable landing points.
async function showRouteWeather(from, to, coords) {
  let panel = document.getElementById("routeWeather");

  if (!panel) {
    panel = document.createElement("div");
    panel.id = "routeWeather";

    panel.style.cssText = `
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(115px, 1fr));
      gap: 8px;
      width: 100%;
      margin-top: 14px;
      color: #ffffff;
      font-family: inherit;
    `;

    routeStatus.insertAdjacentElement("afterend", panel);
  }

  panel.replaceChildren();

  const heading = document.createElement("div");
  heading.textContent = "TEMPERATURE ALONG THE ROUTE";
  heading.style.cssText =
    "grid-column: 1 / -1; font-size: 12px; " +
    "font-weight: 700; letter-spacing: 1px;";

  panel.appendChild(heading);

  const note = document.createElement("div");
  note.textContent = "Loading weather estimates...";
  note.style.cssText =
    "grid-column: 1 / -1; font-size: 12px; opacity: 0.8;";

  panel.appendChild(note);

  if (!coords || coords.length < 2) {
    note.textContent = "Route coordinates are unavailable.";
    return;
  }

  const cumulativeKm = [0];

  for (let i = 1; i < coords.length; i++) {
    cumulativeKm[i] =
      cumulativeKm[i - 1] +
      distanceKm(coords[i - 1], coords[i]);
  }

  const totalRouteKm =
    cumulativeKm[cumulativeKm.length - 1] || 1;

  const routeSamples = [];
  const sampleEvery = Math.max(
    1,
    Math.ceil(coords.length / 350)
  );

  for (let i = 0; i < coords.length; i += sampleEvery) {
    routeSamples.push({ index: i, point: coords[i] });
  }

  const lastIndex = coords.length - 1;

  if (
    !routeSamples.length ||
    routeSamples[routeSamples.length - 1].index !== lastIndex
  ) {
    routeSamples.push({
      index: lastIndex,
      point: coords[lastIndex]
    });
  }

  const candidates = [];

  for (const landing of landingPoints) {
    let nearestDistance = Infinity;
    let nearestIndex = 0;

    for (const sample of routeSamples) {
      const d = distanceKm(
        [landing.lat, landing.lng],
        sample.point
      );

      if (d < nearestDistance) {
        nearestDistance = d;
        nearestIndex = sample.index;
      }
    }

    if (nearestDistance <= 100) {
      candidates.push({
        name: landing.name,
        lat: landing.lat,
        lng: landing.lng,
        progress: cumulativeKm[nearestIndex] / totalRouteKm,
        routeDistance: nearestDistance
      });
    }
  }

  const selectedStops = [];

  for (const target of [0.2, 0.5, 0.8]) {
    const available = candidates.filter(candidate =>
      candidate.progress > 0.08 &&
      candidate.progress < 0.92 &&
      !selectedStops.some(stop =>
        Math.abs(stop.progress - candidate.progress) < 0.1 ||
        distanceKm(
          [stop.lat, stop.lng],
          [candidate.lat, candidate.lng]
        ) < 150
      )
    );

    available.sort((a, b) =>
      Math.abs(a.progress - target) -
        Math.abs(b.progress - target) ||
      a.routeDistance - b.routeDistance
    );

    if (available.length) {
      selectedStops.push(available[0]);
    }
  }

  selectedStops.sort((a, b) => a.progress - b.progress);

  const locations = [
    { name: from.name, lat: from.lat, lng: from.lng },
    ...selectedStops.map(stop => ({
      name: stop.name,
      lat: stop.lat,
      lng: stop.lng
    })),
    { name: to.name, lat: to.lat, lng: to.lng }
  ];

  const results = await Promise.all(
    locations.map(async location => {
      try {
        const url = new URL(
          "https://api.open-meteo.com/v1/forecast"
        );

        url.searchParams.set(
          "latitude",
          location.lat.toFixed(3)
        );

        url.searchParams.set(
          "longitude",
          location.lng.toFixed(3)
        );

        url.searchParams.set(
          "current",
          "temperature_2m,relative_humidity_2m,wind_speed_10m"
        );

        url.searchParams.set("timezone", "auto");

        const response = await fetch(url);

        if (!response.ok) {
          throw new Error("Weather request failed.");
        }

        const data = await response.json();

        return {
          location,
          current: data.current,
          error: !data.current
        };
      } catch (error) {
        console.error("Weather error:", error);
        return { location, error: true };
      }
    })
  );

  panel.replaceChildren(heading);

  results.forEach(result => {
    const card = document.createElement("div");

    card.style.cssText = `
      box-sizing: border-box;
      padding: 10px;
      border-radius: 10px;
      background: rgba(255,255,255,0.09);
      border: 1px solid rgba(112,207,255,0.3);
      min-width: 0;
    `;

    const title = document.createElement("div");
    title.textContent = result.location.name;
    title.style.cssText =
      "font-size: 12px; font-weight: 600; margin-bottom: 7px;";

    const temperature = document.createElement("div");
    temperature.style.cssText =
      "font-size: 23px; font-weight: 700; margin-bottom: 5px;";

    const details = document.createElement("div");
    details.style.cssText =
      "font-size: 11px; line-height: 1.5; opacity: 0.8;";

    if (result.error || result.current?.temperature_2m == null) {
      temperature.textContent = "— °C";
      details.textContent = "Weather unavailable";
    } else {
      temperature.textContent =
        `${Number(result.current.temperature_2m).toFixed(1)} °C`;

      details.textContent =
        `Humidity: ${result.current.relative_humidity_2m ?? "—"}% · ` +
        `Wind: ${result.current.wind_speed_10m ?? "—"} km/h`;
    }

    card.append(title, temperature, details);
    panel.appendChild(card);
  });

  const attribution = document.createElement("div");
  attribution.textContent =
    "Open-Meteo weather estimates · Not cable temperature";

  attribution.style.cssText =
    "grid-column: 1 / -1; font-size: 10px; opacity: 0.7;";

  panel.appendChild(attribution);

  const cameraSection = document.createElement("div");

  cameraSection.style.cssText = `
    grid-column: 1 / -1;
    margin-top: 8px;
    padding-top: 12px;
    border-top: 1px solid rgba(112,207,255,0.3);
  `;

  const cameraHeading = document.createElement("div");
  cameraHeading.textContent = "PUBLIC COASTAL WEBCAMS";
  cameraHeading.style.cssText = `
    color: #ffffff;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 1px;
    margin-bottom: 8px;
  `;

  cameraSection.appendChild(cameraHeading);

  [
    {
      name: `${from.name} — Find nearby public webcams`,
      url: webcamSearchUrl(from.name)
    },
    {
      name: `${to.name} — Find nearby public webcams`,
      url: webcamSearchUrl(to.name)
    }
  ].forEach(camera => {
    const link = document.createElement("a");

    link.href = camera.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = `📹 ${camera.name} ↗`;

    link.style.cssText = `
      display: block;
      padding: 10px 12px;
      margin-top: 6px;
      border: 1px solid rgba(112,207,255,0.4);
      border-radius: 9px;
      color: #ffffff;
      background: rgba(40,120,160,0.16);
      text-decoration: none;
      font-size: 12px;
      font-weight: 600;
    `;

    cameraSection.appendChild(link);
  });

  panel.appendChild(cameraSection);
}

// Draw the selected route and the two city markers.
function renderRoute(from, to, coords, landLinks = []) {
  if (videoAnimationTimer) {
    clearInterval(videoAnimationTimer);
    videoAnimationTimer = null;
  }

  const callRoute = {
    name: "Illustrated data journey",
    type: "call",
    coords
  };

  const endpoints = [
    {
      name: from.name,
      lat: from.lat,
      lng: from.lng,
      cameraSearchUrl: webcamSearchUrl(from.name)
    },
    {
      name: to.name,
      lat: to.lat,
      lng: to.lng,
      cameraSearchUrl: webcamSearchUrl(to.name)
    }
  ];

  globe
    .pathsData([...cablePaths, ...landLinks, callRoute])
    .pathPoints(d => d.coords)
    .pathPointLat(p => p[0])
    .pathPointLng(p => p[1])
    .pathColor(d => {
      if (d.type === "call") return "#ffffff";
      if (d.type === "land") return "#ef9b3b";
      return "#087c99";
    })
    .pathStroke(d => {
      if (d.type === "call") return 1.8;
      if (d.type === "land") return 1.1;
      return 0.22;
    })
    .pathDashLength(d => d.type === "call" ? 0.45 : 1)
    .pathDashGap(d => d.type === "call" ? 0.18 : 0)
    .pathDashAnimateTime(d => d.type === "call" ? 900 : 0)
    .pathResolution(3);

  globe
    .pointsData(endpoints)
    .pointLat(d => d.lat)
    .pointLng(d => d.lng)
    .pointColor(() => "#ff00cc")
    .pointRadius(0.75)
    .pointAltitude(0.06)
    .pointResolution(12)
    .pointLabel(d =>
      `${d.name} — click to search for public coastal webcams`
    );

  globe.onPointClick(point => {
    if (point.cameraSearchUrl) {
      window.open(
        point.cameraSearchUrl,
        "_blank",
        "noopener,noreferrer"
      );
    }
  });

  globe
    .labelsData([
      { ...from, label: from.name },
      { ...to, label: to.name }
    ])
    .labelLat(d => d.lat)
    .labelLng(d => d.lng)
    .labelText(d => d.label)
    .labelSize(0.75)
    .labelColor(() => "#17334b")
    .labelAltitude(0.07);

  const middle = coords[Math.floor(coords.length / 2)];

  globe.pointOfView({
    lat: middle[0],
    lng: middle[1],
    altitude: 2.1
  }, 1200);
}

// Create and validate a possible data journey.
async function createRoute() {
  const fromName = fromInput.value.trim();
  const toName = toInput.value.trim();

  if (!fromName || !toName) {
    routeStatus.textContent = "Please enter both locations.";
    return;
  }

  routeButton.disabled = true;
  routeButton.textContent = "Loading network...";
  routeStatus.textContent = "Finding locations...";

  try {
    const [from, to] = await Promise.all([
      findCity(fromName),
      findCity(toName)
    ]);

    await loadCables();
    showCableNetwork();

    routeStatus.textContent =
      "Building the cable network and checking land connections...";

    const graph = buildGraph(from, to);

    const steps = await shortestPathWithLandRoutes(graph);

    if (!steps || !steps.length) {
      throw new Error(
        "No connected route was found. The cable data may not " +
        "contain enough connected segments for these locations, " +
        "or no suitable land route was available."
      );
    }

    const { coords, landLinks } =
      getRouteCoordinates(graph, steps);

    if (coords.length < 2) {
      throw new Error("The route contains too few points.");
    }

    renderRoute(from, to, coords, landLinks);

    const landCount = steps.filter(step =>
      ["road", "shoreLink", "cableJoin"].includes(step.edge.type)
    ).length;

    routeStatus.textContent =
      `${from.name} → ${to.name}: illustrated data journey. ` +
      `${landCount} land or connection segments included where supported. ` +
      "Blue lines show submarine cables; orange lines show estimated " +
      "land transfers. Cable paths are stylized and the route is not " +
      "verified WhatsApp traffic.";

    await showRouteWeather(from, to, coords);

  } catch (error) {
    console.error(error);
    routeStatus.textContent = error.message;
  } finally {
    routeButton.disabled = false;
    routeButton.textContent = "Visualize Call";
  }
}

routeButton.addEventListener("click", createRoute);

[fromInput, toInput].forEach(input => {
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") createRoute();
  });
});

window.addEventListener("resize", () => {
  globe
    .width(window.innerWidth)
    .height(window.innerHeight);
});

// No automatic route: the paper map starts the journey.
loadCables().then(showCableNetwork).catch(() => {});
