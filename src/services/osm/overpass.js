'use strict';

/**
 * Pencarian fasilitas terdekat lewat Overpass API (OpenStreetMap).
 *
 * Kenapa Overpass: seluruh datanya OpenStreetMap (ODbL) — open source, tanpa
 * API key, tanpa biaya, dan mencakup Indonesia jauh lebih lengkap daripada
 * layanan berbayar untuk halte, dermaga feri, dan guest house kecil.
 *
 * Aturan yang dipatuhi (lihat https://wiki.openstreetmap.org/wiki/Overpass_API):
 *  - satu User-Agent yang jelas & bisa dihubungi,
 *  - hasil di-cache (default 10 menit) dan permintaan dibatasi,
 *  - endpoint cadangan dipakai bila server utama sibuk/limit.
 */

const { createCache } = require('./cache');
const fallback = require('./fallback');
const nominatim = require('./nominatim');

const ATTRIBUTION = 'Data peta © kontributor OpenStreetMap (ODbL)';

function endpoints() {
  const custom = String(process.env.GEO_OVERPASS_URL || '').trim();
  if (custom) return [custom];
  return [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
  ];
}

function userAgent() {
  return (
    String(process.env.GEO_USER_AGENT || '').trim() ||
    `Seayoulatertrip/1.0 (+${String(process.env.SITE_URL || 'https://seayoulatertrip.com').trim()})`
  );
}

