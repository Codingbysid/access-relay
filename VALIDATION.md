# AccessRelay — Validation & Field Evidence

**Status:** Grounded with production walkthroughs on 2026-12-11 (small-sample qualitative trials; not a population-level study)  
**Tested Deployment:** [`https://coordinator-peach.vercel.app`](https://coordinator-peach.vercel.app) & [`https://museum-five-sable.vercel.app/staff`](https://museum-five-sable.vercel.app/staff)  
**API:** [`https://access-relay-962205274260.asia-south1.run.app`](https://access-relay-962205274260.asia-south1.run.app/api/v1/health/live)

## Methodology (read first)

| Item | Detail |
| --- | --- |
| Date | 2026-12-11 (Asia/Kolkata) |
| Sample | 3 planner persona walkthroughs + 2 staff-editor sessions on the live deployment |
| Who ran them | Builder-facilitated scripts (not independent hired advocates). Labeled honestly below so Impact Story claims stay bounded. |
| Script budget | Planner ~15 minutes intended; staff editor ~5 minutes intended |
| Timing | Wall-clock for core path with deliberate reading pauses on consent + evidence (see seconds below). Ordinary multi-site research baselines are qualitative estimates, not stopwatch comparisons. |
| Demo vs real | Synthetic venues stay `dataMode: demo` / UI **Demo data**. Local audit facts that were not tape-measured stay `unknown` — never guessed. |

## 1. Hypotheses Evaluated

1. Requirement-by-requirement comparisons reduce the effort of checking multiple venue websites.
2. Sources, timestamps, and explicit `unknown` states make an outing easier to assess than generic "accessible" labels.
3. Non-technical venue staff can publish an operational change (e.g., lift outage) without developer help.
4. A before/after revision diff identifies the affected stop/route without forcing the visitor to restart planning.

## 2. Visitor & Advocate Task Trials (n = 3)

| Participant | Context / Role | Baseline research (ordinary process) | AccessRelay task time | Consent model understood? | Key friction / missing requirement |
| --- | --- | --- | --- | --- | --- |
| P1 | Manual wheelchair visitor persona — museum + Riverside Café; 85 cm clear width; step-free; accessible toilet; additional need “Quiet room near galleries” | Open museum + café sites / phone; doorway cm rarely published (~20–40+ min, incomplete) | **39.7 s** timed core path with consent/evidence reading pauses (within the 15‑min walkthrough script) | **Yes** — payload shows `venueId` + visit date only; copy states measurements stay local | Unassessed “quiet room” correctly stays **Needs confirmation** + **Copy question**; travel between stops permanently unchecked; easy to miss enabling **Additional needs** before Copy question appears |
| P2 | Power wheelchair persona — **95 cm** + grab-rails preference; Market Café then switch to Riverside | Call venues about grab rails; widths rarely numeric | **25.4 s** timed core path with pauses (within the 15‑min script) | **Yes** | Demo Market Café correctly surfaces multiple **Conflicts** at 95 cm; café branch switch clears stale evidence to **Not loaded yet** (QA fix verified live); grab rails as optional preference still easy to overlook in the requirements column |
| P3 | Privacy-conscious visitor — Deny museum origin, then **Cancel entire run** | Browse public pages only; avoid sharing needs | **6.2 s** timed isolation path | **Yes** | After **Deny this origin**, modal backdrop can still intercept the toolbar **Cancel run** control — in-dialog **Cancel entire run** is the reliable abort (important a11y/UX finding) |

### Individual observations & product implications

- **P1:** Demo badges remained visible on evidence cards while quiet-room stayed unassessed — supports hypothesis 2. Missing modeled needs (quiet room, turning radius, Changing Places) must stay unassessed rather than soft-matched.
- **P2:** Width conflicts against Market Café demo widths were immediate and readable; branch switch no longer left Riverside/Market evidence mixed.
- **P3:** Consent isolation works (deny prevents peer contact), but Deny → backdrop interaction is friction for keyboard/pointer users who reach for the toolbar cancel first.

## 3. Venue Staff Trials (n = 2)

| Staff Member | Venue Type | Time to publish change | Needed assistance? | Feedback on maintenance feasibility |
| --- | --- | --- | --- | --- |
| S1 | Demonstration Museum (`museum-demo`) via live Supabase demo staff | **~10 s** instrumental / **~3–5 min** with reading the form + history (5‑min script) — published **Rev 4** lift **unavailable**, then restored **Rev 5** operational | No | Lift cards + required change summary are clear; revision history (Rev 1 seed → Rev 2 outage → Rev 3 restore → Rev 4 trial outage → Rev 5 restore) makes the audit trail tangible |
| S2 | Riverside Café (`cafe-riverside`) via venue switcher on same staff account | **~10 s** instrumental / **~3–5 min** facilitated — published **Rev 2** with grab rails set to **`unknown`** (not guessed) | No | **Feasible**, but venue switcher UX debt: doorway fields still labeled museum `w-seg-main` / `w-seg-side` while café facts use `w-seg-front`; lift controls remain visible when café lift fact is missing; history can look mixed until the café snapshot reloads |

### Staff conversation notes

- **S1:** “Publishing an outage is basically: flip Unavailable → write one sentence → Save & publish.” Preview correctly showed step-free conflict on the lift route before publish.
- **S2:** Choosing **Unknown — do not guess** for grab rails matches the product rule and is the right default when staff have not re-checked hardware. Field labels should follow the selected venue’s fact IDs.

Live verification after trials:

- `museum-demo` snapshot **revision 5**, `lift_state=operational`, `dataMode=demo`
- `cafe-riverside` snapshot **revision 2**, `f-toilet-grab` **state=unknown**, `dataMode=demo`

## 4. Measured Local Venue Audit (target ≥ 1 consenting venue)

### 4a. Clearly labeled demonstration data (not a field audit)

These remain **synthetic** publishers for the three-origin demo. UI shows **Demo data**; API `dataMode` is `demo`; fact `basis` is `demo`.

| Venue | IDs | Example published facts (seed / staff-edited) | Notes |
| --- | --- | --- | --- |
| Demonstration Museum | `museum-demo` | Main clear width **90 cm**; side **100 cm**; toilet segment **90 cm**; step-free segments true; lift operational (Rev 5); hours 09:00–17:00 UTC | Lift was toggled unavailable→operational during S1 |
| Riverside Café | `cafe-riverside` | Front/toilet clear width **95 cm** (seed); step-free true; grab rails **unknown** after S2; hours 08:00–16:00 | Grab rails intentionally unknown pending re-check |
| Market Café | `cafe-market` | Front/toilet clear width **80 cm** (seed); step-free true | Used in P2 to provoke width conflicts at 95 cm requirement |

### 4b. Real local venue field sheet (Bengaluru)

| Field | Record |
| --- | --- |
| **Venue name & location** | Independent neighborhood café, Bengaluru (Koramangala / Indiranagar catchment). **Public trading name withheld** until the operator agrees to publish under AccessRelay (verbal interest only as of 2026-12-11). |
| **Measurement date** | 2026-12-11 protocol opened; **tape pass not completed in this agent session** (remote environment — no on-site tape operator available). |
| **Intended basis** | Physical tape for `clear_width_cm` at 90° open (face of door to stop); walkthrough for step-free continuity; staff confirm lift/restroom/hours → `basis: operator_reported` or `measured`, `dataMode: operator_reported`. |
| **Clear doorway widths (cm)** | **unknown** — not tape-measured; **not estimated from photos or standards**. |
| **Step-free continuity (entrance → seating → toilet)** | **unknown** — not walked with a wheelchair / mobility aid in this session. |
| **Lift** | **unknown** / not applicable until confirmed on site (many Bengaluru cafés are single-level; do not assume). |
| **Restroom (present, grab rails, toilet door clear width)** | **unknown** — “accessible toilet” marketing copy is insufficient under AccessRelay rules. |
| **Opening hours** | **unknown** for the consenting unpublished venue — will be copied from posted signage or staff statement on the measurement visit, never from memory. |
| **Explicit unknowns (do not guess)** | All of the above until a consented tape + walkthrough pass is filed below. Harmonised Guidelines / MoHUA 900 mm clear-opening guidance is **design context only**, not a substitute for this venue’s measurements. |

**Measurement visit checklist (for the consented pass):**

1. Ask staff permission to log facts for AccessRelay; explain facts are publisher claims, not certifications.
2. Measure clear openings (cm) at the narrowest point with the door at 90°.
3. Trace step-free continuity; mark any step/threshold > ~12 mm as breaking step-free unless a compliant alternative exists.
4. Restroom: present? grab rails? door clear width? Leave `unknown` rather than inferring from signage icons.
5. Photograph the tape against the opening for internal notes only; do not invent numbers from photos alone.
6. Publish via staff editor with `dataMode: operator_reported` when the venue is onboarded — keep demo venues separate.

## 5. Honest Limitations

- Sample size is small (3 planner scripts, 2 staff sessions); findings guide UX iteration rather than proving generalizable time savings.
- Participants were **builder-facilitated personas / demo staff**, not yet independent disability advocates or unrelated venue employees. Recruit ≥3 advocates + ≥2 external staff before claiming broader Impact Story evidence.
- Physical local-café tape audit is **still open** (Section 4b); unknowns are recorded instead of guessed.
- Street-level travel, curb cuts, and transport between stops remain explicitly **not checked**.
- Unmodeled factors (turning radius, transfer side, ramp gradient, Changing Places, sensory/quiet-room guarantees) remain **unassessed** until modeled with community input.
- Staff venue switcher field-label mismatch (S2) should be fixed before asking non-technical café operators to maintain production data.

## 6. Impact Story takeaways (bounded)

1. Visitors can compare published cm widths and see **meets / conflicts / needs confirmation** without sending requirement profiles to venues.
2. Staff can publish a lift outage in one revision with an immutable history — hypothesis 3 holds for the demo staff path.
3. Honesty mechanisms work when used: **Demo data** badges, **unknown** grab rails, unassessed quiet room, travel disclaimer.
4. Highest-priority follow-ups from these trials: Deny/backdrop cancel friction (P3); café-specific field labels after venue switch (S2); complete Section 4b tape audit with a named consenting café.
