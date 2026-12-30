/**
 * Rap Snacks demo funnel — form submit endpoint.
 *
 * POST /api/submit  (JSON body from the funnel page form)
 *
 * Creates, in HighLevel (the CRM), in the Partner Program sub-account:
 *   1. a contact (name, phone, email, city) tagged "rap-snacks-demo"
 *   2. a note on that contact carrying the full submission detail
 *   3. an opportunity in the SIA Prospecting pipeline at "New Prospect",
 *      named for the artist / business
 *
 * Credentials come from environment variables ONLY — never hardcode a key:
 *   GHL_PRIVATE_TOKEN  Private Integration token for the Partner location
 *   GHL_LOCATION_ID    the Partner Program location id
 *
 * Returns JSON: { ok: true, ref, contactId, opportunityId }
 *          or   { ok: false, error } with a message the page can show.
 */

const GHL_BASE = 'https://services.leadconnectorhq.com';
const GHL_VERSION = '2021-07-28';

// SIA Prospecting pipeline (Partner Program location) — read live 2026-12-30.
const PIPELINE_ID = '2jLJ4RUhCV6PVb58lL0N';
const FIRST_STAGE_ID = 'c5553071-3508-4b51-a987-8987b7ecb814'; // "New Prospect"
const TAG = 'rap-snacks-demo';
const SOURCE = 'Rap Snacks demo funnel';

function s(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

async function ghl(path, token, locationId, body) {
  const res = await fetch(GHL_BASE + path, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      Version: GHL_VERSION,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* keep raw text */ }
  if (!res.ok) {
    const msg = (json && (json.message || json.error)) || text.slice(0, 200) || res.statusText;
    throw new Error('HighLevel ' + res.status + ': ' + msg);
  }
  return json || {};
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'POST only.' });
    return;
  }

  const token = process.env.GHL_PRIVATE_TOKEN;
  const locationId = process.env.GHL_LOCATION_ID;
  if (!token || !locationId) {
    res.status(500).json({
      ok: false,
      error: 'The demo CRM is not connected yet (missing GHL_PRIVATE_TOKEN / GHL_LOCATION_ID). Your submission was not saved — please use the email option instead.',
    });
    return;
  }

  let data = req.body;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch (e) { data = {}; }
  }
  data = data || {};

  const type = s(data.type) === 'biz' ? 'biz' : 'artist';

  let firstName = '', lastName = '', phone = '', email = '', city = '';
  let displayName = '', detailLines = [];

  if (type === 'artist') {
    const realName = s(data.real_name);
    const parts = realName.split(/\s+/).filter(Boolean);
    firstName = parts[0] || '';
    lastName = parts.slice(1).join(' ');
    phone = s(data.phone);
    email = s(data.email);
    city = s(data.city);
    displayName = s(data.stage_name) || realName;
    detailLines = [
      'TYPE: Artist submission (Rap Snacks demo funnel)',
      'Stage name: ' + (s(data.stage_name) || '-'),
      'Real name: ' + (realName || '-'),
      'City: ' + (city || '-'),
      'Phone: ' + (phone || '-'),
      'Email: ' + (email || '-'),
      'Instagram: ' + (s(data.ig_handle) || '-') + ' (' + (s(data.ig_followers) || '0') + ' followers)',
      'TikTok: ' + (s(data.tt_handle) || '-') + ' (' + (s(data.tt_followers) || '0') + ' followers)',
      'Other socials: ' + (s(data.other_socials) || '-'),
      'Music links: ' + (s(data.music_links) || '-'),
      'Why you: ' + (s(data.why_you) || '-'),
    ];
    if (!displayName || !phone || !email) {
      res.status(400).json({ ok: false, error: 'Missing a name, phone, or email — Nova would not let that slide either. Fill them in and send again.' });
      return;
    }
  } else {
    const contactName = s(data.biz_contact);
    const parts = contactName.split(/\s+/).filter(Boolean);
    firstName = parts[0] || '';
    lastName = parts.slice(1).join(' ');
    phone = s(data.biz_phone);
    email = s(data.biz_email);
    city = s(data.biz_location);
    displayName = s(data.biz_name) || contactName;
    detailLines = [
      'TYPE: Store / distributor inquiry (Rap Snacks demo funnel)',
      'Business name: ' + (s(data.biz_name) || '-'),
      'Location: ' + (city || '-'),
      'Contact name: ' + (contactName || '-'),
      'Phone: ' + (phone || '-'),
      'Email: ' + (email || '-'),
      'Need: ' + (s(data.biz_need) || '-'),
      'Notes: ' + (s(data.biz_notes) || '-'),
    ];
    if (!displayName || !phone || !email) {
      res.status(400).json({ ok: false, error: 'Missing a business name, phone, or email. Fill them in and send again.' });
      return;
    }
  }

  const digits = phone.replace(/\D/g, '');
  const ref = 'RSN-' + (digits.slice(-6) || Math.floor(100000 + Math.random() * 900000));
  detailLines.push('Reference: ' + ref);

  try {
    // 1) Contact. Tags cannot ride on contact create in this API surface,
    //    so the tag is added in its own call right after.
    const contactResp = await ghl('/contacts/', token, locationId, {
      locationId,
      firstName,
      lastName,
      name: type === 'artist' ? (s(data.real_name) || displayName) : s(data.biz_contact),
      email,
      phone,
      city,
      source: SOURCE,
    });
    const contact = contactResp.contact || contactResp;
    const contactId = contact.id;
    if (!contactId) throw new Error('HighLevel did not return a contact id.');

    // 2) Tag.
    await ghl('/contacts/' + contactId + '/tags', token, locationId, { tags: [TAG] });

    // 3) Full submission detail as a note on the contact.
    await ghl('/contacts/' + contactId + '/notes', token, locationId, {
      body: detailLines.join('\n'),
    });

    // 4) Opportunity at the first stage of the SIA Prospecting pipeline.
    const oppResp = await ghl('/opportunities/', token, locationId, {
      locationId,
      pipelineId: PIPELINE_ID,
      pipelineStageId: FIRST_STAGE_ID,
      contactId,
      name: displayName + ' — Rap Snacks demo (' + ref + ')',
      status: 'open',
      source: SOURCE,
    });
    const opportunity = oppResp.opportunity || oppResp;

    res.status(200).json({
      ok: true,
      ref,
      contactId,
      opportunityId: opportunity.id || null,
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: 'The CRM did not take that one: ' + (err.message || 'unknown error') + ' — please use the email option so nothing gets lost.',
    });
  }
};