function timeoutMs() {
  const n = Number(process.env.GEO_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 2000 ? n : 45000;
}

/* ------------------------------------------------------------------ */
/* Kategori fasilitas                                                  */
/* ------------------------------------------------------------------ */

const TRANSPORT_MODES = {
  bus: {
    label: 'Bus & angkot',
    filters: [
      ['amenity', ['bus_station']],
      ['highway', ['bus_stop']],
      ['public_transport', ['platform', 'stop_position']]
    ]
  },
  feri: {
    label: 'Feri & dermaga',
    filters: [
      ['amenity', ['ferry_terminal']],
      ['harbour', ['yes']]
    ]
  },
  ojek: {
    label: 'Ojek & taksi',
    filters: [['amenity', ['taxi', 'motorcycle_taxi']]]
  }
};

/**
 * Setiap kategori = daftar filter [key, nilai[]] yang digabung dengan OR.
 * Urutan filter menentukan label tipe yang dipakai saat tag punya beberapa
 * kunci sekaligus (mis. amenity=ferry_terminal + public_transport=station).
 */
const CATEGORIES = {
  transport: {
    label: 'Angkutan Umum',
    icon: '🚌',
    hint: 'Terminal, halte, dermaga feri, bandara, taksi',
    filters: [
      ['amenity', ['bus_station', 'ferry_terminal', 'taxi', 'car_rental']],
      ['public_transport', ['station', 'stop_position', 'platform']],
      ['railway', ['station', 'halt']],
      ['aeroway', ['aerodrome']],
      ['harbour', ['yes']]
    ]
  },
  hotel: {
    label: 'Hotel & Penginapan',
    icon: '🏨',
    hint: 'Hotel, guest house, hostel, resort, camping',
    filters: [
      [
        'tourism',
        ['hotel', 'guest_house', 'hostel', 'resort', 'apartment', 'motel', 'chalet', 'camp_site']
      ]
    ]
  },
  restaurant: {
    label: 'Restoran & Kafe',
    icon: '🍽️',
    hint: 'Restoran, warung, kafe, food court',
    filters: [['amenity', ['restaurant', 'cafe', 'fast_food', 'food_court', 'bar', 'pub']]]
  },
  atm: {
    label: 'ATM & Bank',
    icon: '🏧',
    hint: 'ATM, bank, money changer',
    filters: [['amenity', ['atm', 'bank', 'bureau_de_change']]]
  },
  health: {
    label: 'Kesehatan',
    icon: '🏥',
    hint: 'Rumah sakit, klinik, apotek, dokter',
    filters: [['amenity', ['hospital', 'clinic', 'pharmacy', 'doctors']]]
  },
  emergency: {
    label: 'Darurat & Keamanan',
    icon: '🚓',
    hint: 'Polisi, pemadam kebakaran, pos penjaga',
    filters: [['amenity', ['police', 'fire_station', 'ranger_station']]]
  },
  fuel: {
    label: 'BBM & Charger',
    icon: '⛽',
    hint: 'SPBU dan stasiun pengisian listrik',
    filters: [['amenity', ['fuel', 'charging_station']]]
  },
  market: {
    label: 'Toko & Pasar',
    icon: '🛒',
    hint: 'Pasar, supermarket, minimarket',
    filters: [
      ['amenity', ['marketplace']],
      ['shop', ['supermarket', 'convenience', 'grocery']]
    ]
  }
};

const CATEGORY_KEYS = Object.keys(CATEGORIES);

const TYPE_LABELS = {
  'amenity:bus_station': 'Terminal bus',
  'amenity:ferry_terminal': 'Dermaga feri',
  'amenity:taxi': 'Pangkalan taksi',
  'amenity:car_rental': 'Rental mobil',
  'public_transport:station': 'Stasiun/terminal',
  'public_transport:stop_position': 'Titik halte',
  'public_transport:platform': 'Peron/halte',
  'railway:station': 'Stasiun kereta',
  'railway:halt': 'Halte kereta',
  'aeroway:aerodrome': 'Bandara',
  'harbour:yes': 'Pelabuhan',
  'tourism:hotel': 'Hotel',
  'tourism:guest_house': 'Guest house',
  'tourism:hostel': 'Hostel',
  'tourism:resort': 'Resort',
  'tourism:apartment': 'Apartemen',
  'tourism:motel': 'Motel',
  'tourism:chalet': 'Chalet',
  'tourism:camp_site': 'Camping',
  'amenity:restaurant': 'Restoran',
  'amenity:cafe': 'Kafe',
  'amenity:fast_food': 'Makanan cepat saji',
  'amenity:food_court': 'Food court',
  'amenity:bar': 'Bar',
  'amenity:pub': 'Pub',
  'amenity:atm': 'ATM',
  'amenity:bank': 'Bank',
  'amenity:bureau_de_change': 'Money changer',
  'amenity:hospital': 'Rumah sakit',
  'amenity:clinic': 'Klinik',
  'amenity:pharmacy': 'Apotek',
  'amenity:doctors': 'Praktik dokter',
  'amenity:police': 'Kantor polisi',
  'amenity:fire_station': 'Pemadam kebakaran',
  'amenity:ranger_station': 'Pos penjaga',
  'amenity:fuel': 'SPBU',
  'amenity:charging_station': 'Pengisian listrik',
  'amenity:marketplace': 'Pasar',
  'shop:supermarket': 'Supermarket',
  'shop:convenience': 'Minimarket',
  'shop:grocery': 'Toko kelontong'
};

const FALLBACK_LABELS = {
  transport: 'Sarana angkutan umum',
  hotel: 'Penginapan',
  restaurant: 'Tempat makan',
  atm: 'ATM/Bank',
  health: 'Fasilitas kesehatan',
  emergency: 'Layanan darurat',
  fuel: 'SPBU',
  market: 'Toko'
};

/* ------------------------------------------------------------------ */
/* Utilitas                                                            */
/* ------------------------------------------------------------------ */

const EARTH_RADIUS_M = 6371008.8;
const toRad = (deg) => (deg * Math.PI) / 180;

/** Jarak great-circle (meter) antara dua koordinat. */
function haversine(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

function clampCoord(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
  return { lat: la, lng: ln };
}

function escapeRe(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Label tipe yang enak dibaca: "Dermaga feri", bukan "ferry_terminal". */
function typeLabel(tags) {
  for (const key of Object.keys(tags)) {
    const label = TYPE_LABELS[`${key}:${tags[key]}`];
    if (label) return label;
  }
  return 'Fasilitas';
}

function typeKey(tags) {
  for (const key of Object.keys(tags)) {
    if (TYPE_LABELS[`${key}:${tags[key]}`]) return `${key}:${tags[key]}`;
  }
  return '';
}

function addressOf(tags) {
  const parts = [];
  if (tags['addr:street']) {
    parts.push(tags['addr:housenumber'] ? `${tags['addr:street']} No. ${tags['addr:housenumber']}` : tags['addr:street']);
  }
  const area = tags['addr:village'] || tags['addr:suburb'] || tags['addr:city'] || tags['addr:district'];
  if (area) parts.push(area);
  if (tags['addr:postcode']) parts.push(tags['addr:postcode']);
  return parts.join(', ');
}

/** Query Overpass QL untuk satu kategori di sekitar satu titik. */
function buildQuery({ lat, lng, radius, category, jenis }) {
  const cat = CATEGORIES[category];
  if (!cat) throw new Error(`Kategori tidak dikenal: ${category}`);
  const mode = category === 'transport' && jenis ? TRANSPORT_MODES[jenis] : null;
  const filters = mode ? mode.filters : cat.filters;
  const r = Math.round(radius);
  const point = `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
  const timeoutSec = Math.max(5, Math.ceil(timeoutMs() / 1000));
  const clauses = [];
  for (const [key, values] of filters) {
    const re = `^(${values.map(escapeRe).join('|')})$`;
    // node + way sudah mencakup hampir semua POI; relation memperlambat query
    // tanpa menambah hasil berarti untuk halte, hotel, dan restoran.
    for (const kind of ['node', 'way']) {
      clauses.push(`${kind}(around:${r},${point})["${key}"~"${re}"];`);
    }
  }
  return `[out:json][timeout:${timeoutSec}];\n(\n  ${clauses.join('\n  ')}\n);\nout center tags 60;`;
}

function coordinatesOf(el) {
  if (!el) return null;
  if (Number.isFinite(el.lat) && Number.isFinite(el.lon)) return { lat: el.lat, lng: el.lon };
  if (el.center && Number.isFinite(el.center.lat) && Number.isFinite(el.center.lon)) {
    return { lat: el.center.lat, lng: el.center.lon };
  }
  return null;
}

/**
 * Ubah respons Overpass menjadi daftar tempat yang rapi & terurut jarak.
 * Fungsi murni — dipakai juga oleh uji otomatis tanpa jaringan.
 */
function parseElements(json, { lat, lng, category, limit = 25, radius = 1200 } = {}) {
  const elements = (json && Array.isArray(json.elements) && json.elements) || [];
  const cat = CATEGORIES[category] || null;
  const seen = new Map();
  const out = [];

  for (const el of elements) {
    const tags = el && el.tags ? el.tags : null;
    if (!tags) continue;
    const coords = coordinatesOf(el);
    if (!coords) continue;
    let name = String(tags.name || tags['name:id'] || tags.brand || tags.operator || '').trim();
    // Pemeta Indonesia sering mengisi name="TANPA NAMA" — perlakukan sebagai tanpa nama.
    if (/(^|\s)tanpa\s*nama(\s|$)|\bno\s*name\b|^(unnamed|unknown|n\/a|-)$/i.test(name)) name = '';
    const kind = typeKey(tags) || 'other';
    const friendlyType = typeLabel(tags);
    const displayName =
      name ||
      (friendlyType !== 'Fasilitas'
        ? friendlyType
        : cat
          ? FALLBACK_LABELS[category] || cat.label
          : 'Fasilitas');
    const dist = haversine(lat, lng, coords.lat, coords.lng);
    if (dist > radius + 250) continue; // toleransi tepi radius
    const id = `${el.type || 'node'}/${el.id}`;
    // Dedupe: banyak tempat terdaftar sebagai node + way di titik hampir sama.
    const dedupeKey = `${(name || kind).toLowerCase()}|${coords.lat.toFixed(4)}|${coords.lng.toFixed(4)}`;
    const prev = seen.get(dedupeKey);
    if (prev && prev.distance <= dist) continue;

    const place = {
      id,
      osmType: el.type || 'node',
      name: displayName,
      unnamed: !name,
      type: kind,
      typeLabel: typeLabel(tags),
      distance: Math.round(dist),
      lat: Number(coords.lat.toFixed(6)),
      lng: Number(coords.lng.toFixed(6)),
      address: addressOf(tags),
      openingHours: tags.opening_hours || '',
      phone: tags.phone || tags['contact:phone'] || '',
      website: tags.website || tags['contact:website'] || '',
      wheelchair: tags.wheelchair || '',
      cuisine: tags.cuisine || '',
      stars: tags.stars || '',
      rooms: tags.rooms || '',
      operator: tags.operator || '',
      osmUrl: `https://www.openstreetmap.org/${el.type || 'node'}/${el.id}`
    };
    if (prev) {
      const idx = out.indexOf(prev);
      if (idx >= 0) out.splice(idx, 1);
    }
    seen.set(dedupeKey, place);
    out.push(place);
  }

  out.sort((a, b) => a.distance - b.distance);
  return out.slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* Pemanggilan jaringan                                                */
/* ------------------------------------------------------------------ */

const cache = createCache({ ttlMs: 10 * 60 * 1000, max: 400 });
/* Hasil terakhir yang pernah berhasil, disimpan 24 jam. Saat semua server
   peta sedang penuh, data lama yang jujur lebih berguna daripada halaman kosong. */
const staleStore = createCache({ ttlMs: 24 * 60 * 60 * 1000, max: 200 });
const FAILURE_TTL_MS = 12 * 1000;
const failures = createCache({ ttlMs: FAILURE_TTL_MS, max: 100 });
const inFlight = new Map();

/* Status yang berarti "server hidup tapi sedang penuh", bukan "alamat salah".
   Overpass membalas 502 dengan halaman "All query workers are busy". */
const CAPACITY_STATUS = new Set([429, 502, 503, 504]);

function endpointHost(endpoint) {
  try {
    return new URL(endpoint).host;
  } catch (err) {
    return String(endpoint || '').replace(/^https?:\/\//, '').split('/')[0];
  }
}

function cacheKey({ lat, lng, radius, category, limit, jenis }) {
  const bucket = Math.round(radius / 500) * 500;
  return `${category}|${jenis || '-'}|${lat.toFixed(3)}|${lng.toFixed(3)}|${bucket}|${limit}`;
}

async function fetchFrom(endpoint, query, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  const relayAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', relayAbort, { once: true });
  }
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': userAgent()
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal
    });
    if (!res.ok) {
      const err = new Error(`Overpass membalas HTTP ${res.status}`);
      err.status = res.status;
      err.reason = CAPACITY_STATUS.has(res.status) ? 'capacity' : 'upstream';
      throw err;
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (parseErr) {
      const err = new Error('Balasan Overpass tidak dapat dibaca.');
      err.reason = 'parse';
      throw err;
    }
  } catch (err) {
    if (!err.reason) {
      if (err.name === 'AbortError' || err.name === 'TimeoutError') {
        err.reason = signal && signal.aborted ? 'cancelled' : 'timeout';
      } else {
        err.reason = 'network';
      }
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', relayAbort);
  }
}

/**
 * Kirim satu kueri ke beberapa server Overpass secara berlapis (hedged request):
 * server berikutnya ikut dicoba sebelum yang pertama selesai, dan server yang
 * membalas "penuh" (502/503/504) langsung digantikan tanpa menunggu batas waktu.
 *
 * Dengan begitu kegagalan cepat (server penuh) berakhir dalam hitungan detik,
 * bukan 3 × 45 detik seperti rantai berurutan sebelumnya.
 */
function hedgedFetch(query, eps) {
  const list = Array.isArray(eps) && eps.length ? eps.slice() : [];
  const hedgeMs = Math.max(500, Number(process.env.GEO_HEDGE_MS) || 2500);

  return new Promise((resolve, reject) => {
    const attempts = [];
    const controller = new AbortController();
    let settled = false;
    let index = 0;
    let active = 0;
    let timer = null;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimer();
      clearTimeout(deadline);
      controller.abort();
      if (err) reject(err);
      else resolve(value);
    };

    const maybeReject = () => {
      if (settled || active > 0 || timer || index < list.length) return;
      const err = new Error('Semua server peta sedang tidak bisa dipakai.');
      err.reason = attempts.some((a) => a.reason === 'timeout') ? 'timeout'
        : attempts.some((a) => a.reason === 'capacity') ? 'capacity' : 'network';
      err.attempts = attempts.slice();
      finish(err);
    };

    const deadline = setTimeout(() => {
      const err = new Error('Batas waktu pencarian peta tercapai.');
      err.reason = 'timeout';
      err.attempts = attempts.slice();
      finish(err);
    }, timeoutMs());

    const schedule = (delay) => {
      if (settled || timer || index >= list.length) return;
      timer = setTimeout(() => {
        timer = null;
        launch();
      }, delay);
    };

    const launch = () => {
      clearTimer();
      if (settled || index >= list.length) return;
      const endpoint = list[index++];
      active += 1;
      const started = Date.now();
      fetchFrom(endpoint, query, controller.signal).then(
        (json) => {
          if (settled) return;
          active -= 1;
          attempts.push({
            host: endpointHost(endpoint),
            stage: 'utama',
            ok: true,
            status: 200,
            reason: null,
            ms: Date.now() - started
          });
          finish(null, { json, endpoint, attempts: attempts.slice() });
        },
        (err) => {
          if (settled) return;
          active -= 1;
          active = Math.max(0, active);
          attempts.push({
            host: endpointHost(endpoint),
            stage: 'utama',
            ok: false,
            status: err.status || null,
            reason: err.reason || 'network',
            ms: Date.now() - started
          });
          // Satu server gagal → langsung pakai server berikutnya.
          if (index < list.length) launch();
          maybeReject();
        }
      );
      // Jangan biarkan satu server lambat menahan seluruh pencarian.
      schedule(hedgeMs);
    };

    if (!list.length) {
      const err = new Error('Tidak ada server peta yang dikonfigurasi.');
      err.reason = 'config';
      err.attempts = [];
      finish(err);
      return;
    }

    launch();
  });
}

