# Car dealership: booking to feedback

An n8n workflow for SupaMotors, a fictional dealership. Calling clients first sorts out what can be handled on the phone, so the dealership has fewer in-person appointments.

## At a glance

```mermaid
%% file: overview
flowchart LR
  A["Client books online"] --> B["Staff call<br/>within 2 hours"]
  B -->|visit booked| C["Reminder<br/>the day before"]
  B -->|sorted on the phone| D["Follow-up<br/>3 hours after"]
  C --> D
  D --> E["Client feedback"]
  N["Alert sales if<br/>nobody has called"] -.-> B
  E --> R["Monday report<br/>to the manager"]
  A ~~~ N
  A -.- r1(["fewer showroom visits"])
  N -.- r2(["no lead goes cold"])
  C -.- r3(["fewer no-shows"])
  E -.- r4(["know what buyers want"])
```

Everything is saved to Supabase and copied to a Google Sheet.

### One client's journey

```mermaid
%% file: timeline
timeline
  Day 0 : Books online : Dealership emailed
  Within 2 hours : Staff call : Sorted on the phone or visit booked
  Day before visit : Reminder email
  3 hours after : Feedback message with inventory link
  3 days later : One last nudge if no answer
  Monday : Shows up in the weekly report
```

## How it works in detail

Each box is an n8n node, named as it appears in `workflow.json`. Every stage reads and writes the `bookings` table in Supabase, and every change is copied to the Google Sheet.

For slides, use the black-background exports in `diagrams/`: [overview](diagrams/overview.png), [timeline](diagrams/timeline.png), [full workflow](diagrams/workflow-diagram.png) and [booking status](diagrams/booking-status.png). Each also comes as an SVG, which stays sharp at any size.

