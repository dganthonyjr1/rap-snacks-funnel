# Rap Snacks — We Got Next LIVE board — deploy sheet

Built 2026-12-31. Adds a live public submissions board at
**https://rap-snacks.suddenimpactagency.io/live** on the existing
`rap-snacks-funnel` Vercel project (same repo, same domain as the funnel).

## Upload list (repo paths, then redeploy)

- `live.html` — NEW. The live page: header + live counters, the board,
  Maya + the artist form, the shop section, the fan door strip, the
  "What was broken / What is running now" section, the value / why /
  when section with the Michelle call door, the results film, the
  store door strip, footer.
- `api/board.js` — NEW. `GET /api/board`. Reads the same system the
  intake writes to (same env vars, same location), returns the public
  board JSON: totals + per-city stage name / city / score. In-memory
  cache 45s; the page polls every 30s. Public entries carry stage
  name, city, and score only — no phone or email ever leaves in the
  response (verified by test).
- `api/_intake.js` — CHANGED, one addition: every save now also gets
  the tag `rap-snacks-live` (the live-window marker, constant
  `LIVE_TAG`). Nothing else in the writer changed — same contacts,
  notes, opportunities, confirmation email, and SMS-off behavior.
- `vercel.json` — NEW, one rewrite so `/live` serves `live.html`:
  `{ "rewrites": [{ "source": "/live", "destination": "/live.html" }] }`

No other files change. `index.html`, `api/submit.js`, and
`api/anam-webhook.js` are untouched.

## Environment variables

**No new env vars.** `api/board.js` reuses the two already set on the
project in Production:

- `GHL_PRIVATE_TOKEN` (already set)
- `GHL_LOCATION_ID` (already set)

## How the board stays honest

- A submission counts only if its contact carries the `rap-snacks-live`
  marker tag. Every save through the form or Maya gets that tag
  automatically once the changed `_intake.js` above is deployed.
- All earlier proof entries (references RSN-102004 through RSN-103002)
  predate the marker and can never appear. The endpoint also excludes
  that reference range and anything carrying test/example data as a
  second lock.
- Consequence to expect: right after deploy the board honestly reads
  zero until the first real submission lands through the live page or
  the funnel. That is the design — the window opens today.
- Score = completeness (12 checkpoints × 5) + stated reach (Instagram
  + TikTok follower counts the artist stated, log-scaled, 40 max).
  The page labels it "stated numbers, not verified."

## Shop section facts (verified on rapsnacks.net, 2026-12-31)

- Lil Baby — All In Chips → /products/rap-snacks-all-in-flavor-chips-1-5oz-bags — "from $1.50" (variant prices $1.50 / $13.99 / $25.00)
- Big Back Honey Buns Box (6-pack) → /products/rap-snacks-big-back-honey-buns-box-6-pack — $16.99
- Icon Ramen — Master P Gumbo Cup → /products/rap-snacks-creamy-chicken-gumbo-ramen-master-p-2-25oz-cup — $2.50
- Oowee Wildberry Gummy Worms (6-pack) → /products/rap-snacks-oowee-wildberry-gummy-worms-6-pack-1 — $6.00
- All four product pages and all four product images returned HTTP 200.
- Note: no Oowee Lemonade product or collection is sold on
  rapsnacks.net today (full 147-product catalog and all collections
  checked). The fourth card therefore uses the real Oowee product
  that exists — the Wildberry Gummy Worms 6-pack — at its verified
  price, instead of a dead lemonade link.

## Verification done locally (2026-12-31)

- `node --check` passes on `api/board.js` and the changed `api/_intake.js`; `vercel.json` parses.
- Mocked end-to-end harness (stubbed fetch, removed after the run):
  21/21 checks passed — totals, city grouping and order, score math
  (100 for a complete 105k-reach entry, 35 for a partial no-socials
  entry), proof-range and example-data exclusions, no phone/email in
  the JSON, notes never read for unmarked contacts, cache behavior,
  and the intake tags call carrying `rap-snacks-live`.
- Folder served locally: `live.html` returns 200 and contains the
  Maya embed (same agent id as the funnel homepage), the board poll,
  the film player, all four shop links, the fan/store door strips,
  both new sections, and the tel: door for Michelle. No AR mention
  anywhere on the page; the platform is never named in page copy or
  in the new endpoint's comments.

## After deploy, first checks

1. Open https://rap-snacks.suddenimpactagency.io/live — counters read
   zero, all seven city groups render, Maya loads.
2. Submit one real-format artist entry through the live page form;
   within about a minute it should appear on the board under its
   city with a score, and the submissions counter moves to 1.
3. `GET https://rap-snacks.suddenimpactagency.io/api/board` returns
   `{ ok: true, totals, groups }`.

---

# Rap Snacks — THE MIRROR — deploy addition

Built 2026-12-31. Adds **https://rap-snacks.suddenimpactagency.io/mirror**
— the page that walks the founder through his own company twice: five
stops, each pairing the real state of a door on rapsnacks.net today
(quoted from the verified 34-point audit, with a "See it on your own
site" link to the real page) against the same door running on this
funnel. It carries a live counter strip and a live board summary fed
by `/api/board`, the Maya embed under "Do not take our word for any
of this. Ask her.", and the value / why / when close with the
Michelle tel: door.

## Upload list (repo paths, then redeploy)

- `mirror.html` — NEW. The Mirror page.
- `vercel.json` — CHANGED, one rewrite added next to the existing
  `/live` one so `/mirror` serves `mirror.html`:
  `{ "source": "/mirror", "destination": "/mirror.html" }`

No other files change. No new env vars — the page reads the existing
`/api/board`. The board permission fix (contacts read on the funnel's
account key) is already live in the account, so the counters and the
board summary read real numbers with nothing else needed.

## Verification done locally (2026-12-31)

- Folder served locally with `/api/board` mocked (mock created for
  the test, removed after): `mirror.html` returns HTTP 200; the
  inline script executed against the mock in Node — 9/9 checks
  passed: counters populate (submissions / fans / stores), "last
  read" stamp sets, per-city counts render for all six We Got Next
  cities (Atlanta, Philadelphia, New York, Detroit, Chicago, Miami),
  and no "Everywhere else" tile renders when its count is zero.
- All five "See it on your own site" links returned HTTP 200 today:
  rapsnacks.net homepage, instagram.com/officialrapsnacks,
  /pages/distributor-application, /pages/special-offer,
  /pages/contact-us.
- Maya embed present with the same agent id as the funnel homepage;
  the Michelle door is `tel:+13026183977`; no platform name anywhere
  in the page copy or code; no AR mention; no pricing.

---

# Rap Snacks — PROOF WALL — deploy addition

Built 2026-12-31, same finish pass as the RapStar Mirror.

## Upload list (repo paths, then redeploy)

- `live.html` — CHANGED, additions only: one proof wall style block and
  one card section before the footer carrying the ten name SIA client
  roster (Q&Q Transportation; A.L.F.A. Angel Legal Funding Advances;
  Blessings Entertainment; Hit Nation Empire; Kim Friedman Real Estate
  under the Barbara Corcoran brand; DJLo; JobBidder; ImpactEm; Gentle
  Transitions Vet; the Wildwood Chamber of Commerce and the NJ Tourism
  Board) under the heading "Built by the team these names already
  trust". Names only, no claims, no numbers, no pricing. Nothing else
  in the page touched; every inline script still parses clean.
