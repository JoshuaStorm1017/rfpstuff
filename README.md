# RFPStuff

RFPStuff is a free, self-hosted response-operations workspace for teams answering RFPs, security questionnaires, renewal requests, and customer due diligence. It keeps response projects, customer questions, reusable approved answers, supporting evidence, reviewer decisions, and audit history in an open local dataset with no license-enforced seat or questionnaire limits. The included identity model is one local audit session, with optional trusted-proxy actor attribution for authenticated deployments.

The product is an independent alternative to hosted response platforms such as Loopio, Responsive, and Conveyor. It is not affiliated with those companies.

## Product capabilities

- Response command center with live project, deadline, review, blocker, risk, stale-content, and approval metrics.
- Response project lifecycle from intake and drafting through review, submission, won, and lost outcomes.
- Question queue with project, writer, reviewer, confidence, risk, due-date, overdue, search, filter, and sort controls.
- Canonical answer library with verification state, content owner, tags, sources, review dates, evidence, and real usage counts.
- Evidence register for certifications, policies, reports, diagrams, test results, and customer references.
- Approval register with pending, approved, and returned decisions, comments, and timestamps.
- Search, filter, sort, detail, create, edit, archive, restore, and open-format exports across operational collections; approval records use append-only workflow controls instead of generic edit/archive controls.
- Full, untruncated actor-attributed activity history and local workspace settings.
- Response project progress with linked-question drill-down and project-scoped question queues.
- Versioned response-project packages containing the project, every linked question and approval, and all transitively referenced canonical answers and evidence. Packages merge into another workspace without replacing existing records.
- Atomic on-disk JSON persistence with configurable storage location.
- Full workspace JSON import/export plus JSON and CSV export for each collection.
- Responsive desktop and mobile interface without external fonts, scripts, analytics, or paid credentials.

## Workflow integrity

RFPStuff enforces the response controls that are easy to lose in spreadsheets:

- Only verified canonical answers can be reused. Reuse replaces the question draft, raises confidence, increments the library usage count, and records activity.
- High- and critical-risk answers require linked evidence in `Current` state before review.
- Submitting an answer creates or reopens a reviewer approval record.
- Approving or returning from either the question or approval register keeps the linked records synchronized.
- Every approval record is append-only. Pending decisions change only through explicit approve/return actions; completed decisions cannot be patched, archived, restored, or hidden, and a question can have at most one pending review.
- Editing reviewed question content automatically moves an approved answer to `Needs changes`, retains its completed approval history, records an actor-attributed invalidation event, and requires a fresh submit/review cycle. Submitted answer content is immutable.
- Returned answers require reviewer comments.
- A response cannot be submitted without an active question set, a submission URI, and every active question in an approved or submitted state.
- Referenced records cannot be archived until their active dependents are archived or unlinked.
- Restore validates relationships before reactivating a record.
- Full workspace imports validate required collections, path-safe IDs, field values, dates, relationships, timestamps, session data, product identity, and every activity event's safe actor/action/entity/metadata provenance before writing. Archived records may retain links to archived records so a valid exported history round-trips intact.
- Project-package imports validate an exact dependency manifest and complete relationship graph, preserve every existing record, retain non-conflicting source IDs, and remap conflicting IDs together with all imported relationships. Packages cannot inject source activity; the receiving workspace records the merge under its authenticated local actor.

## Requirements

- Node.js 24 or newer
- npm, included with Node.js

RFPStuff has no runtime package dependencies and needs no external database or service credential.