```mermaid
%% file: workflow-diagram
flowchart TD
  DB[("Supabase: bookings")]
  SH[["Google Sheet: Bookings tab"]]
  DB -. "every change copied by Sync to sheet" .-> SH

  subgraph S1["1. Intake: website form"]
    W(["Website form<br/>POST /webhook/supamotors-booking"]) --> CB["Check booking<br/>trim, lowercase email, strip phone,<br/>bot trap, one email only,<br/>WhatsApp needs +country code, note IP"]
    CB --> V{"Valid?"}
    V -- no --> ER["Show error<br/>400 + what to fix"]
    V -- yes --> RL["Same person, last 10 min<br/>Repeat? same email or phone,<br/>or 3+ from the same IP"]
    RL --> NR{"New request?"}
    NR -- "repeat: not saved again" --> TY
    NR -- yes --> SB["Save booking<br/>status = new"]
    SB --> ED["Email dealership<br/>to sales@ with call-outcome link"]
    ED --> TY["Thank-you page<br/>redirect to /thanks"]
  end

  subgraph S0["Failure alerts"]
    RF["Report failure<br/>any failed email, WhatsApp or sheet copy"] --> AW(["Failure alert workflow<br/>error-workflow.json"])
    AW --> AP["Push alert<br/>phone notification via ntfy, no email needed"]
    AW --> AM["Alert dealership<br/>to manager@: step, error, link to the run"]
  end
  ED -. "if it fails" .-> RF

  subgraph S2["2. Staff call the client"]
    CO(["Call outcome form<br/>/form/call-outcome, staff login"]) --> CK["Check outcome<br/>valid booking ID, date + time"]
    CK --> OK2{"Outcome OK?"}
    OK2 -- no --> OP["Outcome problem<br/>page says what to fix"]
    OK2 -- yes --> UB["Update booking"]
    UB --> OS["Outcome saved<br/>confirmation page"]
    UB --> ST{"Outcome"}
    ST -- "Appointment confirmed" --> S_C["status = confirmed<br/>appointment_at = visit time"]
    ST -- "Sorted on the phone" --> S_P["status = resolved_by_phone<br/>appointment_at = now"]
    ST -- "Cancelled or no answer" --> S_X["status = cancelled<br/>no more messages"]
  end

  subgraph S3["3. Follow-up, only with consent"]
    EH(["Every hour"]) --> DF["Due for follow-up<br/>confirmed or sorted by phone,<br/>no answer yet, over 3h ago"]
    DF --> WM{"Write message<br/>which stage?"}
    WM -- "1: 3h after visit" --> M1["Did you find what you were looking for?<br/>feedback, inventory + stop links"]
    WM -- "2: 3 days later, no answer" --> M2["Still looking for the right car?<br/>last message"]
    M1 --> WA{"WhatsApp?"}
    M2 --> WA
    WA -- yes --> SW["Send WhatsApp<br/>approved template"]
    WA -- no --> SE["Send email"]
    SW --> STP["Stamp"] 
    SE --> STP
    STP --> MF["Mark followed up<br/>followed_up_at or second_followup_at"]
  end

  subgraph S4["4. Client feedback"]
    FF(["Feedback form<br/>/form/feedback?id=..."]) --> CF["Check feedback<br/>yes / partly / no + comment"]
    CF --> OK4{"Feedback OK?"}
    OK4 -- no --> FP["Feedback problem<br/>page explains the link issue"]
    OK4 -- yes --> SF["Save feedback<br/>found, feedback"]
    SF --> FT["Feedback thanks<br/>thank-you page"]
  end

  subgraph S5["5. Visit reminder"]
    VN["Visits in next 24h<br/>confirmed, not reminded"] --> WR["Write reminder<br/>day + time in dealership timezone"]
    WR --> RW{"Reminder by<br/>WhatsApp?"}
    RW -- yes --> SWR["Send WhatsApp reminder<br/>approved template"] --> MR["Mark reminded<br/>reminded_at"]
    RW -- no --> SR["Send reminder<br/>email to client"] --> MR
  end

  subgraph S8["8. Stop messages"]
    SM(["Stop messages form<br/>/form/stop-messages?id=..."]) --> CS["Check stop<br/>valid link"]
    CS --> OK8{"Stop OK?"}
    OK8 -- no --> SP["Stop problem<br/>page explains the link issue"]
    OK8 -- yes --> SO["Save opt-out<br/>consent = false"]
    SO --> MS["Messages stopped<br/>confirmation page"]
  end

  subgraph S6["6. Uncalled leads"]
    NC["Not called after 2h<br/>status still new, not nudged"] --> WN["Write nudge<br/>sales hours only, Mon-Sat 8-18<br/>one list for all of them"]
    WN --> ES["Email sales<br/>name, phone, car, hours waiting,<br/>link to record the call"] --> MN["Mark nudged<br/>nudged_at"]
  end

  subgraph S7["7. Weekly report"]
    MO(["Monday 8am"]) --> L7["Last 7 days<br/>leads created this week"]
    L7 --> WRP["Write report<br/>leads, called, visits, sorted by phone,<br/>cancelled, feedback + comments"]
    WRP --> ER2["Email report<br/>to manager@"]
  end

  SB --> DB
  ED -. "staff phone the client" .-> CO
  UB --> DB
  M1 -. "feedback link" .-> FF
  M2 -. "feedback link" .-> FF
  M1 -. "stop link" .-> SM
  SO --> DB
  ES -. "staff phone the client" .-> CO
  EH --> VN
  EH --> NC
  MF --> DB
  SF --> DB
  MR --> DB
  MN --> DB
  DB -.-> DF
  DB -.-> VN
  DB -.-> NC
  DB -.-> L7
```

### Booking status

```mermaid
%% file: booking-status
stateDiagram-v2
  [*] --> new: website form
  new --> confirmed: call - visit booked
  new --> resolved_by_phone: call - sorted, no visit needed
  new --> cancelled: call - cancelled or no answer
  new --> new: 2h with no call, sales emailed once
  confirmed --> confirmed: 24h before, reminder email
  confirmed --> followed_up: 3h after visit, feedback message
  resolved_by_phone --> followed_up: 3h after call, feedback message
  followed_up --> answered: client answers
  followed_up --> reminded: 3 days, no answer, one reminder
  reminded --> answered: client answers
  reminded --> [*]: no more messages
  answered --> [*]
  cancelled --> [*]
```

`followed_up`, `reminded` and `answered` are not `status` values. They are the `followed_up_at`, `second_followup_at` and `found` columns being filled in.

| Step | What happens |
|---|---|
| 1. Intake | The website form posts to n8n. It is checked, saved to Supabase, copied to the sheet and emailed to the dealership. The client lands on your thank-you page. |
| 2. Call | Staff call the client and click the link in the email to record the outcome. For a visit they also enter the date and time. |
| 3. Follow-up | Three hours after the visit (or after a call that sorted it out), the client gets a message by email or WhatsApp, whichever they chose. It asks whether they found what they were looking for and links to the inventory. If they haven't answered after 3 days, they get one reminder, and that is the last message. This happens only if they ticked consent. |
| 4. Feedback | Their answer is saved to Supabase and the sheet. |
| 5. Visit reminder | Within 24 hours of a confirmed visit, the client gets one email or WhatsApp (whichever they chose) with the day and time, so fewer people miss their visit. |
| 6. Uncalled leads | Every hour during sales hours, any booking or enquiry nobody has called for 2 hours goes to sales in a single email, with a link to record each call. Each lead is flagged once. |
| 7. Weekly report | Monday 8am, the manager gets the week's leads, how many were called, visits booked, visits avoided by phone, cancellations and what clients said. |
| 8. Stop messages | Every follow-up ends with a link to stop messages. The client confirms on a one-question page, and consent is switched off. It is a page, not a one-click link, because email scanners open links on their own. |

