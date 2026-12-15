# AccessRelay — Validation & Field Evidence

**Independent wheelchair-user walkthroughs:** **0 independent wheelchair-user walkthroughs completed (4 simulated placeholder rows drafted for structure; to be replaced with real participant sessions before final submission).**  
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
| Demo vs real | Synthetic venues stay `dataMode: demo` / UI **Demo data**. §4b café pack uses **illustrative typology images** with per-file provenance in `docs/validation/CREDITS.md` (not operator-published facts, not a physical audit); untaped widths stay `unknown` — never guessed from marketing copy. |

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

### 2b. Walkthrough slots P4–P7 [SIMULATED PLACEHOLDER — pending real outreach]

> **Not real sessions.** P4–P7 are **simulated placeholder personas** drafted by the builder so the structure is ready. No wheelchair user took part, none of these rows is independent, and none of the times, outcomes or feedback below may be cited as user evidence. Each row is replaced 1-for-1 by a real participant session before final submission. "Baseline research" is not applicable to placeholders.

| Participant | Context / Role | Baseline research (ordinary process) | AccessRelay task time | Consent model understood? | Key friction / missing requirement |
| --- | --- | --- | --- | --- | --- |
| P4 [SIMULATED PLACEHOLDER — pending real outreach] | Manual rigid-frame wheelchair persona. Simulated builder walkthrough (desktop). Tate Modern (`https://www.tate.org.uk/visit/tate-modern`); Required: step-free, clear doorway width 80 cm, accessible toilet, lift. Outcomes: accessible toilet **Meets** (verbatim quote); lift **Needs confirmation** (`LIFT_PRESENT_UNCONFIRMED`, lift quote shown); step-free and doorway width **Needs confirmation**. Logged a local staff reply on Step 5 and saw the stop move to **Meets stated requirements**. Quote permission: N/A. | N/A (placeholder) | ~4m 30s (simulated) | Yes (simulated) — only the venue URL was fetched; the 80 cm stayed local | Liked verbatim website quotes over a generic green tick. Friction: on root-domain venues the "brand-wide homepage" warning appeared twice on the Step 4 card (top banner and the caveats list). |
| P5 [SIMULATED PLACEHOLDER — pending real outreach] | Mid-wheel-drive power wheelchair persona. Simulated builder walkthrough (desktop). Indian Music Experience Museum (Bengaluru), ARAKU Coffee Indiranagar (Bengaluru); Required: step-free, clear doorway width 85 cm, accessible toilet, lift; Preference: accessible parking. Outcomes: IME **Needs confirmation** (`lift_present` quoted, no false toilet or parking claims); ARAKU **Conflicts** from Google Places `wheelchairAccessibleEntrance: false`, rest **Needs confirmation**. Quote permission: N/A. | N/A (placeholder) | ~5m 15s (simulated) | Yes (simulated) — opt-in checkbox kept 85 cm out of the default Step 5 email | Liked seeing ARAKU's entrance conflict straight away. Friction: leaving every need on "I don't know" at Step 3 gave Step 4 no per-need breakdown and no explanation. To check with real power-chair users: should toilet turning radius / transfer side appear in Step 3 helper text? |
| P6 [SIMULATED PLACEHOLDER — pending real outreach] | Folding manual wheelchair + car transfer persona. Simulated builder walkthrough (desktop). The British Museum (`https://www.britishmuseum.org/visit/accessibility-museum`); Required: step-free, clear doorway width 80 cm, accessible parking. Outcomes: HTTP 200 `blocked_by_site` banner ("This website blocks automated access checks"), every selected need shown as "Not checked", Step 5 draft ready. Quote permission: N/A. | N/A (placeholder) | ~3m 45s (simulated) | Partially (simulated) — pasted the museum URL into the Step 1 area field instead of the Step 2 "Enter official venue website" tab | Liked the plain-English blocked-site banner over an error screen. Friction: a URL pasted in the Step 1 area box produces awkward Step 2 copy ("Search for venues near https://…"). Step 1 should detect a URL and offer to add it as a venue website. |
| P7 [SIMULATED PLACEHOLDER — pending real outreach] | Power-assist manual wheelchair persona. Simulated builder walkthrough (mobile, 390 px). Wellcome Collection (`https://wellcomecollection.org/visit-us/accessibility`), ARAKU Coffee Indiranagar; Required: step-free, clear doorway width 82 cm, accessible toilet; Preference: lift. Outcomes: Wellcome **Meets** on accessible toilet, rest **Needs confirmation**; ARAKU **Conflicts** on entrance. Save → reload → resume with zero re-fetches. Quote permission: N/A. | N/A (placeholder) | ~4m 50s (simulated) | Yes (simulated) | Liked resuming a saved outing on mobile without re-running research. Friction: on Step 5 the collapsed "Record a staff reply" control was not obvious as the way to turn a yellow **Needs confirmation** badge green once staff reply; a one-line hint beneath it would help. |

