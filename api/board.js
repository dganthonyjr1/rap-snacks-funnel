/**
 * Rap Snacks — We Got Next LIVE board endpoint.
 *
 * GET /api/board
 *
 * Reads the Rap Snacks submissions from the same system the intake
 * writer (api/_intake.js) saves to, using the same environment
 * variables, and returns the public board as JSON:
 *
 *   { ok: true, updatedAt,
 *     totals: { submissions, fans, stores, cities },
 *     groups: [ { city, entries: [ { stage, city, score } ] } ] }
 *
 * Public means public: an entry carries ONLY a stage name, a city,
 * and a score. Phone numbers and email addresses never leave the
 * system — they are parsed only to judge completeness and are never
 * placed in the response.
 *
 * The board starts honest at the live window. A save only counts
 * when it carries the live-window marker tag (see LIVE_TAG in
 * api/_intake.js), which every save from the live build onward gets
 * automatically. Earlier proof entries never carried it, so they can
 * never appear here. As a second lock, references from the proof
 * range (RSN-102004 through RSN-103002) and anything carrying test
 * or example data are excluded even if they somehow carry the tag.
 *
 * The score is computed only from what the artist submitted:
 *   completeness — 12 checkpoints, 5 points each (60 max)
 *   stated reach — the follower counts the artist stated for
 *     Instagram and TikTok, log-scaled (40 max)
 * Stated, never verified. The page labels it exactly that way.
 *
 * Responses are cached in memory for 45 seconds; the page polls
 * every 30 seconds, so the board is never more than about a minute
 * behind a real submission.
 *
 * Credentials come from environment variables ONLY — never hardcode
 * a key:
 *   GHL_PRIVATE_TOKEN  Private Integration token for the Partner location
 *   GHL_LOCATION_ID    the Partner Program location id
 */

const GHL_BASE = 'https://services.leadconnectorhq.com';
const GHL_VERSION = '2021-07-28';

const TAG = 'rap-snacks-demo';
const LIVE_TAG = 'rap-snacks-live';

// The six real We Got Next cities, in board order. Anything else
// lands in "Everywhere else".
const BOARD_CITIES = ['Atlanta', 'Philadelphia', 'New York', 'Detroit', 'Chicago', 'Miami'];
const ELSEWHERE = 'Everywhere else';

// Proof-range references from the demo build and proof runs. The
// live window starts after these; none of them may ever appear on
// the public board.
const TEST_REF_MIN = 102004;
const TEST_REF_MAX = 103002;

const CACHE_TTL_MS = 45 * 1000;
let cache = { at: 0, payload: null };

