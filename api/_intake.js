/**
 * Shared intake writer for the Rap Snacks demo funnel.
 *
 * Used by both entry points:
 *   - api/submit.js       (the page form)
 *   - api/anam-webhook.js (Nova's Anam webhook tool, called mid-conversation)
 *
 * Takes one intake object (same field names the form posts) and creates, in
 * HighLevel (the CRM), in the Partner Program sub-account:
 *   1. a contact (name, phone, email, city) tagged "rap-snacks-demo"
 *   2. a note on that contact carrying the full submission detail
 *   3. an opportunity in the SIA Prospecting pipeline at "New Prospect",
 *      named for the artist / business
 *
 * After a successful save it also sends the visitor a confirmation email
 * and a confirmation text through the HighLevel conversations API
 * (POST /conversations/messages). Messaging is a follow-on, never a
 * blocker: a failed send never fails the save. The outcome rides back in
 * the resolved value as notify: { email, sms } with "sent" | "failed" |
 * "skipped" (skipped = the contact has no address for that channel).
 *
 * Credentials come from environment variables ONLY — never hardcode a key:
 *   GHL_PRIVATE_TOKEN  Private Integration token for the Partner location
 *   GHL_LOCATION_ID    the Partner Program location id
 *
 * Resolves { ref, contactId, opportunityId, notify }.
 * Throws an Error with .status (HTTP-style) and .clientMessage (safe to show
 * or speak) on missing config, validation failure, or a HighLevel failure.
 */

const GHL_BASE = 'https://services.leadconnectorhq.com';
const GHL_VERSION = '2021-07-28';
// The conversations/messages endpoint is documented under this version.
const GHL_CONVERSATIONS_VERSION = '2021-04-15';

// SIA Prospecting pipeline (Partner Program location) — read live 2026-12-30.
const PIPELINE_ID = '2jLJ4RUhCV6PVb58lL0N';
const FIRST_STAGE_ID = 'c5553071-3508-4b51-a987-8987b7ecb814'; // "New Prospect"
const TAG = 'rap-snacks-demo';
const SOURCE = 'Rap Snacks demo funnel';

// Featured snack image carried by the confirmation email and text, so
// both stand out. Rap Snacks' homepage hero leads with a merch /
// gift-basket drop rather than a single snack, and their newest artist
// drop (Meek Mill "Dreams & Nightmares" All In Hot Ranch, Dec 18, 2026)
// is not sold in their Shopify store, so this is the newest product
// actually on rapsnacks.net: the Big Back Honey Buns Box (6-pack),
// published 2026-12-08. The URL is that product's own featured image on
// Rap Snacks' Shopify CDN, verified live (HTTP 200, image content
// type) on 2026-12-30.
const FEATURED_SNACK_NAME = 'Rap Snacks Big Back Honey Buns Box (6-pack)';
const FEATURED_SNACK_IMAGE_URL = 'https://cdn.shopify.com/s/files/1/0024/2837/1017/files/5_eaa6023f-5806-42d8-a89f-9bd999d2c9a0.png?v=1793042656';