## Setup

1. **Supabase:** run `schema.sql` in the SQL editor. If you already ran the first version, run only the `alter table` lines at the bottom of it. In n8n, add a Supabase credential using the **secret** (service role) key.
2. **Google Sheets:** make a sheet with a tab called `Bookings`. Put these headers in row 1: `id, created_at, type, name, email, phone, vehicle, message, preferred_at, contact_by, consent, status, appointment_at, call_notes, followed_up_at, found, feedback, reminded_at, nudged_at, second_followup_at, ip`. Paste its URL into **Sync to sheet**.
3. **Email:** add an SMTP credential to every email node (**Email dealership**, **Send email**, **Send reminder**, **Email sales**, **Email report**), and change the `@supamotors.example` addresses. The weekly report goes to `manager@`.
4. **WhatsApp:** in Meta Business, get three templates approved:
   - `visit_feedback` (first follow-up) and `visit_feedback_reminder` (last follow-up), each with 4 variables: first name, feedback link, inventory link, stop link.
   - `visit_reminder` (the day before a visit), with 3 variables: first name, day and time, dealership phone.

   Set **Phone number ID** on **Send WhatsApp** and **Send WhatsApp reminder**. If you skip WhatsApp, remove the WhatsApp option from your website form.
5. **Staff form:** add a Basic Auth credential to **Call outcome form**.
6. **Links:** replace `YOUR-N8N-DOMAIN` (in **Email dealership**, **Write message** (two links) and **Write nudge**), `/thanks` and `/inventory` with your real addresses, and the dealership phone number in **Write reminder**.
7. **Failure alerts:** import `error-workflow.json` and add the SMTP credential to **Alert dealership**. For the phone alert, install the free ntfy app on the manager's phone, subscribe to a long random topic name (anyone who knows the name can read it), and put that name in place of `YOUR-SECRET-TOPIC` in **Push alert**. Publish it. Then in the main workflow's settings, set **Error workflow** to "SupaMotors - Failure alert".
8. **Sales hours:** the uncalled-lead email only goes out Monday to Saturday, 8:00–18:00. Change `OPEN_DAYS`, `OPEN_HOUR` and `CLOSE_HOUR` at the top of **Write nudge** to match the dealership.
9. Set the workflow timezone to the dealership's own (Workflow settings), then publish the workflow.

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

What the workflow already handles:

- **Spam:** a hidden field catches simple bots. In any 10 minutes it saves one request per email or phone, and at most 3 per IP address, so changing the email and phone doesn't get past it. A large attack spread over many IP addresses still needs a Cloudflare rate-limiting rule (free plan) in front of the webhook.
- **Failure alerts:** they go to the manager's phone through ntfy as well as by email, so you still hear about it when the email account is the thing that broke. Every failed run is also listed in n8n under Executions.
- **Opt-out:** every follow-up has a link to stop messages, and clients only get them if they ticked consent. Each booking gets at most two: one feedback message and one reminder.

What is still up to you:

- **Privacy law:** check the rules where you operate. Say on the form what you collect and why, and link your privacy policy next to the consent box.
- **Deleting a client's data:** when someone asks, run the `delete` line at the bottom of `schema.sql`, then delete their rows from the Google Sheet.
- **IP addresses:** they are only needed for 10 minutes. Schedule the `update ... set ip = null` line in `schema.sql` to run daily (Supabase's pg_cron), and delete the `ip` column from the sheet if you don't want it there.

## Check

`node check.js` tests the form checks, the email, phone and IP limits, call outcomes, both follow-ups, feedback, the stop link, email and WhatsApp visit reminders, uncalled-lead nudges, the weekly report and the failure alerts. The new parts (IP limit, stop page, WhatsApp reminder, push alert) are checked by `check.js` only; the rest of the workflow was also run end to end on n8n 2.50.9, against a local Supabase and mail stand-in.
