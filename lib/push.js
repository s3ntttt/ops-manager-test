'use strict';
// Phone notifications for the admin (Wilsent, 5 Dec 2026): when an error that "needs a look" comes in, each device the
// admin turned notifications on for gets one. Web push: the server's key pair and the devices are kept in the database
// under opsAdmin/push, which only the server can read. The keys are made the first time they are needed and never
// leave the server (only the public half goes to the phone), so there is nothing to set in Railway.
// Without the database they are kept in memory: notifications then stop after a restart until turned on again.
const crypto = require('crypto');
const webpush = require('web-push');

const PER_MESSAGE_MS = 60 * 60000;   // the same message notifies at most once an hour
const MAX_PER_HOUR = 6;              // and never more than 6 notifications an hour in all

// The "subject" tells the push service who sends. Apple's service refuses a made-up address, so it is the site's own
// address (Railway gives RAILWAY_PUBLIC_DOMAIN), unless VAPID_SUBJECT is set.
const DEFAULT_SUBJECT = process.env.VAPID_SUBJECT || (process.env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN : 'mailto:ops-manager@example.com');
function makePush({ db, subject = DEFAULT_SUBJECT, now = () => Date.now(), send, also } = {}) {
  let keys = null, devices = null, where = 'memory';
  const lastByMsg = new Map(); let sentTimes = [];
  const sendFn = send || ((sub, payload) => webpush.sendNotification(sub, payload, { TTL: 6 * 3600 }));
  const client = () => { try { const c = db && db(); return c && c.configured() ? c : null; } catch (e) { return null; } };

  async function load() {
    if (keys && devices) return;
    const c = client();
    if (c) {
      try {
        const v = (await c.get('opsAdmin/push')) || {};
        keys = v.vapid && v.vapid.publicKey && v.vapid.privateKey ? v.vapid : null;
        devices = new Map(Object.entries(v.devices || {}));
        if (!keys) { keys = webpush.generateVAPIDKeys(); await c.put('opsAdmin/push/vapid', keys); }
        where = 'database';
      } catch (e) { where = 'memory'; }
    }
    if (!keys) keys = webpush.generateVAPIDKeys();
    if (!devices) devices = new Map();
    webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
  }
  const idOf = endpoint => crypto.createHash('sha256').update(String(endpoint)).digest('hex').slice(0, 24);
  async function save(id, rec) {
    const c = client(); if (!c) return;
    try { if (rec) await c.put('opsAdmin/push/devices/' + id, rec); else await c.del('opsAdmin/push/devices/' + id); } catch (e) { /* kept in memory */ }
  }

  async function publicKey() { await load(); return keys.publicKey; }
  async function info() { await load(); return { devices: devices.size, where }; }
  async function subscribe(sub, user, ua) {
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw new Error('not a push subscription');
    await load();
    const id = idOf(sub.endpoint), rec = { sub: { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } }, user: String(user || ''), ua: String(ua || '').slice(0, 200), at: now() };
    devices.set(id, rec); await save(id, rec);
    return id;
  }
  async function unsubscribe(endpoint) { await load(); const id = idOf(endpoint); const had = devices.delete(id); await save(id, null); return had; }

  // send to every device; a device the push service says is gone (404/410) is forgotten
  async function sendAll(title, body, url) {
    await load();
    const payload = JSON.stringify({ title, body, url: url || '/admin/' });
    let sent = 0, removed = 0; const failed = [];
    for (const [id, d] of [...devices]) {
      try { await sendFn(d.sub, payload); sent++; }
      catch (e) {
        if (e && (e.statusCode === 404 || e.statusCode === 410)) { devices.delete(id); await save(id, null); removed++; }
        else failed.push(`${(d.sub.endpoint.match(/^https:\/\/([^/]+)/) || [])[1] || '?'}: ${e && e.statusCode ? 'HTTP ' + e.statusCode + ' ' : ''}${String((e && (e.body || e.message)) || e).slice(0, 160)}`);
      }
    }
    // also (Discord): the same alert, posted once, whatever happened with the phones
    const out = { sent, removed, failed, devices: devices.size };
    if (also) { try { out.discord = await also(title, body, url); } catch (e) { out.discord = 'failed: ' + e.message; } }
    return out;
  }

  // an error that needs a look: notify, unless the same message did within the hour or 6 went out this hour
  async function notifyError(e) {
    await load();
    if (!devices.size && !also) return { skipped: 'no devices' };   // with Discord on, errors still go there
    const t = now(), key = (e.kind || 'error') + '|' + e.msg;
    if (lastByMsg.has(key) && t - lastByMsg.get(key) < PER_MESSAGE_MS) return { skipped: 'same message within the hour' };
    sentTimes = sentTimes.filter(x => t - x < 3600000);
    if (sentTimes.length >= MAX_PER_HOUR) return { skipped: 'hourly limit' };
    lastByMsg.set(key, t); sentTimes.push(t);
    const who = [e.user, e.page].filter(Boolean).join(' · ');
    return sendAll('OPS Manager: needs a look', String(e.msg).slice(0, 140) + (who ? `\n${who}` : ''), '/admin/');
  }

  return { publicKey, info, subscribe, unsubscribe, sendAll, notifyError, _idOf: idOf };
}

module.exports = { makePush };
