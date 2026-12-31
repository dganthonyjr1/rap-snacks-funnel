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
 * Three doors, one writer:
 *   type "artist" — Artist submission (bag pitch / We Got Next entry)
 *   type "biz"    — Store / distributor inquiry
 *   type "fan"    — Fan who scanned a bag (name, phone, email, city,
 *                   favorite artist). A fan save whose interest field
 *                   names FundKit or DISRUPT is written as its own note
 *                   type (FundKit interest / DISRUPT Summit interest),
 *                   never folded into another door.
 *
 * SMS consent: the form's checkbox and Maya's spoken ask both arrive
 * here as sms_consent (boolean true, or the string "true" / "yes").
 * The answer and the UTC timestamp of the save are written on the
 * contact note ("SMS consent: YES / no" + "SMS consent recorded:"),
 * and a YES also earns the contact the "sms-consent" tag so the
 * texting list can be pulled in one filter. Texts only ever go to a
 * YES. Consent capture is live in this demo; sending stays off until
 * the brand has its own sending number (SMS_CONFIRMATIONS_ENABLED
 * below stays false and gates every send).
 *
 * After a successful save it also sends the visitor a themed
 * confirmation email in Rap Snacks' own brand colors through the
 * HighLevel conversations API (POST /conversations/messages). SMS
 * confirmations are OFF — Don's call, 2026-12-30 (see
 * SMS_CONFIRMATIONS_ENABLED below): the save flow never attempts a
 * text, and notify.sms always reports "skipped". Messaging is a
 * follow-on, never a blocker: a failed send never fails the save.
 * The outcome rides back in the resolved value as notify:
 * { email, sms } with "sent" | "failed" | "skipped" (skipped = the
 * channel is off, or the contact has no address for it).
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
// Live-window marker for the public We Got Next board (api/board.js):
// every save from the live build onward carries this tag, and the
// board only counts saves that carry it, so earlier proof entries
// never appear on the public board.
const LIVE_TAG = 'rap-snacks-live';
const SOURCE = 'Rap Snacks demo funnel';

// Featured snack image carried by the confirmation email, so it
// stands out. Rap Snacks' homepage hero leads with a merch /
// gift-basket drop rather than a single snack, and their newest artist
// drop (Meek Mill "Dreams & Nightmares" All In Hot Ranch, Dec 18, 2026)
// is not sold in their Shopify store, so this is the newest product
// actually on rapsnacks.net: the Big Back Honey Buns Box (6-pack),
// published 2026-12-08. The URL is that product's own featured image on
// Rap Snacks' Shopify CDN, verified live (HTTP 200, image content
// type) on 2026-12-30.
const FEATURED_SNACK_NAME = 'Rap Snacks Big Back Honey Buns Box (6-pack)';
const FEATURED_SNACK_IMAGE_URL = 'https://cdn.shopify.com/s/files/1/0024/2837/1017/files/5_eaa6023f-5806-42d8-a89f-9bd999d2c9a0.png?v=1793042656';

