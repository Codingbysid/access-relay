# AccessRelay — Product Requirements Document

Version: 0.1 • Prepared: 8 December 2026 • Status: implementation proposal

This document specifies work to build. It does not claim that an application, deployment, partnership, user study, or conformance test already exists.

## 1. Product promise

AccessRelay helps a person plan a short outing by asking participating venue websites for their published access facts and comparing those facts with the person's stated requirements.

**Pitch:** “Tell us what access you need. Each venue supplies its facts. AccessRelay checks your plan and shows what still needs confirming.”

Initial audience: wheelchair users planning lunch and a museum visit, and companions helping them plan. Secondary audience: small venue operators who need an uncomplicated way to publish and update access information.

The distinguishing feature is an evidence-backed compatibility check across independently published websites, including visible replanning when a venue's information changes. A venue's “accessible” label is never enough to establish suitability.

## 2. Problem and evidence

AccessAble's 2023–24 survey reported that researching accessibility before a new venue visit typically took 20 minutes to one hour. Euan's Guide's 2026 survey announcement reports that 65% of respondents to the previous survey lost more than an hour per week researching, calling ahead, and planning around missing information. These are findings from UK surveys, not evidence of adoption or measured impact for AccessRelay or India.

Source links are in §13. Validate the proposed workflow with people who have relevant access requirements before expanding scope.

### Hypotheses to test

1. A requirement-by-requirement comparison reduces the effort of checking multiple venue websites.
2. Sources, timestamps, and explicit unknowns make a proposed outing easier to assess.
3. Venue staff can update an important fact without technical assistance.
4. A useful change notification identifies the affected stop and requirement without forcing the user to restart planning.

## 3. First release scope

Build one coordinator site and two venue-publisher sites on three distinct browser origins. The museum site publishes a museum network; the café site publishes a café network covering two clearly identified demo café branches. Shared starter code is acceptable; describe these honestly as separately deployed demonstration publishers until independent operators adopt them.

The MVP includes:

- A structured requirements form; optional natural-language assistance with a separate model-disclosure explanation.
- Step-free access, minimum clear doorway width, required toilet features, visit date/time, and venue opening intervals.
- A small catalogue of declared internal access paths, such as entrance → gallery and entrance → toilet.
- Explicit permission before contacting another origin.
- Public conforming agent artifacts, a browser runtime, and callable venue read actions.
- Source-backed facts with observation dates, expiry, revisions, and demo-data labels.
- Local deterministic compatibility checks and a two-stop itinerary.
- Venue operator authentication, draft editing, and atomic publication of a new revision.
- Manual “Refresh venue information” with a before/after explanation.
- Local itinerary export, including evidence and limitations.
- An open-source Access Facts Kit: schemas, checker, editor starter, example networks, and fixtures.

### Explicitly outside the MVP

Street navigation, guaranteed accessible journeys, medical advice, bookings, payments, automated calls or emails, diagnosis collection, arbitrary website scraping, global discovery, background monitoring after the tab closes, model training, and universal accessibility certification.

Travel between venues is always labeled **not checked** in this version. A compatible venue pair must never be advertised as an end-to-end accessible journey. A wheelchair's width is not automatically a user's minimum doorway requirement; the user chooses their own clearance needs.

## 4. Main user journeys

### A. Plan an outing

1. The user selects required features and dates through accessible controls.
2. AccessRelay stores these requirements in memory, without sending them to venues.
3. The user reviews the destination origin and exact public-fact request before first contact. A denial causes zero requests to that destination.
4. The browser loads the exact named peer network and runs it through the active inference configuration.
5. The peer network calls its own registered read capability, returning a structured snapshot from its origin.
6. AccessRelay validates the snapshot, retains its provenance, and compares it with the requirements locally.
7. The itinerary shows every requirement, its result, its source, and the last-confirmed time.
8. The user may revise requirements or export a local report. Neither action requires a visitor account.

### B. Deal with uncertainty

A missing, expired, contradictory, or malformed relevant fact produces **unknown**. The interface says what is missing and drafts a precise question, for example: “What is the clear opening width of the side entrance in centimetres?” The question is not sent automatically.

If no option meets all required constraints, show the blockers and unknowns. Never silently remove a requirement or select a conflicting venue to complete a plan.

