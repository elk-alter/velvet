---
name: velvet-development
description: Plan, implement, verify, release, and hand off changes to the Velvet local video library. Use for Velvet performance, UI, scraping, storage organization, regressions, and authorized service maintenance in a Velvet checkout.
---

# Velvet development

Locate the Velvet checkout. Check Git status, VERSION, and current context in the checkout's docs/HANDOFF.md. For runtime work, verify the served source path, service identity, and health. Develop in a separate checkout from the serving copy, since separate VELVET_DATA does not isolate static assets. Keep existing edits and use synthetic media, an independent data directory, and a free port for verification.

Compare the published commit, development checkout, installed files and data schema before an upgrade. Post-release local fixes may already be installed without a new release. Preserve and review those fixes before changing the candidate.

## Route by task

Resolve the following repository paths from the Velvet checkout, including when this skill is installed separately.

| Task | Read in the checkout |
|---|---|
| Plan or change scope | AGENTS.md, docs/PLAN-INDEX.md, the linked version requirements, and docs/DELIVERY-STATUS.md |
| Implement or review | AGENTS.md, docs/development/README.md, and the relevant module, API, or data contract |
| Measure or accept | docs/development/TESTING.md and the active requirement's baseline and acceptance criteria |
| Change organization, recovery, or restore | docs/development/ORGANIZATION-API.md, docs/development/DATA.md, docs/ALPHA6-OPERATIONS.md, and the relevant ADR |
| Work on Windows LAN accounts | docs/LAN-ACCESS-REQUIREMENTS.md and the Beta.1 gates in docs/POST-ALPHA-PLAN.md |
| Release or maintain a service | docs/RELEASING.md and docs/DEPLOYMENT.md |

Use the current requested version and the linked requirements. Historical audits and release notes provide context and evidence. Record requirement ID, change, test conditions, results, and gaps. Update the authoritative doc and evidence links. Use the [handoff template](references/handoff-template.md) when transferring work.

## Working with the current layout

The root contains the service, service control, and offline backup entry points (`app.py`, `service_control.py`, `full_backup.py`). Look in `velvet/` for business modules, `velvet/scrapers/` for source adapters, `web/` for browser assets, and `tests/` for regressions. A historical tag may have a flat layout. Read that tag's files and commands when verifying an older release.

From the checkout root, run a focused test with `python -m unittest tests.test_app` and the full suite with `python -m unittest discover -s tests -t .`. Layout changes should work through existing entry points, an unpacked archive, and a built container. Keep the default data path and HTTP asset URLs compatible. Check `UI_ASSETS`, HTML references and the Docker build context when moving or adding web assets.

## Velvet invariants

- Treat real source media as read-only for development, scanning and planning. Actual organization requires authorization for the specific execution plan. Preserve approved scope, file identity and proof, durable checkpoints, and reconcile protection. Restore of the database requires separate reconciliation of physical file operations.
- Preserve manual locks and decisions, ratings, playback progress, exclusions, and privacy masking. Folder collections are presentation groups distinct from movie, version, and part identity. Automatic OCR scores are heuristics.
- Verify changes through the public entry point with synthetic data. Inspect code to read constants, since importing app.py initializes data. Extend existing queue and navigation lifecycles when changing tasks or views.
- Recognition rules need positive examples, counterexamples, evidence and manual-override tests. Check card/detail/filter agreement, original metadata preservation and old projected indexes. Studio rules require a documented source and a bounded code/name match.
- Select targeted tests during implementation. At release, run the complete suite, browser acceptance, performance and upgrade/rollback gates from the active requirements. Report current results separately from historical evidence.
- Exercise the Windows ZIP from the candidate commit with the documented installer rehearsal. Confirm the active code and data directory after upgrade and rollback. For LAN changes check administrator writes, viewer denial on protected URLs, certificate trust, and an independent device. Record a loopback test and a physical device result separately.
- Keep private paths, real images, media, runtime data, OCR output, and credentials out of commits and reports. Check relevant tests and actual browser behavior. Use release.py --check for tracked or staged public files and run tests separately.
- Report implemented, accepted, merged, released, and deployed as separate facts. Follow existing user authorization for publishing and runtime operations. For an authorized upgrade, verify the process, drain work safely, back up data, preserve automation settings, and verify the new health response.


## Automatic archive rules

For B8–B9 work, exercise the disk-management rule screen against a synthetic registered source and a disjoint target. Check both the source bytes and the existing video identity after copy, repeat scan, loss of the mounted directory, and restore. A confirmed rule may authorize future verified copies within its recorded roots. Moving originals still requires a separately approved fixed plan. Verify late artwork without creating another media job. Use the linked version requirements for release gates.

## Frontend platform candidate

When the checkout contains `docs/frontend/README.md`, use it for the active migration milestones. Select the page ID in `docs/frontend/PAGE-MAP.md` and read `DESIGN.md` for route, role, primary action and return behavior. Consult `REVIEW.md` for the tested slice and the remaining gaps.

In this candidate, run `npm ci`, `npm run build`, and `npm test` under `frontend/`. The test launches its own loopback fixture on an ephemeral port. Start the human review with `npm run preview`. Preserve the production listener and the older review endpoints. Use synthetic footage and compare source bytes after physical recovery.

Business views consume application actions, URL state and backend receipts. Keep HeroUI bindings inside the UI adapter and Liquid Glass imports inside the material adapter. Verify copied vendor files against their source and retain the license. Lower material cost independently of navigation, player identity and authorization. Keep the role-specific production rollout separate from fixture acceptance.