// SMS confirmations are OFF — Don's call, 2026-12-30. The wow is the
// themed email below; the email itself tells the reader this same
// confirmation can also arrive by text the moment the conversation
// ends, and it just needs to be switched on. While this is false the
// save flow never attempts an SMS and notify.sms reports "skipped".
// Flip it to true to re-enable the text send in sendConfirmations().
const SMS_CONFIRMATIONS_ENABLED = false;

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
 * Sends the visitor their confirmation email through the HighLevel
 * conversations API: a fully themed HTML email in Rap Snacks' own
 * brand, matching the funnel page — black background (#050505), dark
 * panels (#151718 / #1a1c20), their amber-to-gold gradient (#dd8a0d
 * → #e8c100) on the header band and the reference pill, a thin red
 * accent strip (#d20000), light text (#e8e9eb), and the featured
 * snack image (FEATURED_SNACK_IMAGE_URL) prominent under the header.
 * Table-based layout, inline styles only, so email clients render it
 * as built.
 *
 * Timing: Nova calls her save tool at her closing step, so on the
 * voice path this email fires as the conversation ends — inside the
 * one-minute window with room to spare. The form path fires right
 * after the submit saves. No separate timing mechanism is needed.
 *
 * SMS is OFF (SMS_CONFIRMATIONS_ENABLED): no text is attempted, and
 * the sms status reports "skipped". The email's closing line tells
 * the reader the same confirmation can also arrive by text the
 * moment the conversation ends — it just needs to be switched on.
 *
 * Follow-on only: this function never throws. The email is "sent",
 * "failed", or "skipped" (no email address on the contact).
 *
 * Returns { email: "sent"|"failed"|"skipped", sms: "skipped" }.
 */
async function sendConfirmations({ token, contactId, type, ref, firstName, email, phone }) {
  const subject = 'You are in, your Rap Snacks demo submission ' + ref;
  const greeting = 'Hi ' + (firstName || 'there') + ',';
  const refCaption = type === 'biz'
    ? 'Your Rap Snacks demo inquiry reference'
    : type === 'fan'
      ? 'Your Rap Snacks fan signup reference'
      : 'Your Rap Snacks demo submission reference';
  const bodyLine = type === 'biz'
    ? 'The team has your restock and sales inquiry in their system and reviews every real one. If it fits, the team reaches out on the contact info you gave.'
    : type === 'fan'
      ? 'You scanned the bag, and now the brand can actually reach you. When a new flavor drops, an artist bag lands, or Rap Snacks comes to your city, you hear it from the team on the contact info you gave.'
      : 'The team has your submission in their system and reviews every real one. If it fits, the team reaches out on the contact info you gave.';
  const thanksLine = type === 'biz' ? 'Thanks for reaching out.' : type === 'fan' ? 'Thanks for riding with the culture.' : 'Thanks for stepping up.';
  const textLine = 'This same confirmation can also arrive by text the moment your conversation ends, it just needs to be switched on.';
  // Every link in this email carries the visitor's reference and UTM
  // tags, so a click traces back to this exact person through the
  // whole follow up sequence.
  const boardUrl = 'https://rap-snacks.suddenimpactagency.io/live?ref=' + encodeURIComponent(ref)
    + '&amp;utm_source=confirmation_email&amp;utm_medium=email&amp;utm_campaign=confirmation';
  const font = 'font-family:Arial,Helvetica,sans-serif;';
  const gradient = 'background-color:#dd8a0d;background:linear-gradient(135deg,#dd8a0d 30%,#e8c100);';

  // Themed HTML email: tables and inline styles only, no external CSS.
  const html = ''
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0;padding:0;background-color:#050505;">'
    + '<tr><td align="center" style="padding:24px 12px;">'
    + '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#151718;border:1px solid #323333;border-radius:14px;">'
    // Header band in their amber-to-gold gradient (solid amber fallback).
    + '<tr><td align="center" bgcolor="#dd8a0d" style="' + gradient + 'padding:22px 24px;border-radius:14px 14px 0 0;">'
    + '<span style="' + font + 'font-size:20px;font-weight:800;letter-spacing:0.14em;color:#ffffff;text-transform:uppercase;">YOUR FACE. YOUR FLAVOR. YOUR BAG.</span>'
    + '</td></tr>'
    // Thin red accent strip under the band — their red, used sparingly.
    + '<tr><td bgcolor="#d20000" style="background-color:#d20000;height:4px;line-height:4px;font-size:4px;">&nbsp;</td></tr>'
    // Featured snack image, prominent under the header.
    + '<tr><td align="center" style="padding:24px 24px 4px;">'
    + '<img src="' + FEATURED_SNACK_IMAGE_URL + '" alt="' + escapeHtml(FEATURED_SNACK_NAME) + '" width="480" style="display:block;max-width:480px;width:100%;height:auto;border-radius:10px;" />'
    + '</td></tr>'
    // Greeting, headline, and the reference caption.
    + '<tr><td style="padding:16px 32px 0;">'
    + '<p style="' + font + 'font-size:16px;color:#e8e9eb;margin:0 0 10px;">' + escapeHtml(greeting) + '</p>'
    + '<p style="' + font + 'font-size:30px;font-weight:900;color:#e8e9eb;margin:0;">You are in</p>'
    + '<p style="' + font + 'font-size:14px;color:#919da9;margin:8px 0 0;">' + escapeHtml(refCaption) + ':</p>'
    + '</td></tr>'
    // The reference number, big, on their gradient.
    + '<tr><td align="center" style="padding:14px 32px 4px;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
    + '<td align="center" bgcolor="#dd8a0d" style="' + gradient + 'border-radius:999px;padding:12px 30px;">'
    + '<span style="' + font + 'font-size:26px;font-weight:900;letter-spacing:0.08em;color:#ffffff;">' + escapeHtml(ref) + '</span>'
    + '</td></tr></table>'
    + '</td></tr>'
    // Live board button, carrying the reference and UTM tags.
    + '<tr><td align="center" style="padding:16px 32px 0;">'
    + '<a href="' + boardUrl + '" style="' + font + 'display:inline-block;background-color:#1a1c20;border:1px solid #dd8a0d;border-radius:999px;padding:10px 24px;font-size:14px;font-weight:700;color:#e8c100;text-decoration:none;">Watch the live board</a>'
    + '</td></tr>'
    // Body: the team has it, reviews every real one, reaches out.
    + '<tr><td style="padding:14px 32px 0;">'
    + '<p style="' + font + 'font-size:16px;line-height:1.5;color:#e8e9eb;margin:0 0 12px;">' + escapeHtml(bodyLine) + '</p>'
    + '<p style="' + font + 'font-size:16px;line-height:1.5;color:#e8e9eb;margin:0;">' + escapeHtml(thanksLine) + '</p>'
    + '</td></tr>'
    // Closing line: the text confirmation exists, just switched off.
    + '<tr><td style="padding:22px 32px 28px;">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#1a1c20;border:1px solid #323333;border-radius:10px;">'
    + '<tr><td align="center" style="padding:14px 18px;">'
    + '<span style="' + font + 'font-size:13px;line-height:1.5;color:#919da9;">' + escapeHtml(textLine) + '</span>'
    + '</td></tr></table>'
    + '</td></tr>'
    + '</table>'
    + '</td></tr>'
    + '</table>';

  const smsText = 'You are in. Your Rap Snacks demo submission reference is ' + ref + '. The team has it in their system and reviews every real one. If it fits, they reach out here.';

  async function attempt(channel) {
    try {
      if (channel === 'email') {
        if (!email) return 'skipped';
        // emailTo is required in practice: without it the API rejects
        // the send with "Unable to send e-mail, contact's e-mail is
        // invalid" (proven live 2026-12-31, error code
        // CONVERSATIONS_MSG_INVALID_EMAIL), even when the contact
        // carries a valid address. With emailTo set to the contact's
        // own address the same call returns 201, queued. emailTo must
        // match the contact's primary or additional email exactly, or
        // the API rejects it with CONVERSATIONS_MSG_INVALID_EMAILTO.
        await ghl('/conversations/messages', token, {
          type: 'Email',
          contactId,
          emailTo: email,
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

  const emailStatus = await attempt('email');
  // SMS is off unless SMS_CONFIRMATIONS_ENABLED is flipped on — while
  // it is off, no text is attempted and the channel reports "skipped".
  const smsStatus = SMS_CONFIRMATIONS_ENABLED ? await attempt('sms') : 'skipped';
  return { email: emailStatus, sms: smsStatus };
}

async function createIntake(data) {
  const token = process.env.GHL_PRIVATE_TOKEN;
  const locationId = process.env.GHL_LOCATION_ID;
  if (!token || !locationId) {
    throw fail(500, 'The demo CRM is not connected yet (missing GHL_PRIVATE_TOKEN / GHL_LOCATION_ID). Your submission was not saved, please use the email option instead.');
  }

  data = data || {};
  const rawType = s(data.type);
  const type = rawType === 'biz' ? 'biz' : rawType === 'fan' ? 'fan' : 'artist';

  // SMS consent: boolean true or "true"/"yes" is a yes, anything else
  // is a no. Stamped with the save time so the consent record carries
  // its own timestamp.
  const smsConsent = data.sms_consent === true || /^(true|yes)$/i.test(s(data.sms_consent));
  const consentStamp = new Date().toISOString();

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
    // We Got Next entries carry two extra answers when Maya collected
    // them: beat ownership and tour availability. Recorded only when
    // present, so a plain bag pitch note stays exactly as before.
    if (s(data.beat_owned)) detailLines.push('Beat ownership: ' + s(data.beat_owned));
    if (s(data.availability)) detailLines.push('Availability: ' + s(data.availability));
    if (!displayName || !phone || !email) {
      throw fail(400, 'Missing a name, phone, or email, Nova would not let that slide either. Fill them in and send again.');
    }
  } else if (type === 'fan') {
    // Fan door: a bag scan ends in capture, not just content. The form
    // posts fan_* names; Maya's tool posts the shared names. Accept both.
    const fanName = s(data.full_name) || s(data.fan_name) || s(data.real_name);
    const parts = fanName.split(/\s+/).filter(Boolean);
    firstName = parts[0] || '';
    lastName = parts.slice(1).join(' ');
    contactFullName = fanName;
    phone = s(data.phone) || s(data.fan_phone);
    email = s(data.email) || s(data.fan_email);
    city = s(data.city) || s(data.fan_city);
    displayName = fanName;
    const interest = s(data.interest);
    // FundKit and DISRUPT interest are their own note types, never
    // folded into the plain fan signup.
    const noteType = /fundkit/i.test(interest)
      ? 'TYPE: FundKit interest (Rap Snacks demo funnel)'
      : /disrupt/i.test(interest)
        ? 'TYPE: DISRUPT Summit interest (Rap Snacks demo funnel)'
        : 'TYPE: Fan, bag scan signup (Rap Snacks demo funnel)';
    detailLines = [
      noteType,
      'Full name: ' + (fanName || '-'),
      'City: ' + (city || '-'),
      'Phone: ' + (phone || '-'),
      'Email: ' + (email || '-'),
      'Favorite artist: ' + (s(data.favorite_artist) || '-'),
    ];
    if (interest) detailLines.push('Interest: ' + interest);
    if (!displayName || !phone || !email) {
      throw fail(400, 'Missing your name, phone, or email, Maya would not let that slide either. Fill them in and send again.');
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
  detailLines.push('SMS consent: ' + (smsConsent ? 'YES' : 'no'));
  detailLines.push('SMS consent recorded: ' + consentStamp);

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
      ghl('/contacts/' + contactId + '/tags', token, { tags: smsConsent ? [TAG, LIVE_TAG, 'sms-consent'] : [TAG, LIVE_TAG] }),
      ghl('/contacts/' + contactId + '/notes', token, {
        body: detailLines.join('\n'),
      }),
      ghl('/opportunities/', token, {
        locationId,
        pipelineId: PIPELINE_ID,
        pipelineStageId: FIRST_STAGE_ID,
        contactId,
        name: displayName + ', Rap Snacks demo (' + ref + ')',
        status: 'open',
        source: SOURCE,
      }),
    ]);
    const opportunity = oppResp.opportunity || oppResp;
    opportunityId = opportunity.id || null;
  } catch (err) {
    if (err.status) throw err;
    throw fail(502, 'The CRM did not take that one: ' + (err.message || 'unknown error') + ', please use the email option so nothing gets lost.');
  }

  // Confirmation email to the visitor (SMS is off — see
  // SMS_CONFIRMATIONS_ENABLED). Follow-on only: whatever happens
  // here, the save above already succeeded and still succeeds.
  const notify = await sendConfirmations({ token, contactId, type, ref, firstName, email, phone });

  return { ref, contactId, opportunityId, notify };
}

module.exports = { createIntake };
