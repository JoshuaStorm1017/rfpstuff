# RFPStuff product specification

## Product position

RFPStuff is a free, self-hosted alternative to Loopio, Responsive, and Conveyor for teams that answer RFPs, security questionnaires, and due-diligence requests.

Commercial response platforms commonly put the reusable answer library, reviewer history, assignments, and finished submissions behind quote-based plans, paid seats, and proprietary exports. The expensive part is not typing an answer; it is preserving trustworthy institutional knowledge and proving who approved it.

**Anti-lock-in headline: Own every answer, every approval, and every submitted response—without per-seat or questionnaire limits.**

## Users and exact workflows

### Response lead

1. Configure the organization, default response SLA, review cadence, risk policy, and submission naming convention.
2. Create a response project from a customer request, set its due date and owner, and move it from intake through drafting, review, submitted, won, or lost.
3. Add individual questions, assign writers and reviewers, search the answer library, draft answers, record confidence and source evidence, and submit answers for review.
4. Approve or return answers, see blocking questions and overdue work, and keep an audit trail of every workflow mutation.
5. Export a dependency-complete response-project JSON package, individual collections as JSON/CSV, or the full workspace as JSON for final assembly or migration. Project packages can be validated and merged into another workspace without overwriting its existing records.

### Subject-matter expert

1. Filter assigned or overdue questions.
2. Inspect the customer wording, draft an answer, link supporting evidence, and submit it for review.
3. Reuse a canonical answer while preserving customer-specific wording and approval history.

### Content librarian / administrator

1. Create, edit, search, filter, sort, archive, and restore canonical answers.
2. Track category, owner, verification state, last review, next review, tags, source URI, and usage count.
3. Approve, retire, or refresh stale answers and configure workspace settings.

## Data model

- `session`: local user ID, display name, and role.
- `workspace`: organization, default SLA days, review cadence, risk policy, naming convention, timestamps.
- `responseProjects`: ID, title, customer, request type, owner, status, received date, due date, submission URI, win value, notes, timestamps, archive state.
- `questions`: ID, response project relation, section, prompt, answer, status, writer, reviewer, confidence, risk, source URI, due date, timestamps, archive state.
- `answerLibrary`: ID, canonical question, approved answer, category, owner, verification state, tags, source URI, last reviewed date, next review date, usage count, timestamps, archive state.
- `evidence`: ID, title, evidence type, owner, status, source URI, expiry date, notes, timestamps, archive state.
- `approvals`: ID, question relation, reviewer, decision, requested date, decided date, comments, timestamps, archive state.
- `activity`: actor, action, entity type, entity ID, metadata, created timestamp.

All relationships are validated against active records. Business records retain stable IDs and archive history instead of disappearing from audit context. Approval records are append-only and change state only through explicit review workflows.

## Must-have screens

- Response command center with computed due, progress, review-queue, risk, and stale-library metrics.
- Response project workbench with search, filters, sorting, details, editing, archive/restore, and workflow actions.
- Question queue with project, assignee, reviewer, status, risk, confidence, and due-date controls.
- Canonical answer library with review lifecycle and stale-content visibility.
- Evidence register and approval register.
- Detail inspector/editor, activity history, workspace settings, and import/export controls.
- Responsive desktop and 390px mobile layouts with useful loading, empty, validation, and error states.

## Local and self-hosted behavior

- Runs on Node.js 24+ with no paid credentials or external service required.
- Persists workspace data durably on local disk with atomic writes and a configurable data path.
- Ships realistic seeded data that can be replaced, archived, or exported.
- Applies no product-enforced caps to response projects, questions, library answers, evidence, approvals, or activity history. The included identity is one configurable local audit session; authenticated reverse proxies may supply trusted per-mutation actor attribution.
- Provides JSON workspace import/export, dependency-complete project-package export/merge, and per-collection JSON/CSV exports. The JSON body limit defaults to 100 MiB and is configurable from 1–1024 MiB for larger trusted exports.
- Uses an MIT license and documents reverse-proxy authentication plus multi-writer deployment considerations.

## Acceptance criteria

- Operational collections support create, view, edit, search, filter, sort, detail inspection, archive, restore, JSON export, and CSV export. Approval records remain searchable/exportable but deliberately omit generic edit/archive/restore controls to preserve terminal history.
- Required fields, dates, email/URL/path values, select options, and relationships are validated server-side.
- Response, question, approval, and library workflow actions persist changes and append actor-attributed audit events. Review-significant edits invalidate approved answers, preserve completed approvals, and require a fresh review.
- Dashboard metrics and breakdowns are computed from current stored records; charts and counters are not static fixtures.
- Import validates and normalizes an open workspace snapshot before persistence, including strict UTC timestamps and safe actor/action/entity/metadata provenance for every imported activity event.
- Project export includes every linked question and approval plus all transitively referenced canonical answers and evidence. Package import validates the exact manifest and relationship graph, merges atomically, safely remaps every conflicting ID and relationship without overwriting target records, rejects supplied source activity, and records merge provenance locally.
- Navigation has no dead controls. Destructive and consequential actions provide useful confirmation or feedback.
- The UI works at 1280px desktop and 390px mobile without document-level horizontal overflow or console errors.
- Focused tests cover risky validation, approval/workflow behavior, exports, persistence, and API mutation.
- README covers setup, scripts, architecture, features, storage, import/export, and self-host deployment.

## Validation commands

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
npm run secret-scan
```

Also run an explicit unfinished-marker scan, credential/private-key scan, local-server browser workflow, console check, and 1280px/390px geometry check.

## GitHub publishing expectations

After all validation passes and a no-secret scan is clean, initialize a standalone git repository, set the local identity to `JoshuaStorm1017 <JoshuaStorm1017@gmail.com>`, commit the complete app, create the public `JoshuaStorm1017/rfpstuff` repository if absent, push `main`, verify public visibility and tracking, and leave the worktree clean.