## Run locally

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:4220](http://127.0.0.1:4220). The first request creates `data/rfpstuff.json` from the realistic Northstar Software dataset. The generated `data/` directory is ignored by git.

To use another host or port:

```bash
HOST=0.0.0.0 PORT=8080 npm start
```

To relocate the durable data file:

```bash
RFPSTUFF_DATA=/srv/rfpstuff/workspace.json npm start
```

The target directory must be writable by the Node.js process. Writes use a temporary sibling file followed by an atomic rename, which protects the previous complete snapshot if a process exits during serialization.

JSON request bodies default to a 100 MiB limit. Set `RFPSTUFF_MAX_IMPORT_MB` to a value from 1 through 1024 before starting the server when a trusted workspace or project-package export is larger:

```bash
RFPSTUFF_MAX_IMPORT_MB=256 npm start
```

Set the limit above the largest export you need to restore. Larger values allow the Node.js process to retain larger request and response payloads in memory, so keep the service private and import only trusted files.

## Scripts

```bash
npm run dev          # Start the local HTTP server on port 4220
npm start            # Start the same server for self-hosting
npm run typecheck    # Parse-check server, browser, scripts, and tests
npm run lint         # Scan source for unfinished implementation markers
npm test             # Run domain and socket-free API tests serially
npm run build        # Run typecheck/lint and write the build manifest
npm run secret-scan  # Scan project files for credential-shaped values
```

## Application layout

```text
public/
  index.html       Browser entry point
  app.js           Navigation, workbenches, forms, workflows, and rendering
  styles.css       Responsive visual system
server/
  config.js        Product schema, fields, metrics, actions, and seeded records
  domain.js        Validation, workflow rules, analytics, imports, and exports
  routes.js        JSON API, serialized mutations, and downloads
  store.js         Atomic local persistence
  index.js         HTTP server and hardened static-file delivery
scripts/
  build.js         Reproducible build manifest
  lint.js          Source completion scan
  secret-scan.js   Local publication safety scan
tests/
  domain.test.js   Response rules, validation, analytics, archive, and import tests
  api.test.js      Persisted API mutation, workflow, export, and restore tests
```

## HTTP API

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/state` | Read the complete shaped workspace and computed analytics |
| `POST` | `/api/{collection}` | Create a validated record |
| `GET` | `/api/{collection}/{id}` | Read one active or archived record |
| `PATCH` | `/api/{collection}/{id}` | Update an active operational record; approval records are append-only |
| `POST` | `/api/{collection}/{id}/archive` | Archive an unreferenced non-approval record |
| `POST` | `/api/{collection}/{id}/restore` | Validate and restore an archived non-approval record |
| `POST` | `/api/actions/{action}` | Run a configured response workflow |
| `PATCH` | `/api/workspace` | Update validated operating settings |
| `GET` | `/api/export/all.json` | Download a full portable workspace snapshot |
| `GET` | `/api/export/{collection}.json` | Download one collection as JSON |
| `GET` | `/api/export/{collection}.csv` | Download one collection as CSV |
| `GET` | `/api/export/project/{id}.json` | Download one dependency-complete response-project package |
| `POST` | `/api/import` | Validate and replace the workspace from JSON |
| `POST` | `/api/import/project` | Validate and merge a response-project package, remapping conflicts |

Supported collection keys are `responseProjects`, `questions`, `answerLibrary`, `evidence`, and `approvals`. Mutation requests use JSON and return the refreshed workspace, including recomputed analytics and activity.

## Data ownership and recovery

The full JSON export is the canonical escape hatch. It contains workspace settings, local session details, every active and archived business record, the complete activity log, a schema version, and an export timestamp. Per-collection exports include archived records so historical decisions remain portable.

Each response-project detail view also exports a versioned portable package. It contains exactly one project, all active and archived questions for that project, their approval history, every referenced canonical answer, and all evidence referenced by either the questions or answers. **Merge project package** in Settings validates the package before adding it. Existing workspace records are never overwritten; any conflicting imported IDs are replaced with safe generated IDs and all imported relationships are rewritten atomically. Project packages do not import activity events: the receiving workspace creates one local, actor-attributed merge event instead.

Before a large import or infrastructure change, export the current workspace and retain that file outside the live data directory. Imports replace the operational workspace only after all validation succeeds. An invalid import leaves the existing file unchanged. If an export exceeds the default 100 MiB request limit, restart with `RFPSTUFF_MAX_IMPORT_MB` set above the file size before restoring it.

CSV exports quote commas, quotes, and line breaks and neutralize spreadsheet formula prefixes in string cells.

## Authentication and deployment

The included session is a local accountability model, not an internet identity provider. State-changing API requests require JSON and reject cross-origin browser requests. For network deployment:

1. Run one Node.js process against one writable data file.
2. Put the process behind a trusted reverse proxy that terminates TLS and authenticates users.
3. Restrict filesystem access to the service account and back up the data file.
4. Keep the response workspace private because customer requests and evidence can contain confidential material.
5. Use a transactional database adapter before enabling multiple application processes or high-concurrency multi-operator writes.

The server serializes mutations within one process and sends content-security, frame, referrer, and MIME-sniffing protections. It does not transmit product data to third parties.

### Optional reverse-proxy actor attribution

An authenticating reverse proxy can attach its verified user name to each mutation audit event:

```bash
RFPSTUFF_TRUST_REMOTE_USER=true npm start
```

When enabled, RFPStuff reads the sanitized `X-Remote-User` request header for activity attribution while leaving the durable local session unchanged. This header is attribution only; the reverse proxy remains responsible for authentication and authorization. The proxy must remove every client-supplied `X-Remote-User` header before injecting its own verified value, preserve the external `Host` header, terminate TLS, and deny unauthenticated access. Do not enable this option when clients can reach the Node.js process directly.

## Validation

Run the complete local gate before publishing or deploying:

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
npm run secret-scan
```

## License

RFPStuff is available under the MIT License. See `LICENSE`.
