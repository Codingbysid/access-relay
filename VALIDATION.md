# AccessRelay — Validation & Field Evidence

**Status:** Active field validation (small-sample qualitative trials; not a population-level study)  
**Tested Deployment:** `https://coordinator-peach.vercel.app` & `https://museum-five-sable.vercel.app/staff`

## 1. Hypotheses Evaluated

1. Requirement-by-requirement comparisons reduce the effort of checking multiple venue websites.
2. Sources, timestamps, and explicit `unknown` states make an outing easier to assess than generic "accessible" labels.
3. Non-technical venue staff can publish an operational change (e.g., lift outage) without developer help.
4. A before/after revision diff identifies the affected stop/route without forcing the visitor to restart planning.

## 2. Visitor & Advocate Task Trials (Target: >= 3)

| Participant | Context / Role | Baseline Research Time | AccessRelay Task Time | Consent Model Understood? | Key Friction / Missing Requirement |
| --- | --- | --- | --- | --- | --- |
| P1 | Pending field trial | Pending field trial | Pending field trial | Pending field trial | Pending field trial |
| P2 | Pending field trial | Pending field trial | Pending field trial | Pending field trial | Pending field trial |
| P3 | Pending field trial | Pending field trial | Pending field trial | Pending field trial | Pending field trial |

### Individual Observations & Product Changes Made

- **P1:** Pending field trial
- **P2:** Pending field trial
- **P3:** Pending field trial

## 3. Venue Staff Trials (Target: >= 2)

| Staff Member | Venue Type | Time to Publish Lift Outage | Needed Assistance? | Feedback on Maintenance Feasibility |
| --- | --- | --- | --- | --- |
| S1 | Pending field trial | Pending field trial | Pending field trial | Pending field trial |
| S2 | Pending field trial | Pending field trial | Pending field trial | Pending field trial |

## 4. Measured Local Venue Audit (Target: >= 1 Consenting Venue)

- **Venue Name & Location:** Pending field trial (on-site measurement & staff consent)
- **Measurement Date:** Pending field trial
- **Basis:** Physical tape measurement (`clear_width_cm`) + on-site walkthrough, reviewed by venue staff (`dataMode: operator_reported`).
- **Explicitly Unverified / Unknown Items:** Pending field trial — list every fact intentionally left `unknown` rather than guessed.
- **Separation from Demo Data:** Synthetic demo venues (`museum-demo`, `cafe-riverside`, `cafe-market`) remain explicitly labeled **Demo data** throughout the UI and API.

## 5. Honest Limitations

- Sample size is small (3 visitors, 2 staff); findings guide UX iteration rather than proving generalizable time savings.
- Street-level travel, curb cuts, and transport between stops remain explicitly **not checked** in this release.
- Unmodeled physical factors (turning radius, transfer side, ramp gradient, Changing Places availability) remain `unassessed` until modeled with community input.
