// Self-check: node check.js
const assert = require('node:assert');
const wf = require('./workflow.json');

const names = new Set(wf.nodes.map((n) => n.name));
for (const [from, { main }] of Object.entries(wf.connections)) {
  assert(names.has(from), from);
  for (const c of main.flat()) assert(names.has(c.node), c.node);
}

// Stand-in for n8n's Luxon DateTime: local time in, UTC out
const DateTime = {
  fromISO: (s) => { const d = new Date(s); return { isValid: !isNaN(d), toUTC: () => ({ toISO: () => d.toISOString() }) }; },
  now: () => ({ toUTC: () => ({ toISO: () => new Date().toISOString() }) }),
};
const run = (node, ...items) => {
  const code = wf.nodes.find((n) => n.name === node).parameters.jsCode;
  const $input = { all: () => items.map((json) => ({ json })), first: () => ({ json: items[0] }) };
  return new Function('$input', 'DateTime', code)($input, DateTime).map((i) => i.json);
};
const ID = '3f2a1c9e-8b7d-4e6f-a5c4-1b2d3e4f5a6b';

// 1. Website form
const form = { type: 'booking', name: 'Ann Lee', email: 'Ann@Example.com', phone: '+64 21 123 4567', preferred_at: '2026-12-20T10:00', contact_by: 'whatsapp', consent: 'yes' };
const [row] = run('Check booking', { body: form });
assert.deepStrictEqual([row.email, row.phone, row.consent, row.error], ['ann@example.com', '+64211234567', true, undefined]);
const err = (o) => run('Check booking', { body: { ...form, ...o } })[0].error || '';
assert.match(err({ website: 'spam.com' }), /form/, 'honeypot');
assert.match(err({ email: 'a@x.com,b@y.com' }), /email/);
assert.match(err({ phone: '021 123 4567' }), /country code/);
assert.strictEqual(err({ phone: '021 123 4567', contact_by: 'email' }), '');
assert.match(err({ preferred_at: '' }), /preferred/);
assert.strictEqual(err({ type: 'enquiry', preferred_at: '' }), '');
assert.strictEqual(run('Check booking', { body: { ...form, consent: undefined } })[0].consent, false);

// 2. Call outcome
const outcome = (o) => run('Check outcome', { id: ID, outcome: 'Appointment confirmed', date: '2026-12-20', time: '9:30', ...o })[0];
assert.strictEqual(outcome().appointment_at, new Date('2026-12-20T09:30').toISOString());
assert.strictEqual(outcome({ outcome: 'Cancelled or no answer' }).appointment_at, null);
assert(Date.now() - Date.parse(outcome({ outcome: 'Sorted on the phone, no visit needed' }).appointment_at) < 5000);
assert.throws(() => outcome({ time: '25:00' }), /time/);
assert.throws(() => outcome({ date: '' }), /date/);
assert.throws(() => outcome({ id: 'nope' }), /not valid/);

// 3. Follow-up
const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
const due = (o) => run('Write message', { id: ID, name: 'Ann Lee', email: 'ann@example.com', phone: '+64211234567', contact_by: 'whatsapp', consent: true, status: 'confirmed', appointment_at: ago(4), followed_up_at: null, ...o });
const [msg] = due({});
assert.deepStrictEqual([msg.first, msg.whatsapp], ['Ann', '64211234567']);
assert.match(msg.text, new RegExp(`feedback\\?id=${ID}`));
assert.match(msg.text, /inventory/);
assert.strictEqual(due({ consent: false }).length, 0);
assert.strictEqual(due({ followed_up_at: ago(1) }).length, 0, 'never twice');
assert.strictEqual(due({ appointment_at: new Date(Date.now() + 3600000).toISOString() }).length, 0, 'not before the visit');
assert.strictEqual(due({ status: 'cancelled' }).length, 0);

// 4. Feedback
assert.deepStrictEqual(run('Check feedback', { id: ID, found: 'Partly', feedback: ' ok ' })[0], { id: ID, found: 'partly', feedback: 'ok' });
assert.throws(() => run('Check feedback', { id: ID, found: 'Maybe' }), /answer/);
assert.throws(() => run('Check feedback', { id: '', found: 'Yes' }), /not valid/);

console.log('All checks passed');