### C. Respond to a venue change

1. A staff member on the museum's own site changes a lift's status and publishes a new revision.
2. The user refreshes the outing. This is an explicit foreground refresh, not a claim of push monitoring.
3. AccessRelay compares new and previous snapshot revisions, reruns the checker, and highlights the affected path and stop.
4. If a published ground-floor alternative meets all requirements, offer it. Otherwise show that no supported alternative was found.

### D. Publish venue facts

A verified staff account edits only assigned venues. The editor previews changes and distinguishes observed, operator-reported, and demonstration facts. Publishing validates the whole snapshot and atomically exposes a new revision. Staff may set a value to unknown instead of filling an unsupported field.

## 5. Functional requirements and acceptance

| ID | Requirement | Acceptance condition |
| --- | --- | --- |
| FR-01 | Requirements entry | Keyboard users can enter and revise all supported constraints; required and optional preferences are separate. |
| FR-02 | Local comparison | No requirement profile is included in peer requests, logs, or public artifacts. |
| FR-03 | Browser agents | A live run includes a front agent, internal delegation, a second-origin network, and a grounded capability. |
| FR-04 | Explicit contact | Denying an origin produces no manifest fetch, frame load, preconnect, or API call to it. |
| FR-05 | Evidence | Every assessment references fact IDs and the exact snapshot revision used. |
| FR-06 | Honest unknowns | Missing or stale evidence never produces a positive match. |
| FR-07 | Path consistency | The entrance, gallery, and toilet evidence belongs to a connected, declared path; unrelated favorable facts cannot be combined. |
| FR-08 | Change handling | A lift-outage fixture changes the relevant result and identifies the affected path after refresh. |
| FR-09 | Tenant isolation | A café operator cannot edit museum drafts or published data, including by changing request IDs. |
| FR-10 | Public interoperability | A fresh caller origin can request public venue facts through the published read bridge. |
| FR-11 | Inference choice | Default funded inference and at least one tested BYOK configuration work; unavailable inference is reported honestly. |
| FR-12 | Export | User-triggered export contains requirements, evidence, revisions, warnings, and creation time, without credentials. |

## 6. Result semantics

API values: `meets`, `conflicts`, `unknown`. UI labels: “Meets stated requirements”, “Conflicts with a requirement”, and “Needs confirmation”. These are comparisons against published evidence, never guarantees of physical accessibility.

- A requirement **meets** only when sufficient current evidence supports it.
- A requirement **conflicts** when valid current evidence proves a violation.
- A requirement is **unknown** when evidence cannot support a decision.
- For a single path with multiple required constraints: any conflict makes it conflicting; otherwise any unknown makes it unknown; otherwise it meets.
- Across valid alternative paths: one fully matching path is enough; if none matches but one is unknown, the venue remains unknown; if every valid path conflicts, it conflicts. An incomplete path inventory remains unknown unless a fully evidenced route is available.
- Overall itinerary status follows required constraints and opening times. Unverified travel remains a separate permanent limitation, even when venue checks meet.

An “accessible toilet” request must be expanded into user-reviewed supported features, such as step-free access and clear door width. Unsupported needs remain visible as unassessed requirements and prevent an overall positive claim.

## 7. Experience and accessibility

Primary view: requirements alongside a two-stop itinerary and expandable evidence cards. Avoid an obligatory chat-only workflow.

- Logical headings, explicit labels, keyboard navigation, visible focus, sufficient contrast, and non-color status labels.
- Consent dialogs identify the actual origin prominently, show the full outgoing payload, and restore focus on close.
- Changes use a concise live-region announcement, not a full-page stream of narration.
- Motion respects reduced-motion settings. A map is optional and never the only way to understand results.
- Dates show venue time zones. Refresh and inference failures do not erase previously inspected evidence, but old results are marked not refreshed.
- Target WCAG 2.2 AA practices and run automated plus manual checks. Do not claim certification from an automated scan.

## 8. Privacy and trust

Structured requirements stay in the coordinator browser by default. Venue calls ask for public facts using fixed fields such as venue ID and visit date. They contain no diagnosis, name, contact details, requirement profile, or raw user prompt.

