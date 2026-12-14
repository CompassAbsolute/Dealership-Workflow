# Car dealership: booking to feedback

An n8n workflow for SupaMotors, a fictional dealership. Calling clients first sorts out what can be handled on the phone, so the dealership has fewer in-person appointments.

```mermaid
flowchart LR
  W[Website booking or enquiry] --> C{Valid?}
  C -- no --> E[Error message]
  C -- yes --> S[(Supabase)]
  S --> G[Google Sheet]
  S --> M[Email dealership]
  M --> T[Thank-you page]
  M -.-> P[Staff call the client]
  P --> O[Call outcome form]
  O -->|confirmed / sorted on phone / cancelled| S
  H[Every hour] --> D{Visit or call over 3h ago?}
  D -->|consent given| F[Email or WhatsApp: feedback link + inventory link]
  F --> FB[Feedback form] --> S
```

| Step | What happens |
|---|---|
| 1. Intake | The website form posts to n8n. It is checked, saved to Supabase, copied to the sheet and emailed to the dealership. The client lands on your thank-you page. |
| 2. Call | Staff call the client and click the link in the email to record the outcome. For a visit they also enter the date and time. |
| 3. Follow-up | Three hours after the visit (or after a call that sorted it out), the client gets one message by email or WhatsApp, whichever they chose. It asks whether they found what they were looking for and links to the inventory. This happens only if they ticked consent. |
| 4. Feedback | Their answer is saved to Supabase and the sheet. |

## Setup

1. **Supabase:** run `schema.sql` in the SQL editor. In n8n, add a Supabase credential using the **secret** (service role) key.
2. **Google Sheets:** make a sheet with a tab called `Bookings`. Put these headers in row 1: `id, created_at, type, name, email, phone, vehicle, message, preferred_at, contact_by, consent, status, appointment_at, call_notes, followed_up_at, found, feedback`. Paste its URL into **Sync to sheet**.
3. **Email:** add an SMTP credential to **Email dealership** and **Send email**, and change the `@supamotors.example` addresses.
4. **WhatsApp:** in Meta Business, get a template named `visit_feedback` approved, with 3 variables: first name, feedback link and inventory link. Set **Phone number ID** on **Send WhatsApp**. If you skip WhatsApp, remove the WhatsApp option from your website form.
5. **Staff form:** add a Basic Auth credential to **Call outcome form**.
6. **Links:** replace `YOUR-N8N-DOMAIN`, `/thanks` and `/inventory` with your real addresses.
7. Set the workflow timezone to the dealership's own (Workflow settings), then activate the workflow.

## Website form

Any site can use this form. It sends a normal form post, so no JavaScript or CORS setup is needed.

```html
<form action="https://YOUR-N8N-DOMAIN/webhook/supamotors-booking" method="post">
  <label>I want to <select name="type"><option value="booking">Book a visit</option><option value="enquiry">Ask a question</option></select></label>
  <label>Name <input name="name" required></label>
  <label>Email <input name="email" type="email" required></label>
  <label>Phone, with country code <input name="phone" type="tel" required placeholder="+64 21 123 4567"></label>
  <label>Car you're interested in <input name="vehicle"></label>
  <label>Preferred date and time <input name="preferred_at" type="datetime-local"></label>
  <label>Question or message <textarea name="message"></textarea></label>
  <label>Follow up by <select name="contact_by"><option value="email">Email</option><option value="whatsapp">WhatsApp</option></select></label>
  <label><input type="checkbox" name="consent" value="yes"> Message me after my visit</label>
  <input name="website" tabindex="-1" autocomplete="off" style="display:none" aria-hidden="true">
  <button>Send</button>
</form>
```

The hidden `website` field is a bot trap. Leave it in.

## Before real clients use it

- **No rate limit:** the form has no rate limit beyond the bot trap. Put the webhook behind Cloudflare or similar if spam arrives.
- **Errors fail quietly:** if the dealership email or the sheet copy fails, the booking is still in Supabase but nobody is alerted. Set an n8n error workflow.
- **Follow-up is one message:** each booking gets one follow-up, with no reminders.
- **Privacy:** check the privacy law where you operate before messaging clients.

## Check

`node check.js` tests the form checks, call outcomes, follow-up rules and feedback.
