/**
 * Maya — the representative door for Rap Snacks, for personal agents.
 *
 * GET /api/agent
 *
 * A plain JSON door any personal assistant can read when its person
 * asks about Rap Snacks, about We Got Next, or about Maya herself:
 * what the company is, who its representative is and the languages
 * she speaks, a short list of real products from the company's own
 * store with their store prices and links, live proof counted from
 * the same board the public watches, the doors a person can walk
 * through, and the way to close.
 *
 * Live proof is read from this site's own public board door
 * (/api/board), so the totals quoted here are the totals the board
 * shows. Nothing is hard coded and nothing is invented: when the
 * board cannot be read, the proof block says so plainly and carries
 * no numbers at all.
 *
 * Product names, prices, and links were read from the company's own
 * store at rapsnacks.net on 2027-01-02. They are the store's own
 * prices, not an offer made here.
 *
 * Privacy: the payload carries no contact email or phone of any
 * individual. The only number in it is the public booking line.
 *
 * Responses are cached in memory for 45 seconds, matching the
 * board, so a room full of assistants asking at once still reads
 * as one light touch on the board.
 */

const SITE = 'https://rap-snacks.suddenimpactagency.io';
const BOARD_URL = SITE + '/live';
const BOARD_API = SITE + '/api/board';
const BOOKING_PHONE = '+1 302-618-3977';
const CACHE_MS = 45000;

const LANGUAGES = ['English', 'Spanish', 'Mandarin', 'Hindi', 'Arabic', 'French', 'Portuguese', 'Russian', 'Indonesian', 'Urdu'];

const PRODUCTS = [
  { name: 'Rap Snacks Ultimate Chips Variety Box (8-Pack)', priceUSD: 18.99, url: 'https://rapsnacks.net/products/rap-snacks-ultimate-chips-variety-box-8-pack' },
  { name: 'Rap Snacks Rick Ross Boss Box (8-Pack)', priceUSD: 24.99, url: 'https://rapsnacks.net/products/rap-snacks-rick-ross-snack-box-8-pack' },
  { name: 'THE RAP SNACKS MYSTERY BOX - 18 Count', priceUSD: 39.99, url: 'https://rapsnacks.net/products/rap-snacks-mystery-box' },
  { name: 'Rap Snacks Big Back Honey Buns Box (6-pack)', priceUSD: 16.99, url: 'https://rapsnacks.net/products/rap-snacks-big-back-honey-buns-box-6-pack' },
  { name: 'Rap Snacks All In Flavor Chips 1.5oz', priceFromUSD: 1.50, url: 'https://rapsnacks.net/products/rap-snacks-all-in-flavor-chips-1-5oz-bags' },
  { name: 'Rap Snacks Bar-B-Quin With My Honey Heat 1.5oz', priceFromUSD: 1.50, url: 'https://rapsnacks.net/products/rap-snacks-bar-b-quin-with-my-honey-heat-1-5oz-25-bags' },
];

let cache = { at: 0, payload: null };

function doors() {
  return [
    {
      id: 'fan',
      name: 'Join the movement',
      forWhom: 'Fans',
      what: 'Fans join the movement, get first word on drops, events, and the We Got Next tour, and back the artists they believe in on the live board.',
      where: SITE + '/',
    },
    {
      id: 'artist',
      name: 'Enter We Got Next',
      forWhom: 'Artists',
      what: 'Artists enter We Got Next by talking with Maya on the home page. Every entry is saved with a reference and lands on the live board, ranked by city: Atlanta, Philadelphia, New York, Detroit, Chicago, and Miami.',
      where: SITE + '/',
    },
    {
      id: 'store',
      name: 'Stock Rap Snacks',
      forWhom: 'Stores and distributors',
      what: 'Stores and distributors ask about carrying Rap Snacks. Every real inquiry is saved with a reference and gets an answer from the sales team at the contact info given.',
      where: SITE + '/',
    },
  ];
}

async function buildPayload() {
  const payload = {
    ok: true,
    company: {
      name: 'Rap Snacks',
      description: 'Rap Snacks is the snack brand built with hip hop artists and sold in stores across the country, and the home of We Got Next, the search for the next stars across Atlanta, Philadelphia, New York, Detroit, Chicago, and Miami.',
      site: SITE,
    },
    representative: {
      name: 'Maya',
      role: 'Maya is the voice of Rap Snacks. She talks with each customer in their own language, takes We Got Next entries and store inquiries, and answers for the company around the clock.',
      languages: LANGUAGES,
      talkToHer: SITE + '/',
    },
    products: PRODUCTS,
    proof: {
      live: false,
      totals: null,
      note: 'The live count could not be read at this moment, so no numbers are quoted. The board itself is public and always open.',
      board: BOARD_URL,
    },
    doors: doors(),
    closing: {
      talkToMaya: {
        label: 'Talk to Maya now',
        url: SITE + '/',
        what: 'A live conversation with Maya, the company representative, for fans, artists, and stores.',
      },
      bookACall: {
        label: 'Book 20 minutes with Don',
        contactName: 'Michelle',
        phone: BOOKING_PHONE,
        what: 'Michelle answers the booking line, takes full intake, and books a 20 minute call with Don, the owner of the agency that built and runs this system.',
      },
      storeInquiry: {
        label: 'Send a store inquiry',
        url: SITE + '/',
        what: 'Stores can send their inquiry through the store door on the home page and get a reference on the spot.',
      },
    },
  };

  try {
    const r = await fetch(BOARD_API);
    if (r.ok) {
      const board = await r.json();
      if (board && board.ok && board.totals) {
        payload.proof = {
          live: true,
          totals: board.totals,
          updatedAt: board.updatedAt || new Date().toISOString(),
          note: 'These numbers are live. They are counted from real entries, fans, and stores saved through this system, and they match the public board at the link below.',
          board: BOARD_URL,
        };
      }
    }
  } catch (e) {
    // The door still answers. The proof block stays honest and
    // carries no numbers it could not read.
  }
  return payload;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'GET only.' });
    return;
  }

  const now = Date.now();
  if (cache.payload && now - cache.at < CACHE_MS) {
    res.setHeader('Cache-Control', 'public, s-maxage=45, stale-while-revalidate=30');
    res.status(200).json(cache.payload);
    return;
  }

  const payload = await buildPayload();
  cache = { at: Date.now(), payload: payload };
  res.setHeader('Cache-Control', 'public, s-maxage=45, stale-while-revalidate=30');
  res.status(200).json(payload);
};