#### Facilitation & Replacement Log [SIMULATED PLACEHOLDER — pending real outreach]

Swap each placeholder row 1-for-1 as real sessions happen. Keep the placeholder row until its replacement is filled in, then delete the placeholder; do not edit a placeholder into a "real" row.

| Slot | Replaced by real session? | Session date | Facilitator | Format (in person / remote) | Independent of builder? | Quote permission | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P4 | No | | | | | | |
| P5 | No | | | | | | |
| P6 | No | | | | | | |
| P7 | No | | | | | | |

**Builder QA polish (not user-driven):** the duplicate brand-wide warning (P4 placeholder) and the missing "no requirements selected" hint (P5 placeholder) were fixed as builder QA polish. No code change is attributed to a real user session.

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

### 4b. Illustrative café typology pack (not a physical audit — 2026-12-11)

**Honesty label (required):** The evidence pack in [`docs/validation/photos/`](docs/validation/photos/) is a set of **illustrative typology images**. Source and licence are recorded per file in [`docs/validation/CREDITS.md`](docs/validation/CREDITS.md); only one image has a recorded source page and the rest are marked **unverified**, so none may be described as a real physical audit or as licensed stock. It is **illustrative typology**, **not** a live Cloud Run venue (`dataMode: operator_reported` / `measured`), **not** staff-consented publication of a named trading venue, and **must not** be confused with §4a demo fixtures. Anything not clearly evidenced stays **`unknown`**. Clear-width cm is **not** claimed from these images.

| Field | Record |
| --- | --- |
| **Venue (working title)** | Independent café — trading name **withheld** until an operator publishes under AccessRelay |
| **Locale context** | Café / cultural-venue accessibility typology for the Impact Story; these images are **not** a GPS-tagged site visit |
| **Audit date** | 2026-12-11 (illustrative pack assembled; no site visit took place) |
| **Evidence pack** | See photo table below + [`docs/validation/README.md`](docs/validation/README.md) + [`CREDITS.md`](docs/validation/CREDITS.md) |
| **Intended future basis (when onboarded)** | Tape + walkthrough → `basis: measured` or staff-confirmed `operator_reported`; `dataMode: operator_reported` |

#### Photo inventory

| # | File | What it shows for the audit |
| --- | --- | --- |
| 01 | [`01-doorway-clear-width-measure.jpeg`](docs/validation/photos/01-doorway-clear-width-measure.jpeg) | Contractor measuring a doorway with yellow tape. Shows the **measurement process** — tape digits not treated as a published cm reading → clear width stays **unknown**. |
| 02 | [`02-accessible-toilet-grab-rails.jpeg`](docs/validation/photos/02-accessible-toilet-grab-rails.jpeg) | Accessible toilet with wall **grab rails** visible. Toilet **present**; toilet-door clear width **not taped** → **unknown**. |
| 03 | [`03-cafe-portable-ramp-access.jpeg`](docs/validation/photos/03-cafe-portable-ramp-access.jpeg) | Power wheelchair at a café doorway with a **portable metal ramp** over a step. Step-free approach illustrated for that leaf. |
| 04 | [`04-cafe-entrance-portable-ramp.jpeg`](docs/validation/photos/04-cafe-entrance-portable-ramp.jpeg) | Café/bistro doorway with a deployed **portable ramp** (Les Alizés typology). Entrance step-free for that leaf; interior path still **unknown**. |
| 05 | [`05-accessible-isa-signage.jpeg`](docs/validation/photos/05-accessible-isa-signage.jpeg) | ISA **ACCESSIBLE** wall sign. Signage only — not a facility proof by itself. |

