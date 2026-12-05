// Discord alerts (Wilsent, 5 Dec 2026): the same alerts as the phone notifications, posted to one Discord channel through a
// webhook. Set the channel's webhook link in Railway as DISCORD_WEBHOOK_URL; without it nothing is posted. The link is a secret:
// anyone who has it can post into the channel, so it is never sent to the browser or written to a file.
const RE = /^https:\/\/(?:(?:ptb|canary)\.)?(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/;
const state = { lastAt: 0, lastOk: null, lastError: '', sent: 0 };

const url = (env = process.env) => String(env.DISCORD_WEBHOOK_URL || '').trim();
const configured = (env = process.env) => RE.test(url(env));
const status = (env = process.env) => ({ set: !!url(env), valid: configured(env), ...state });

// one message: a coloured box with the title, the text and a link to the Self-check page
function message(title, body, link, env = process.env) {
  const host = env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + String(env.RAILWAY_PUBLIC_DOMAIN).replace(/^https?:\/\//, '').replace(/\/$/, '') : '';
  const red = /needs a look|failing|wrong passcodes/i.test(title);
  const embed = {
    title: String(title || 'OPS Manager').slice(0, 240),
    description: String(body || '').slice(0, 3800),   // Discord allows 4096
    color: red ? 0xDC2626 : 0xD97706,
    timestamp: new Date().toISOString(),
  };
  if (host) embed.url = host + (link || '/admin/');
  // allowed_mentions: nothing in an error text (a name, "@everyone") can ping anyone
  return { username: 'OPS Manager', allowed_mentions: { parse: [] }, embeds: [embed] };
}

async function send(title, body, link, { env = process.env, fetchFn = globalThis.fetch } = {}) {
  if (!configured(env)) return url(env) ? 'not a Discord webhook link' : 'off';
  state.lastAt = Date.now();
  try {
    const r = await fetchFn(url(env), { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(message(title, body, link, env)), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('HTTP ' + r.status + (r.status === 404 ? ' (the webhook was deleted in Discord)' : r.status === 429 ? ' (Discord: too many messages)' : ''));
    state.lastOk = true; state.lastError = ''; state.sent++;
    return 'sent';
  } catch (e) {
    state.lastOk = false; state.lastError = e.message;
    console.error('[DISCORD] could not post:', e.message);
    return 'failed: ' + e.message;
  }
}

module.exports = { configured, status, message, send, _RE: RE };
