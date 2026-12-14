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
  fromISO: (s) => { const d = new Date(s); return { isValid: !isNaN(d), toUTC: () => ({ toISO: () => d.toISOString() }), toFormat: () => d.toISOString() }; },
  clock: { weekday: 3, hour: 10 }, // Wednesday 10am in the workflow's timezone
  now: () => ({ ...DateTime.clock, toUTC: () => ({ toISO: () => new Date().toISOString() }) }),
};
// $node stands in for n8n's $('Other node')
const run = (node, ...items) => runWith({}, node, ...items);
const runWith = (other, node, ...items) => {
  const code = wf.nodes.find((n) => n.name === node).parameters.jsCode;
  const $input = { all: () => items.map((json) => ({ json })), first: () => ({ json: items[0] }) };
  const $ = (name) => ({ first: () => ({ json: other[name] }) });
  return new Function('$input', 'DateTime', '$', code)($input, DateTime, $).map((i) => i.json);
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
// IP: Cloudflare's header wins; otherwise the last proxy entry, since the first can be faked
assert.strictEqual(run('Check booking', { body: form, headers: { 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '9.9.9.9' } })[0].ip, '1.1.1.1');
assert.strictEqual(run('Check booking', { body: form, headers: { 'x-forwarded-for': '6.6.6.6, 2.2.2.2' } })[0].ip, '2.2.2.2');
assert.strictEqual(row.ip, '');

// 2. Call outcome
const outcome = (o) => run('Check outcome', { id: ID, outcome: 'Appointment confirmed', date: '2026-12-20', time: '9:30', ...o })[0];
assert.strictEqual(outcome().appointment_at, new Date('2026-12-20T09:30').toISOString());
assert.strictEqual(outcome({ outcome: 'Cancelled or no answer' }).appointment_at, null);
assert(Date.now() - Date.parse(outcome({ outcome: 'Sorted on the phone, no visit needed' }).appointment_at) < 5000);
// bad input comes back as a message for the form page, never a crash
assert.match(outcome({ time: '25:00' }).error, /time like 14:30/);
assert.match(outcome({ date: '' }).error, /date/);
assert.match(outcome({ id: 'nope' }).error, /booking ID is not valid/);
assert.strictEqual(outcome().error, undefined);

// 3. Follow-up
const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
const due = (o) => run('Write message', { id: ID, name: 'Ann Lee', email: 'ann@example.com', phone: '+64211234567', contact_by: 'whatsapp', consent: true, status: 'confirmed', appointment_at: ago(4), followed_up_at: null, ...o });
const [msg] = due({});
assert.deepStrictEqual([msg.first, msg.whatsapp], ['Ann', '64211234567']);
assert.match(msg.text, new RegExp(`feedback\\?id=${ID}`));
assert.match(msg.text, /inventory/);
assert.match(msg.text, new RegExp(`stop-messages\\?id=${ID}`), 'every follow-up has a stop link');
assert.strictEqual(msg.stop, `https://YOUR-N8N-DOMAIN/form/stop-messages?id=${ID}`);
assert.strictEqual(due({ consent: false }).length, 0);
assert.strictEqual(due({ followed_up_at: ago(1) }).length, 0, 'never twice');
assert.strictEqual(due({ appointment_at: new Date(Date.now() + 3600000).toISOString() }).length, 0, 'not before the visit');
assert.strictEqual(due({ status: 'cancelled' }).length, 0);
assert.deepStrictEqual([msg.stage, msg.stamp, msg.template], [1, 'followed_up_at', 'visit_feedback|en']);
assert.strictEqual(due({ appointment_at: ago(1) }).length, 0, 'waits 3 hours');
// second follow-up: 3 days after the first, only if they have not answered, and only once
const [again] = due({ followed_up_at: ago(73) });
assert.deepStrictEqual([again.stage, again.stamp, again.template], [2, 'second_followup_at', 'visit_feedback_reminder|en']);
assert.match(again.text, /last message/);
assert.strictEqual(due({ followed_up_at: ago(71) }).length, 0, 'not before 3 days');
assert.strictEqual(due({ followed_up_at: ago(73), found: 'yes' }).length, 0, 'answered');
assert.strictEqual(due({ followed_up_at: ago(73), second_followup_at: ago(1) }).length, 0, 'only one reminder');

// 4. Feedback
assert.deepStrictEqual(run('Check feedback', { id: ID, found: 'Partly', feedback: ' ok ' })[0], { id: ID, found: 'partly', feedback: 'ok' });
assert.match(run('Check feedback', { id: ID, found: 'Maybe' })[0].error, /answer/);
assert.match(run('Check feedback', { id: '', found: 'Yes' })[0].error, /link is not complete/);
// every error path has a page to land on
for (const [check, ok, bad] of [['Check outcome', 'Outcome OK?', 'Outcome problem'], ['Check feedback', 'Feedback OK?', 'Feedback problem']]) {
  assert.strictEqual(wf.connections[check].main[0][0].node, ok);
  assert.strictEqual(wf.connections[ok].main[1][0].node, bad);
}

// 5. Visit reminder
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
const remind = (o) => run('Write reminder', { id: ID, name: 'Ann Lee', email: 'ann@example.com', vehicle: '2022 Corolla', status: 'confirmed', appointment_at: soon(20), reminded_at: null, ...o });
assert.match(remind()[0].text, /Hi Ann,[\s\S]*Corolla[\s\S]*Call us/);
const [wr] = remind({ contact_by: 'whatsapp', phone: '+64211234567' });
assert.deepStrictEqual([wr.contact_by, wr.whatsapp, wr.first, wr.template], ['whatsapp', '64211234567', 'Ann', 'visit_reminder|en']);
assert.deepStrictEqual(wf.connections['Reminder by WhatsApp?'].main.map((o) => o[0].node), ['Send WhatsApp reminder', 'Send reminder']);
assert.strictEqual(remind({ appointment_at: soon(30) }).length, 0, 'too early');
assert.strictEqual(remind({ appointment_at: ago(1) }).length, 0, 'visit passed');
assert.strictEqual(remind({ reminded_at: ago(1) }).length, 0, 'once');
assert.strictEqual(remind({ status: 'cancelled' }).length, 0);

// 6. Uncalled leads: one digest email for all of them
const lead = (o) => ({ id: ID, name: 'Ann Lee', phone: '+64211234567', type: 'booking', status: 'new', created_at: ago(3), nudged_at: null, ...o });
const ID2 = ID.replace('3f2a', '4f2a');
const [nudge] = run('Write nudge', lead(), lead({ id: ID2, name: 'Raj Patel' }), lead({ id: ID.replace('3f2a', '5f2a'), created_at: ago(1) }));
assert.strictEqual(nudge.ids, `${ID},${ID2}`);
assert.match(nudge.subject, /2 clients/);
assert.match(nudge.text, /call-outcome\?id=/);
assert.strictEqual(run('Write nudge', lead({ status: 'confirmed' })).length, 0);
assert.strictEqual(run('Write nudge', lead({ id: '1),or=(x' })).length, 0, 'ids are UUIDs only');
// sales hours only: Mon-Sat 8:00-18:00
for (const [clock, sends] of [[{ weekday: 1, hour: 8 }, 1], [{ weekday: 6, hour: 17 }, 1], [{ weekday: 7, hour: 10 }, 0], [{ weekday: 3, hour: 7 }, 0], [{ weekday: 3, hour: 18 }, 0]]) {
  DateTime.clock = clock;
  assert.strictEqual(run('Write nudge', lead()).length, sends, JSON.stringify(clock));
}
DateTime.clock = { weekday: 3, hour: 10 };

// Repeat bookings: same email or phone within 10 minutes is not saved again
const newRow = { name: 'Ann Lee', email: 'ann@example.com', phone: '+64211234567' };
const repeat = (...found) => runWith({ 'Check booking': newRow }, 'Repeat?', ...found)[0].repeat;
assert.strictEqual(repeat({}), false, 'nothing found');
assert.strictEqual(repeat({ id: ID, email: 'ann@example.com', phone: '+640000000', created_at: ago(0.05) }), true, 'same email');
assert.strictEqual(repeat({ id: ID, email: 'x@y.com', phone: '+64211234567', created_at: ago(0.05) }), true, 'same phone');
assert.strictEqual(repeat({ id: ID, email: 'ann@example.com', phone: '+64211234567', created_at: ago(1) }), false, 'over 10 minutes ago');
assert.strictEqual(repeat({ id: ID, email: 'x@y.com', phone: '+640000000', created_at: ago(0.05) }), false, 'someone else');
// same IP: up to 3 different people in 10 minutes, then blocked
const repeatIp = (n, ip = '1.1.1.1') => runWith({ 'Check booking': { ...newRow, ip } }, 'Repeat?',
  ...Array.from({ length: n }, (_, i) => ({ id: ID, email: `p${i}@y.com`, phone: `+6400000${i}`, ip: '1.1.1.1', created_at: ago(0.05) })))[0].repeat;
assert.strictEqual(repeatIp(2), false, '2 from same IP is fine');
assert.strictEqual(repeatIp(3), true, '4th from same IP is blocked');
assert.strictEqual(repeatIp(5, ''), false, 'unknown IP never blocks');

// 8. Stop messages
assert.deepStrictEqual(run('Check stop', { id: ID, stop: 'Yes, stop' })[0], { id: ID, consent: false });
assert.match(run('Check stop', { id: 'x' })[0].error, /not complete/);
assert.strictEqual(wf.connections['Stop OK?'].main[1][0].node, 'Stop problem');

// Failures: every step that can fail quietly routes its error output to Report failure
for (const n of wf.nodes.filter((x) => x.onError === 'continueErrorOutput' && !/^Check /.test(x.name))) {
  assert((wf.connections[n.name]?.main[1] ?? []).some((c) => c.node === 'Report failure'), `${n.name} error output`);
}
assert(!wf.nodes.some((n) => n.onError === 'continueRegularOutput'), 'no step swallows its errors');
const ew = require('./error-workflow.json');
assert(ew.nodes.some((n) => n.type === 'n8n-nodes-base.errorTrigger'));
// alerts don't depend on email alone: the push goes out first and its failure never blocks the email
const push = ew.nodes.find((n) => n.name === 'Push alert');
assert(push && push.onError === 'continueRegularOutput' && /ntfy/.test(push.parameters.url));
assert.deepStrictEqual(ew.connections['Write alert'].main[0].map((c) => c.node), ['Push alert', 'Alert dealership']);
assert(push.position[1] < ew.nodes.find((n) => n.name === 'Alert dealership').position[1], 'push runs first');

// 7. Weekly report
const [rep] = run('Write report',
  lead({ status: 'confirmed', found: 'yes', feedback: 'Great' }),
  lead({ type: 'enquiry', status: 'resolved_by_phone' }),
  lead({ status: 'new' }));
assert.match(rep.subject, /3 leads, 1 visits, 1 sorted by phone/);
assert.match(rep.text, /Called: 2 of 3 \(67%\)/);
assert.match(rep.text, /Ann Lee \(yes\): Great/);
assert.match(run('Write report', {})[0].text, /New leads: 0/, 'empty week still reports');

console.log('All checks passed');