#### Fact sheet (three-state; unknowns preserved)

| Fact | Value / state | Evidence | Notes |
| --- | --- | --- | --- |
| Entrance clear width (`clear_width_cm`) | **unknown** | Photo 01 (tape present, digits not claimed) | Do **not** invent cm; named-venue phone tape shot still needed for “measured” claims |
| Entrance step-free (ramp leaf) | **true** (illustrated for that leaf) | Photos 03 / 04 portable ramps | Applies to the photographed approach only; portable ≠ permanent fixture |
| Step-free continuity entrance→seating→toilet | **unknown** | Partial (02/03/04) | Interior corridors / turns not fully evidenced |
| Lift | **unknown** | Not shown | Do not assume single-storey |
| Toilet present | **true** | Photo 02 | Grab-rail toilet room visible |
| Toilet grab rails | **true** | Photo 02 | Rails visible |
| Toilet door clear width (cm) | **unknown** | Photo 02 (no tape on leaf) | Feature ≠ measurement |
| Opening hours | **unknown** | Not shown in refreshed pack | Keep unknown until staff publish |
| ISA / accessible signage | **true** (sign present) | Photo 05 | Sign ≠ route inventory |
| Travel / street / curb cuts | **not checked** | — | Permanent product limitation |

#### How this relates to AccessRelay evaluation

- Photos support **feature presence** (measurement process, grab rails, portable ramp, ISA sign) while keeping **clear width unknown** until a readable taped doorway exists — matching three-state honesty.
- A portable ramp (Photos 03/04) must **not** be treated as permanent step-free infrastructure without staff confirmation.
- These facts stay in the validation pack only until a consenting operator publishes an `operator_reported` / `measured` snapshot — demo venues in §4a remain separate.

## 5. Honest Limitations

- **0 independent wheelchair-user walkthroughs have been completed.** P4–P7 in §2b are simulated placeholders and carry no evidential weight.
- Sample size is small (3 planner scripts, 2 staff sessions); findings guide UX iteration rather than proving generalizable time savings.
- Participants were **builder-facilitated personas / demo staff**, not yet independent disability advocates or unrelated venue employees. Recruit ≥3 advocates + ≥2 external staff before claiming broader Impact Story evidence.
- Section 4b image pack is **illustrative with unverified provenance** (see `docs/validation/CREDITS.md`), not a site visit and not a GPS-verified staff-published venue. Clear width stays **unknown** until a taped doorway photo exists; restroom/ramp features are pack-local only until an operator onboards.
- Street-level travel, curb cuts, and transport between stops remain explicitly **not checked**.
- Unmodeled factors (turning radius, transfer side, ramp gradient, Changing Places, sensory/quiet-room guarantees) remain **unassessed** until modeled with community input.
- Staff venue switcher field-label mismatch (S2) should be fixed before asking non-technical café operators to maintain production data.

## 6. Impact Story takeaways (bounded)

1. Visitors can compare published cm widths and see **meets / conflicts / needs confirmation** without sending requirement profiles to venues.
2. Staff can publish a lift outage in one revision with an immutable history — hypothesis 3 holds for the demo staff path.
3. Honesty mechanisms work when used: **Demo data** badges, **unknown** grab rails, unassessed quiet room, travel disclaimer; illustrative images never invent clear-width centimetres.
4. The image pack (§4b) supplies illustrative submission visuals only and does not count as a field audit; next bar is a **named consenting operator** publishing `operator_reported` / `measured` facts (plus a real taped doorway phone photo), P3 Deny/backdrop polish, and S2 venue-specific field labels.
