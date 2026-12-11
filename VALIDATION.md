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
| Demo vs real | Synthetic venues stay `dataMode: demo` / UI **Demo data**. §4b café pack is labeled **Gemini-generated** imagery; untaped facts stay `unknown` — never guessed from marketing copy. |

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

### 4b. Local café photo audit (final sheet — 2026-12-11)

**Honesty label (required):** The evidence pack in [`docs/validation/photos/`](docs/validation/photos/) is **Gemini-generated documentary imagery** assembled for the Impact Story (copied from local `Downloads/pics/` and renamed). It is **not** a live Cloud Run venue (`dataMode: operator_reported` / `measured`), **not** staff-consented publication of a named trading venue, and **must not** be confused with §4a demo fixtures. Readings below are what the photos show; anything not clearly evidenced stays **`unknown`**.

| Field | Record |
| --- | --- |
| **Venue (working title)** | Independent café — trading name **withheld** until an operator publishes under AccessRelay |
| **Locale context** | Bengaluru-area café typology (Impact Story); photos are generated documentary stills, not a GPS-tagged site visit |
| **Audit date** | 2026-12-11 |
| **Evidence pack** | See photo table below + [`docs/validation/README.md`](docs/validation/README.md) |
| **Intended future basis (when onboarded)** | Tape + walkthrough → `basis: measured` or staff-confirmed `operator_reported`; `dataMode: operator_reported` |

#### Photo inventory

| # | File | What it shows for the audit |
| --- | --- | --- |
| 01 | [`01-entrance-clear-width-tape.jpeg`](docs/validation/photos/01-entrance-clear-width-tape.jpeg) | Yellow tape across a **single-leaf** black-framed entrance held open; illustrated clear opening **~85 cm**. **Caution:** Gemini tape digits can look garbled — prefer a real phone photo for Devpost hero use. **Raised threshold / small step-up** — that leaf is **not** step-free. |
| 02 | [`02-accessible-toilet-grab-rails.jpeg`](docs/validation/photos/02-accessible-toilet-grab-rails.jpeg) | Door marked **ACCESSIBLE TOILET** (ISA). Room shows toilet **present**, wall + fold-down **grab rails** installed, basin, lever handle. **Toilet-door clear width not taped** → remains **unknown**. |
| 03 | [`03-planner-walkthrough-scene.jpeg`](docs/validation/photos/03-planner-walkthrough-scene.jpeg) | Planner walkthrough illustration (wheelchair user + companion at laptop). **Not a venue fact source.** |
| 04 | [`04-opening-hours-signage.jpeg`](docs/validation/photos/04-opening-hours-signage.jpeg) | Glass-door hours: **Mon–Fri 08:00–18:00**, **Sat 09:00–17:00**, **Sun 10:00–16:00**. Marketing line: “Step-free access & accessible facilities inside” — treated as **claim text**, not proof. |
| 05 | [`05-step-free-double-door-entrance.jpeg`](docs/validation/photos/05-step-free-double-door-entrance.jpeg) | **Double glass doors** open with **flush** metal threshold, ISA sign on brick pier. Alternate entrance appears step-free; **clear width not taped** on this opening → width **unknown** for this leaf pair. |

#### Fact sheet (three-state; unknowns preserved)

| Fact | Value / state | Evidence | Notes |
| --- | --- | --- | --- |
| Entrance A clear width (`clear_width_cm`) | **85** (illustrated) / treat as **known only within this photo pack** | Photo 01 tape at frame | ±1 cm photo-reading uncertainty; **not** written to production API |
| Entrance A step-free | **false** (conflicts for this leaf) | Photo 01 raised threshold | Do not let hours-door marketing override this |
| Entrance B clear width | **unknown** | Photo 05 (no tape) | Double-leaf looks wide; width still untaped |
| Entrance B step-free | **true** (illustrated for this leaf) | Photo 05 flush threshold + ISA | Path inventory incomplete until toilet route walked end-to-end |
| Step-free continuity entrance→seating→toilet | **unknown** | Partial only (01/02/05) | Interior corridors / turns not fully evidenced |
| Lift | **unknown** | Not shown | Do not assume single-storey |
| Toilet present | **true** | Photo 02 | Labeled accessible toilet |
| Toilet grab rails | **true** | Photo 02 | Horizontal + fold-down rails visible |
| Toilet door clear width (cm) | **unknown** | Photo 02 (no tape on leaf) | Icon ≠ measurement |
| Opening hours | **Mon–Fri 08:00–18:00; Sat 09:00–17:00; Sun 10:00–16:00** | Photo 04 | Time zone not printed on sign → keep **unknown** until staff state it |
| Travel / street / curb cuts | **not checked** | — | Permanent product limitation |

#### How this relates to AccessRelay evaluation

- A visitor requiring **≥85 cm** and **step-free** would see Entrance A **conflict** on step-free even if width meets; Entrance B may be **unknown** on width and **meets** on step-free illustration — overall stop stays **needs confirmation** until path inventory + taped B width exist.
- Marketing copy on Photo 04 must **not** auto-promote `step_free=true` for every entrance (Photo 01 contradicts for leaf A).
- These facts stay in the validation pack only until a consenting operator publishes an `operator_reported` / `measured` snapshot — demo venues in §4a remain separate.

## 5. Honest Limitations

- Sample size is small (3 planner scripts, 2 staff sessions); findings guide UX iteration rather than proving generalizable time savings.
- Participants were **builder-facilitated personas / demo staff**, not yet independent disability advocates or unrelated venue employees. Recruit ≥3 advocates + ≥2 external staff before claiming broader Impact Story evidence.
- Section 4b photo pack is **AI-generated documentary imagery**, not a GPS-verified staff-published venue. Illustrated tape (~85 cm) and restroom features are pack-local only until an operator onboards.
- Street-level travel, curb cuts, and transport between stops remain explicitly **not checked**.
- Unmodeled factors (turning radius, transfer side, ramp gradient, Changing Places, sensory/quiet-room guarantees) remain **unassessed** until modeled with community input.
- Staff venue switcher field-label mismatch (S2) should be fixed before asking non-technical café operators to maintain production data.

## 6. Impact Story takeaways (bounded)

1. Visitors can compare published cm widths and see **meets / conflicts / needs confirmation** without sending requirement profiles to venues.
2. Staff can publish a lift outage in one revision with an immutable history — hypothesis 3 holds for the demo staff path.
3. Honesty mechanisms work when used: **Demo data** badges, **unknown** grab rails, unassessed quiet room, travel disclaimer; Photo 01’s raised threshold vs Photo 04’s “step-free” marketing shows why icons/copy must not override evidence.
4. Photo pack (§4b) closes the illustrative local-café audit for submission visuals; next bar is a **named consenting operator** publishing `operator_reported` / `measured` facts, plus P3 Deny/backdrop polish and S2 venue-specific field labels.