Optional natural-language parsing sends the entered text to the selected inference service only after the user chooses that mode and sees the disclosure. Optional AI explanations may disclose derived requirements; deterministic explanation templates are the default. “Browser execution” does not mean that inference requests stay on the device.

Public venue facts are publisher claims. HTTPS and revision integrity establish origin and consistency, not truth. Preserve report type and author role; never relabel operator-reported data as independently verified. Allow user reports of discrepancies without automatically replacing published facts.

## 9. Release measurements

These are proposed release targets, not achieved results:

| Measure | Target |
| --- | --- |
| Relevant interviews | At least 3 users/advocates and 2 venue staff conversations |
| Task trials | At least 3 observed planning tasks with documented limitations |
| Real facts | One consenting venue with staff-reviewed facts; demo venues labeled separately |
| Checker evaluation | At least 30 reviewed cases, including unknowns and contradictory evidence |
| False positive matches | Zero in the curated release test set; no general accuracy claim |
| Consent isolation | Zero destination requests after denial in instrumented browser tests |
| Update consistency | No mixed-revision public response in concurrent publication tests |
| Deterministic evaluation | Under 100 ms for 20 small venue snapshots on the measured reference device |
| Live AI run | Measured completion time and cost, with a bounded timeout; no invented latency result |

Compare task time and unresolved questions with the person's ordinary process. Report sample size and individual results; do not infer population-wide benefit from three participants.

## 10. Delivery plan

Estimated effort: 12–16 focused development days, contingent on available implementation time and access to users.

| Phase | Work | Exit condition |
| --- | --- | --- |
| 1 | Interviews, supported constraints, fixtures | Scope confirmed with concrete examples |
| 2 | Schemas and deterministic checker | Reviewed cases pass |
| 3 | Venue API, editor, authentication | Tenant checks and revision publication pass |
| 4 | Three browser origins and agent networks | Real peer invocation yields structured facts |
| 5 | Itinerary UI, refresh, inference limits | Main and failure flows work accessibly |
| 6 | User trials, fixes, documentation, video | Evidence and submission checklist complete |

The stated submission deadline is **11 January 2027, 16:00 UTC / 21:30 IST**. Recheck the official rules before submission. Pin the implementation's spec/runtime version and review compatibility with the version applicable under the competition rules; current main and the submission-period baseline may differ.

## 11. Demonstration and submission

Use a 110-second video with the entrant's own explanation:

1. 0–15 s: show a concrete user's requirements.
2. 15–40 s: approve destination contacts and show separate venue origins supplying facts.
3. 40–65 s: inspect a match, a conflict, and an unknown.
4. 65–90 s: publish a lift outage, refresh, and show the changed recommendation.
5. 90–110 s: show the reusable kit and measured user-testing evidence, if obtained.

Required deliverables: public site URL, public agent artifacts, browser runtime, source repository with chosen open-source license, text description, screenshots, and publicly viewable YouTube demonstration under two minutes. If Otari is used, include the account email and actual product feedback requested by the challenge. Keep demonstration data and research results clearly distinguishable.

## 12. Decisions and risks

- Highest risk: reliable venue data. Start with a tiny, inspected catalogue and never infer measurements from photographs.
- Staff access is a dependency. Demo mode remains available, but is not a substitute for real validation.
- Runtime integration has known limitations; address outgoing text and cancellation in an explicit adapter and tested patches.
- No bookings in the MVP. This keeps development focused on evidence, interoperability, and usability.
- Success depends on usefulness and demonstrated quality; this concept provides no guarantee of a prize.

## 13. References and related documents

- [Architecture](ARCHITECTURE.md)
- [Backend and coding directions](BACKEND_IMPLEMENTATION.md)
- [Project README](README.md)
- [AccessAble 2023–24 survey](https://www.accessable.co.uk/articles/accessibility-and-you-survey-results-2023-2024)
- [Euan's Guide 2026 survey announcement](https://www.euansguide.com/news/2026-access-survey)
- [Challenge rules](https://cognizant-agenticweb.devpost.com/rules)
- [Open Agentic Web specification](https://github.com/cognizant-ai-labs/agentic-web/blob/e56bedda9e6bd6df64532303e0faa45bf86a460e/docs/worldwide_agentic_web_mvp_spec.md)