function s(v) {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function fail(status, clientMessage) {
  const err = new Error(clientMessage);
  err.status = status;
  err.clientMessage = clientMessage;
  return err;
}

async function ghl(path, token, body, version) {
  const res = await fetch(GHL_BASE + path, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      Version: version || GHL_VERSION,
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

function escapeHtml(v) {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Sends the visitor their confirmation email and text through the
 * HighLevel conversations API. Both carry Rap Snacks' featured snack
 * image (FEATURED_SNACK_IMAGE_URL): the email shows it at the top of
 * the HTML body, and the text sends it as an MMS attachment (the
 * send-a-new-message operation accepts an attachments array of URLs
 * on an SMS send). Follow-on only: each channel is attempted
 * independently, failures are swallowed into a status word, and this
 * function never throws. A channel with no address on the contact is
 * "skipped" without any API call.
 *
 * Returns { email: "sent"|"failed"|"skipped", sms: same }.
 */
async function sendConfirmations({ token, contactId, type, ref, firstName, email, phone }) {
  const subject = 'You are in — your Rap Snacks demo submission ' + ref;
  const greeting = 'Hi ' + (firstName || 'there') + ',';
  const emailLines = type === 'biz'
    ? [
        greeting,
        'You are in. Your Rap Snacks demo inquiry reference is ' + ref + '.',
        'The team has your restock and sales inquiry in their system and reviews every real one. If it fits, the team reaches out on the contact info you gave.',
        'Thanks for reaching out.',
      ]
    : [
        greeting,
        'You are in. Your Rap Snacks demo submission reference is ' + ref + '.',
        'The team has your submission in their system and reviews every real one. If it fits, the team reaches out on the contact info you gave.',
        'Thanks for stepping up.',
      ];
  // Featured snack image on top, centered at about 480px wide, above
  // the "You are in" text.
  const imageHtml = '<p style="text-align:center;margin:0 0 16px;">'
    + '<img src="' + FEATURED_SNACK_IMAGE_URL + '" alt="' + escapeHtml(FEATURED_SNACK_NAME) + '" width="480" '
    + 'style="display:block;margin:0 auto;max-width:480px;width:100%;height:auto;" /></p>';
  const html = imageHtml + emailLines.map((line) => '<p>' + escapeHtml(line) + '</p>').join('');
  const smsText = 'You are in. Your Rap Snacks demo submission reference is ' + ref + '. The team has it in their system and reviews every real one. If it fits, they reach out here.';

  async function attempt(channel) {
    try {
      if (channel === 'email') {
        if (!email) return 'skipped';
        await ghl('/conversations/messages', token, {
          type: 'Email',
          contactId,
          subject,
          html,
        }, GHL_CONVERSATIONS_VERSION);
      } else {
        if (!phone) return 'skipped';
        await ghl('/conversations/messages', token, {
          type: 'SMS',
          contactId,
          message: smsText,
          // The send-a-new-message operation accepts an attachments
          // array of URLs on an SMS send, which delivers it as an MMS —
          // the featured snack picture rides with the text.
          attachments: [FEATURED_SNACK_IMAGE_URL],
        }, GHL_CONVERSATIONS_VERSION);
      }
      return 'sent';
    } catch (e) {
      return 'failed';
    }
  }

  // Independent channels, run together so Nova's webhook stays fast.
  const [emailStatus, smsStatus] = await Promise.all([attempt('email'), attempt('sms')]);
  return { email: emailStatus, sms: smsStatus };
}

async function createIntake(data) {
  const token = process.env.GHL_PRIVATE_TOKEN;
  const locationId = process.env.GHL_LOCATION_ID;
  if (!token || !locationId) {
    throw fail(500, 'The demo CRM is not connected yet (missing GHL_PRIVATE_TOKEN / GHL_LOCATION_ID). Your submission was not saved — please use the email option instead.');
  }

  data = data || {};
  const type = s(data.type) === 'biz' ? 'biz' : 'artist';

  let firstName = '', lastName = '', contactFullName = '', phone = '', email = '', city = '';
  let displayName = '', detailLines = [];

  if (type === 'artist') {
    const realName = s(data.real_name);
    const parts = realName.split(/\s+/).filter(Boolean);
    firstName = parts[0] || '';
    lastName = parts.slice(1).join(' ');
    contactFullName = realName;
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
      throw fail(400, 'Missing a name, phone, or email — Nova would not let that slide either. Fill them in and send again.');
    }
  } else {
    const contactName = s(data.biz_contact);
    const parts = contactName.split(/\s+/).filter(Boolean);
    firstName = parts[0] || '';
    lastName = parts.slice(1).join(' ');
    contactFullName = contactName;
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
      throw fail(400, 'Missing a business name, phone, or email. Fill them in and send again.');
    }
  }

  const digits = phone.replace(/\D/g, '');
  const ref = 'RSN-' + (digits.slice(-6) || Math.floor(100000 + Math.random() * 900000));
  detailLines.push('Reference: ' + ref);

  let contactId, opportunityId;
  try {
    // 1) Contact. Tags cannot ride on contact create in this API surface,
    //    so the tag is added in its own call right after.
    const contactResp = await ghl('/contacts/', token, {
      locationId,
      firstName,
      lastName,
      name: contactFullName || displayName,
      email,
      phone,
      city,
      source: SOURCE,
    });
    const contact = contactResp.contact || contactResp;
    contactId = contact.id;
    if (!contactId) throw new Error('HighLevel did not return a contact id.');

    // 2) Tag, 3) full-detail note, 4) opportunity — independent of each
    //    other once the contact exists, so they run together. That keeps
    //    the whole chain fast enough for Anam's 10-second webhook limit.
    const [, , oppResp] = await Promise.all([
      ghl('/contacts/' + contactId + '/tags', token, { tags: [TAG] }),
      ghl('/contacts/' + contactId + '/notes', token, {
        body: detailLines.join('\n'),
      }),
      ghl('/opportunities/', token, {
        locationId,
        pipelineId: PIPELINE_ID,
        pipelineStageId: FIRST_STAGE_ID,
        contactId,
        name: displayName + ' — Rap Snacks demo (' + ref + ')',
        status: 'open',
        source: SOURCE,
      }),
    ]);
    const opportunity = oppResp.opportunity || oppResp;
    opportunityId = opportunity.id || null;
  } catch (err) {
    if (err.status) throw err;
    throw fail(502, 'The CRM did not take that one: ' + (err.message || 'unknown error') + ' — please use the email option so nothing gets lost.');
  }

  // Confirmation email + text to the visitor. Follow-on only: whatever
  // happens here, the save above already succeeded and still succeeds.
  const notify = await sendConfirmations({ token, contactId, type, ref, firstName, email, phone });

  return { ref, contactId, opportunityId, notify };
}

module.exports = { createIntake };