function remember(key, result) {
  cache.set(key, result);
  staleStore.set(key, result);
  return result;
}

/**
 * Cari fasilitas terdekat. Mengembalikan { places, cached, fetchedAt, source }.
 * Melempar error dengan `.code` = 'invalid_query' | 'upstream_unavailable'.
 */
async function nearby(options) {
  const center = clampCoord(options.lat, options.lng);
  if (!center) {
    const err = new Error('Koordinat tidak valid.');
    err.code = 'invalid_query';
    throw err;
  }
  const category = String(options.category || 'transport');
  if (!CATEGORIES[category]) {
    const err = new Error('Kategori tidak dikenal.');
    err.code = 'invalid_query';
    throw err;
  }
  const radius = Math.min(5000, Math.max(300, Number(options.radius) || 1200));
  const limit = Math.min(60, Math.max(5, Number(options.limit) || 25));
  const jenis = category === 'transport' && TRANSPORT_MODES[options.jenis] ? options.jenis : '';
  const key = cacheKey({ lat: center.lat, lng: center.lng, radius, category, limit, jenis });

  const cached = cache.get(key);
  if (cached) return { ...cached, cached: true };

  const negative = failures.get(key);
  if (negative) {
    const err = new Error('Layanan peta sedang sibuk. Coba lagi sebentar lagi.');
    err.code = 'upstream_unavailable';
    err.reason = negative.reason || 'capacity';
    err.attempts = negative.attempts || [];
    err.retryAfterSec = Math.max(
      4,
      Math.ceil((FAILURE_TTL_MS - (Date.now() - (negative.at || Date.now()))) / 1000)
    );
    throw err;
  }
  if (inFlight.has(key)) return inFlight.get(key);

  const query = buildQuery({ lat: center.lat, lng: center.lng, radius, category, jenis });
  const task = (async () => {
    let lastError = null;
    let attempts = [];
    const label = { categoryLabel: CATEGORIES[category].label, jenis, center, radius };

    // 1) Semua server Overpass, berlapis dan paralel.
    try {
      const { json, endpoint, attempts: tried } = await hedgedFetch(query, endpoints());
      attempts = tried;
      return remember(key, {
        ...label,
        places: parseElements(json, {
          lat: center.lat,
          lng: center.lng,
          category,
          limit,
          radius
        }),
        source: endpoint,
        fetchedAt: new Date().toISOString()
      });
    } catch (err) {
      lastError = err;
      attempts = err.attempts || [];
    }

    // 2) Cadangan cepat: pencarian kategori Nominatim (data OSM yang sama).
    const fallbackStarted = Date.now();
    try {
      const places = await fallback.search({
        category,
        lat: center.lat,
        lng: center.lng,
        radius,
        limit,
        searchInBox: nominatim.searchInBox,
        haversine
      });
      attempts.push({
        host: 'nominatim.openstreetmap.org',
        stage: 'cadangan',
        ok: true,
        status: 200,
        reason: null,
        ms: Date.now() - fallbackStarted
      });
      return remember(key, {
        ...label,
        places,
        source: 'nominatim',
        fallback: true,
        fetchedAt: new Date().toISOString()
      });
    } catch (fallbackErr) {
      attempts.push({
        host: 'nominatim.openstreetmap.org',
        stage: 'cadangan',
        ok: false,
        status: fallbackErr.status || null,
        reason: fallbackErr.reason || 'network',
        ms: Date.now() - fallbackStarted
      });
      if (!lastError) lastError = fallbackErr;
    }

    // 3) Hasil tersimpan terakhir — tetap jujur dengan menandai usianya.
    const old = staleStore.get(key);
    if (old) {
      const age = Date.now() - Date.parse(old.fetchedAt || '');
      return {
        ...old,
        cached: false,
        stale: true,
        staleAgeMs: Number.isFinite(age) ? Math.max(0, age) : null,
        attempts
      };
    }

    // 4) Tidak ada yang bisa dipakai: simpan alasan yang bisa dijelaskan ke UI.
    const reason = (lastError && lastError.reason) || 'network';
    failures.set(key, { reason, attempts, at: Date.now() });
    const err = new Error('Layanan peta OpenStreetMap tidak dapat dihubungi.');
    err.code = 'upstream_unavailable';
    err.reason = reason;
    err.attempts = attempts;
    err.retryAfterSec = Math.round(FAILURE_TTL_MS / 1000);
    err.cause = lastError;
    throw err;
  })().finally(() => inFlight.delete(key));

  inFlight.set(key, task);
  return task;
}

module.exports = {
  ATTRIBUTION,
  CATEGORIES,
  CATEGORY_KEYS,
  TRANSPORT_MODES,
  TYPE_LABELS,
  haversine,
  buildQuery,
  parseElements,
  typeLabel,
  nearby,
  hedgedFetch,
  endpointHost,
  _cache: cache,
  _stale: staleStore,
  _failures: failures
};
