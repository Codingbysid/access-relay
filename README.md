# AccessRelay

**Plan an outing using access facts published by the venues themselves.**

AccessRelay is a proposed open-source application for the Open Agentic Web Challenge. It helps wheelchair users compare their requirements with public venue information, identify what still needs confirming, and revise an outing when a venue's facts change.

> **Project status:** documentation and implementation plan only. No application code, live deployment, completed tests, venue partnerships, or user-study results are included in this package.

## Example

“Find a museum and lunch option with step-free access, doorways meeting my chosen minimum clear width, and the toilet features I need.”

The proposed application:

1. Keeps structured requirements in the visitor's browser by default.
2. Asks permission before contacting each participating venue origin.
3. Loads the venue's published agent network and runs it in the browser.
4. Obtains structured public facts through the venue's read actions.
5. Checks those facts with deterministic code and shows evidence for every result.
6. Refreshes and explains affected recommendations when a venue publishes a change.

Missing information remains **unknown**. The application will not infer doorway measurements from photographs or equate a generic accessibility label with suitability.

## Documentation

| File | Contents |
| --- | --- |
| [PRD.md](PRD.md) | Problem, audience, MVP, user journeys, acceptance criteria, validation, and demonstration plan |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Browser/server boundaries, agent protocol, data contracts, evaluation rules, persistence, security, and deployment |
| [BACKEND_IMPLEMENTATION.md](BACKEND_IMPLEMENTATION.md) | Coding-agent instructions, repository layout, API contracts, auth, transactions, inference limits, build milestones, and tests |

Read the PRD first, then architecture, then implementation directions. Keep these files together so their relative links work.

## Planned components

| Component | Purpose |
| --- | --- |
| Coordinator website | Requirements form, browser agent runtime, itinerary and evidence |
| Museum publisher | Public access facts, network, read bridge and staff editor |
| Café publisher | Public access facts for two demo branches, network and read bridge |
| Access engine | Pure three-state compatibility checks with freshness and path validation |
| Venue API | Public immutable snapshots, authorized drafts, atomic publication |
| Inference gateway | Optional bounded publisher-funded forwarding; no server agent orchestration |
| Access Facts Kit | Reusable schema, checker, starter editor, example networks and fixtures |

The hackathon prototype uses three distinct browser origins. They may share deployment code and database infrastructure; this does not imply independent businesses already participate.

## Stack and reference version

Planned stack: TypeScript, React, Vite, Fastify, PostgreSQL, Supabase Auth, Vitest and Playwright. Static frontends deploy to Vercel, with the API on Google Cloud Run behind same-origin API rewrites. Pin actual dependency versions during implementation.

Agent reference: [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), commit `e56bedda9e6bd6df64532303e0faa45bf86a460e`, inspected on 8 December 2026. The corresponding specification is MVP Profile 0.3. Build and validate against the pinned source, then review upstream changes before submission.

## Starting development

This package is not runnable. The following workflow becomes available after the scaffolding milestone creates the package manifests, scripts, migrations, and application source.

1. Scaffold the workspace described in the backend guide.
2. Configure a supported pinned Node version, the pinned package manager, local PostgreSQL, and a test staff-auth project.
3. Copy the generated `.env.example` into a local secret configuration and populate the required values.
4. Apply migrations and seed labeled demonstration venues.
5. Build agent artifacts from the pinned upstream templates.
6. Start coordinator, museum, café, and API services; use distinct browser hostnames and appropriate CORS/bridge policies.
7. Configure a tested inference provider or run the explicitly labeled deterministic explorer.
8. Run type checks, integration tests, browser tests, and the separate real-model smoke test.

The implementation guide defines the intended `pnpm dev`, `pnpm agents:build`, `pnpm agents:check`, and test commands. Do not assume they already exist or that this documentation represents a passing build.

## Public interoperability surface

Every deployed publisher will expose its manifest, resolved network definition, runtime, and public read bridge. Network URLs use the exact network name after the site base. The coordinator runs peer networks using its active inference configuration; peers never receive its model credential.

Venue actions: `get_access_snapshot`, `get_visit_options`, and `get_publisher_venues`. The coordinator will expose a separate stateless `evaluate_public_case` action that evaluates caller-supplied cases without accessing the current visitor's private state.

Schemas and the Access Facts Kit are AccessRelay extensions. They are not official accessibility standards or additions already adopted by the challenge organizers.

## Privacy and limitations

- Default structured requirements remain local. Optional natural-language parsing sends the user's text to the chosen model service with disclosure.
- Browser orchestration does not mean inference stays on the device.
- Venue data is attributed publisher evidence, not independent physical verification.
- Operational information can expire; future lift availability needs reconfirmation.
- Travel between venues is **not checked**. The MVP does not provide accessible street routing or guarantee a journey.
- No booking, payment, automatic outreach, diagnosis collection, or background monitoring after the tab closes is included.
- Demonstration venues and operational simulations must be labeled. Real partnerships and measured results will be added only after they exist.

## Planned verification

Release checks cover schema validation, deterministic requirements, path consistency, staff tenant isolation, revision concurrency, peer consent, credential isolation, cancellation, failure states, inference quotas, keyboard navigation, and live multi-origin execution.

Test targets and evidence requirements are in the PRD and backend guide. No tests have been run against an AccessRelay application yet.

## Challenge submission

Planned deadline: **11 January 2027 at 16:00 UTC / 21:30 IST**, subject to the official rules.

- [ ] Public working application and conforming artifacts
- [ ] Open-source repository with explicit license and upstream notices
- [ ] Actual cross-origin browser-agent demonstration
- [ ] Screenshots and accurate project description
- [ ] Public YouTube video under two minutes with the entrant explaining it
- [ ] Measured user-testing evidence, if obtained
- [ ] Otari account information and actual feedback, if used
- [ ] Final review of the competition's applicable specification version

## Contributing and license

Start with a reproducible issue or a fixture demonstrating a missing access fact or incorrect comparison. For schema changes, update validation, fixtures, compatibility behavior, and documentation together. Preserve unknowns and avoid unsupported claims about user safety or suitability.

Recommended project license: Apache-2.0, to be adopted by the owner in a real `LICENSE` file when the code repository is created. This documentation does not declare a license already selected by the owner. Retain the exact licenses and notices associated with vendored upstream code.

## References

- [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/)
- [Official rules](https://cognizant-agenticweb.devpost.com/rules)
- [Pinned specification](https://github.com/cognizant-ai-labs/agentic-web/blob/e56bedda9e6bd6df64532303e0faa45bf86a460e/docs/worldwide_agentic_web_mvp_spec.md)
- [Reference peer linking](https://github.com/cognizant-ai-labs/agentic-web/blob/e56bedda9e6bd6df64532303e0faa45bf86a460e/skills/agentify-website/references/linking.md)
- [AccessAble survey](https://www.accessable.co.uk/articles/accessibility-and-you-survey-results-2023-2024)
- [Euan's Guide survey announcement](https://www.euansguide.com/news/2026-access-survey)