function s(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

async function apiGet(path, token) {
  const res = await fetch(GHL_BASE + path, {
    method: 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      Version: GHL_VERSION,
      Accept: 'application/json',
    },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* keep raw text */ }
  if (!res.ok) {
    const msg = (json && (json.message || json.error)) || text.slice(0, 200) || res.statusText;
    throw new Error('Upstream ' + res.status + ': ' + msg);
  }
  return json || {};
}

// Pull one "Label: value" line out of a submission note body.
function noteLine(body, label) {
  const prefix = label + ': ';
  const lines = String(body || '').split('\n');
  for (const line of lines) {
    if (line.indexOf(prefix) === 0) return s(line.slice(prefix.length));
  }
  return '';
}

function parseFollowers(noteBody, label) {
  // Note format: "Instagram: @handle (12,345 followers)"
  const m = String(noteBody || '').match(new RegExp(label + ':[^\\n]*\\(([\\d,]+)\\s*followers\\)'));
  if (!m) return { handle: '', followers: 0 };
  const handleMatch = String(noteBody || '').match(new RegExp(label + ':\\s*(\\S+)'));
  return {
    handle: handleMatch ? handleMatch[1] : '',
    followers: parseInt(m[1].replace(/,/g, ''), 10) || 0,
  };
}

function isTestData(entry) {
  const refNum = parseInt(String(entry.ref || '').replace(/\D/g, ''), 10);
  if (refNum >= TEST_REF_MIN && refNum <= TEST_REF_MAX) return true;
  // Fan notes carry the name as "Full name" and store notes as
  // "Business name", so those parsed names get the same test word
  // check as the artist stage and real names.
  const hay = (entry.stage + ' ' + entry.realName + ' ' + (entry.fullName || '') + ' ' + (entry.businessName || '') + ' ' + entry.email).toLowerCase();
  if (/\btest\b|testing|example/.test(hay)) return true;
  if (/@example\.(com|org|net)$/.test(entry.email.toLowerCase())) return true;
  const digits = String(entry.phone || '').replace(/\D/g, '');
  if (digits.indexOf('55501') !== -1) return true;
  // The 555 9xx range is a test range too (the proof intakes used
  // 555 900 numbers). In digits only form that is 5559 followed by
  // any two digits.
  if (/5559\d\d/.test(digits)) return true;
  return false;
}

function scoreArtist(a) {
  const filled = [
    a.stage, a.realName, a.city, a.phone, a.email,
    a.igHandle, a.igFollowers > 0 ? 'y' : '',
    a.ttHandle, a.ttFollowers > 0 ? 'y' : '',
    a.otherSocials, a.musicLinks, a.whyYou,
  ].filter(function (v) { return s(v) && s(v) !== '-'; }).length;
  const completeness = filled * 5; // 12 checkpoints * 5 = 60 max
  const totalReach = (a.igFollowers || 0) + (a.ttFollowers || 0);
  const reach = Math.min(40, Math.round(10 * Math.log10(1 + totalReach)));
  return completeness + reach;
}

function cityGroup(cityRaw) {
  const c = s(cityRaw).split(',')[0].trim().toLowerCase();
  for (const city of BOARD_CITIES) {
    if (c === city.toLowerCase()) return city;
  }
  if (c === 'nyc' || c === 'new york city') return 'New York';
  return ELSEWHERE;
}

async function buildBoard(token, locationId) {
  // 1) Contacts in this location, page by page. Only contacts
  //    carrying both funnel tags are candidates, and only the
  //    live-window ones get their notes read at all.
  const candidates = [];
  let page = 1;
  while (page <= 20) {
    const data = await apiGet('/contacts/?locationId=' + encodeURIComponent(locationId) + '&limit=100&page=' + page, token);
    const contacts = data.contacts || [];
    for (const contact of contacts) {
      const tags = contact.tags || [];
      if (tags.indexOf(TAG) !== -1 && tags.indexOf(LIVE_TAG) !== -1) {
        candidates.push(contact.id);
      }
    }
    if (contacts.length < 100) break;
    page += 1;
  }

  // 2) Read each candidate's submission note and classify it.
  const artists = [];
  let fans = 0;
  let stores = 0;
  const citySet = new Set();

  const noteBodies = await Promise.all(candidates.map(async function (contactId) {
    try {
      const data = await apiGet('/contacts/' + contactId + '/notes', token);
      const notes = data.notes || [];
      for (const note of notes) {
        const body = note.body || '';
        if (body.indexOf('Rap Snacks demo funnel') !== -1 && body.indexOf('TYPE:') !== -1) return body;
      }
    } catch (e) { /* one unreadable note never sinks the board */ }
    return '';
  }));

  for (const body of noteBodies) {
    if (!body) continue;
    if (body.indexOf('TYPE: Artist submission') === 0 || body.indexOf('TYPE: Artist submission') !== -1) {
      const ig = parseFollowers(body, 'Instagram');
      const tt = parseFollowers(body, 'TikTok');
      const entry = {
        stage: noteLine(body, 'Stage name'),
        realName: noteLine(body, 'Real name'),
        city: noteLine(body, 'City'),
        phone: noteLine(body, 'Phone'),
        email: noteLine(body, 'Email'),
        igHandle: ig.handle === '-' ? '' : ig.handle,
        igFollowers: ig.followers,
        ttHandle: tt.handle === '-' ? '' : tt.handle,
        ttFollowers: tt.followers,
        otherSocials: noteLine(body, 'Other socials'),
        musicLinks: noteLine(body, 'Music links'),
        whyYou: noteLine(body, 'Why you'),
        ref: noteLine(body, 'Reference'),
      };
      if (isTestData(entry)) continue;
      if (!entry.stage || entry.stage === '-') continue;
      const group = cityGroup(entry.city);
      const displayCity = group === ELSEWHERE ? (entry.city || ELSEWHERE) : group;
      citySet.add(s(entry.city).split(',')[0].trim().toLowerCase());
      artists.push({ stage: entry.stage, city: displayCity, group: group, score: scoreArtist(entry) });
    } else if (body.indexOf('TYPE: Store') !== -1) {
      const entry = {
        stage: '',
        realName: noteLine(body, 'Contact name'),
        fullName: '',
        businessName: noteLine(body, 'Business name'),
        phone: noteLine(body, 'Phone'),
        email: noteLine(body, 'Email'),
        ref: noteLine(body, 'Reference'),
      };
      if (!isTestData(entry)) stores += 1;
    } else if (
      body.indexOf('TYPE: Fan') !== -1 ||
      body.indexOf('TYPE: FundKit interest') !== -1 ||
      body.indexOf('TYPE: DISRUPT Summit interest') !== -1
    ) {
      const entry = {
        stage: '',
        realName: '',
        fullName: noteLine(body, 'Full name'),
        businessName: '',
        phone: noteLine(body, 'Phone'),
        email: noteLine(body, 'Email'),
        ref: noteLine(body, 'Reference'),
      };
      if (!isTestData(entry)) fans += 1;
    }
  }

  // 3) Group and rank. Rank inside a city is by score, high first.
  const groups = BOARD_CITIES.concat([ELSEWHERE]).map(function (city) {
    const entries = artists
      .filter(function (a) { return a.group === city; })
      .sort(function (a, b) { return b.score - a.score; })
      .map(function (a) { return { stage: a.stage, city: a.city, score: a.score }; });
    return { city: city, entries: entries };
  });

  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    totals: {
      submissions: artists.length,
      fans: fans,
      stores: stores,
      cities: citySet.size,
    },
    groups: groups,
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'GET only.' });
    return;
  }

  const now = Date.now();
  if (cache.payload && now - cache.at < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
    res.status(200).json(cache.payload);
    return;
  }

  const token = process.env.GHL_PRIVATE_TOKEN;
  const locationId = process.env.GHL_LOCATION_ID;
  if (!token || !locationId) {
    res.status(500).json({ ok: false, error: 'The board is not connected yet.' });
    return;
  }

  try {
    const payload = await buildBoard(token, locationId);
    cache = { at: Date.now(), payload: payload };
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
    res.status(200).json(payload);
  } catch (err) {
    // A stale board beats a broken board.
    if (cache.payload) {
      res.status(200).json(cache.payload);
      return;
    }
    res.status(502).json({ ok: false, error: 'The board could not be read just now.' });
  }
};
