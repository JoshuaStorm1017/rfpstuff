import assert from "node:assert/strict";
import test from "node:test";
import {
  addActivity,
  applyWorkflowAction,
  archiveEntity,
  computeAnalytics,
  createDefaultState,
  createEntity,
  exportProjectPackage,
  exportSnapshot,
  importProjectPackage,
  importSnapshot,
  restoreEntity,
  setActivityActor,
  shapeState,
  toCsv,
  updateEntity,
  validateEntity,
  validateProjectPackage,
  validateSnapshot
} from "../server/domain.js";

test("seeded analytics are computed from the current response records", () => {
  const shaped = shapeState(createDefaultState());
  assert.equal(shaped.config.name, "RFPStuff");
  assert.equal(shaped.analytics.metrics.activeResponses, 2);
  assert.equal(shaped.analytics.metrics.reviewQueue, 1);
  assert.equal(shaped.analytics.metrics.blockingQuestions, 3);
  assert.equal(shaped.analytics.metrics.highRisk, 2);
  assert.equal(shaped.analytics.metrics.approvalRate, 20);
  assert.deepEqual(shaped.analytics.primaryBreakdown, { Review: 1, Drafting: 1, Submitted: 1 });
});

test("entity validation rejects invalid options, dates, ranges, and relationships", () => {
  const state = createDefaultState();
  const invalidProject = validateEntity(state, "responseProjects", {
    ...state.responseProjects[0],
    title: "Bad date response",
    status: "Almost ready",
    receivedDate: "2026-08-01",
    dueDate: "2026-02-30",
    winValue: -4
  });
  assert.equal(invalidProject.ok, false);
  assert.match(invalidProject.errors.join(" "), /Status must be one of/);
  assert.match(invalidProject.errors.join(" "), /real date/);
  assert.match(invalidProject.errors.join(" "), /at least 0/);

  const invalidQuestion = validateEntity(state, "questions", {
    ...state.questions[0],
    responseProjectId: "rsp_missing",
    dueDate: "2026-07-20"
  });
  assert.equal(invalidQuestion.ok, false);
  assert.match(invalidQuestion.errors.join(" "), /active response project/);
});

test("verified library reuse replaces the real answer and records usage", () => {
  const state = createDefaultState();
  const question = state.questions.find((row) => row.id === "qst_sso");
  const library = state.answerLibrary.find((row) => row.id === "ans_sso");
  const previousUsage = library.usageCount;

  const result = applyWorkflowAction(state, "reuse-library-answer", { id: question.id });

  assert.equal(result.ok, true);
  assert.equal(question.answer, library.approvedAnswer);
  assert.match(question.answer, /Role mappings and deprovisioning/);
  assert.equal(question.status, "Drafting");
  assert.equal(question.confidence, "High");
  assert.equal(library.usageCount, previousUsage + 1);
  assert.equal(state.activity[0].action, "reused canonical answer");
  assert.equal(state.activity[0].metadata.prompt, question.prompt);
});

test("high-risk review is evidence-gated and creates a pending approval", () => {
  const state = createDefaultState();
  const question = state.questions.find((row) => row.id === "qst_incident_notice");
  const blocked = applyWorkflowAction(state, "submit-answer", { id: question.id });
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors.join(" "), /current evidence/);
  assert.equal(question.status, "Drafting");

  const evidenceResult = applyWorkflowAction(state, "verify-evidence", { id: "evd_ir_plan" });
  assert.equal(evidenceResult.ok, true);
  const submitted = applyWorkflowAction(state, "submit-answer", { id: question.id });
  assert.equal(submitted.ok, true);
  assert.equal(question.status, "In review");
  const approval = state.approvals.find((row) => row.questionId === question.id && row.decision === "Pending");
  assert.ok(approval);
  assert.equal(approval.reviewer, question.reviewer);
});

test("question approval synchronizes the existing approval decision", () => {
  const state = createDefaultState();
  const question = state.questions.find((row) => row.id === "qst_ai_retention");
  const result = applyWorkflowAction(state, "approve-answer", { id: question.id, note: "AI policy verified." });
  assert.equal(result.ok, true);
  assert.equal(question.status, "Approved");
  const approval = state.approvals.find((row) => row.id === "apr_ai_retention");
  assert.equal(approval.decision, "Approved");
  assert.match(approval.decidedDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(approval.comments, "AI policy verified.");
});

test("response submission is blocked until every question is ready", () => {
  const state = createDefaultState();
  const project = state.responseProjects.find((row) => row.id === "rsp_northstar_bank");
  const blocked = applyWorkflowAction(state, "submit-response", { id: project.id });
  assert.equal(blocked.ok, false);
  assert.match(blocked.errors.join(" "), /not approved/);
  assert.equal(project.status, "Review");

  for (const question of state.questions.filter((row) => row.responseProjectId === project.id)) question.status = "Approved";
  const submitted = applyWorkflowAction(state, "submit-response", { id: project.id });
  assert.equal(submitted.ok, true);
  assert.equal(project.status, "Submitted");
  assert.ok(state.questions.filter((row) => row.responseProjectId === project.id).every((row) => row.status === "Submitted"));
});

test("primary display title updates and referenced archive rules preserve integrity", () => {
  const state = createDefaultState();
  const project = state.responseProjects.find((row) => row.id === "rsp_red_cedar");
  const updated = updateEntity(state, "responseProjects", project.id, { title: "Red Cedar Health accelerated security review" });
  assert.equal(updated.ok, true);
  assert.equal(project.title, "Red Cedar Health accelerated security review");
  assert.equal(state.activity[0].metadata.title, project.title);

  const blockedArchive = archiveEntity(state, "responseProjects", project.id);
  assert.equal(blockedArchive.ok, false);
  assert.match(blockedArchive.errors.join(" "), /referenced by 2 question queue/);

  const created = createEntity(state, "evidence", {
    title: "Customer reference letter",
    evidenceType: "Customer reference",
    owner: "Avery Stone",
    status: "Current",
    sourceUri: "/evidence/references/customer-letter.pdf",
    expiryDate: "2027-07-15",
    notes: "Approved for customer sharing."
  });
  assert.equal(created.ok, true);
  const evidence = state.evidence.at(-1);
  assert.equal(archiveEntity(state, "evidence", evidence.id).ok, true);
  assert.ok(evidence.archivedAt);
  assert.equal(restoreEntity(state, "evidence", evidence.id).ok, true);
  assert.equal(evidence.archivedAt, null);
});

test("workspace import rejects broken relationships and preserves valid open data", () => {
  const state = createDefaultState();
  const snapshot = exportSnapshot(state);
  snapshot.questions[0].responseProjectId = "rsp_unknown";
  const invalid = validateSnapshot(snapshot);
  assert.equal(invalid.ok, false);
  assert.match(invalid.errors.join(" "), /active response project/);
  const originalName = state.workspace.organizationName;
  assert.equal(importSnapshot(state, snapshot).ok, false);
  assert.equal(state.workspace.organizationName, originalName);

  const valid = exportSnapshot(createDefaultState());
  valid.workspace.organizationName = "Portable Response Team";
  const imported = importSnapshot(state, valid);
  assert.equal(imported.ok, true);
  assert.equal(state.workspace.organizationName, "Portable Response Team");
  assert.equal(state.questions[0].id, "qst_encryption");
  assert.equal(state.activity[0].action, "imported workspace snapshot");
});

test("portable project packages include every transitive dependency and merge with conflict remapping", () => {
  const source = createDefaultState();
  const exported = exportProjectPackage(source, "rsp_northstar_bank");
  assert.equal(exported.ok, true);
  const packageValue = exported.value;

  assert.equal(packageValue.product, "rfpstuff");
  assert.equal(packageValue.packageType, "response-project");
  assert.equal(packageValue.schemaVersion, 1);
  assert.equal(packageValue.responseProject.id, "rsp_northstar_bank");
  assert.deepEqual(new Set(packageValue.questions.map((row) => row.id)), new Set(["qst_encryption", "qst_ai_retention"]));
  assert.deepEqual(new Set(packageValue.answerLibrary.map((row) => row.id)), new Set(["ans_encryption", "ans_ai_retention"]));
  assert.deepEqual(new Set(packageValue.evidence.map((row) => row.id)), new Set(["evd_soc2", "evd_ai_policy"]));
  assert.deepEqual(new Set(packageValue.approvals.map((row) => row.id)), new Set(["apr_encryption", "apr_ai_retention"]));
  assert.equal(validateProjectPackage(packageValue).ok, true);

  const target = createDefaultState();
  setActivityActor(target, "Nadia Brooks");
  const before = Object.fromEntries(["responseProjects", "questions", "answerLibrary", "evidence", "approvals"].map((key) => [key, target[key].length]));
  const imported = importProjectPackage(target, packageValue);
  assert.equal(imported.ok, true);
  assert.notEqual(imported.value.packageImport.projectId, packageValue.responseProject.id);
  assert.ok(imported.value.packageImport.remappedIds > 0);
  assert.ok(target.responseProjects.some((row) => row.id === packageValue.responseProject.id));

  const importedProjectId = imported.value.packageImport.projectId;
  const importedQuestions = target.questions.filter((row) => row.responseProjectId === importedProjectId);
  assert.equal(importedQuestions.length, packageValue.questions.length);
  for (const question of importedQuestions) {
    if (question.libraryAnswerId) assert.ok(target.answerLibrary.some((row) => row.id === question.libraryAnswerId));
    for (const evidenceId of question.evidenceIds) assert.ok(target.evidence.some((row) => row.id === evidenceId));
    assert.ok(target.approvals.filter((row) => row.questionId === question.id).length >= 1);
  }
  const additions = {
    responseProjects: 1,
    questions: packageValue.questions.length,
    answerLibrary: packageValue.answerLibrary.length,
    evidence: packageValue.evidence.length,
    approvals: packageValue.approvals.length
  };
  for (const key of Object.keys(before)) assert.equal(target[key].length, before[key] + additions[key]);
  assert.equal(target.activity[0].action, "imported response project package");
  assert.equal(target.activity[0].actor, "Nadia Brooks");

  const incomplete = structuredClone(packageValue);
  incomplete.evidence = incomplete.evidence.slice(1);
  incomplete.manifest.evidenceIds = incomplete.evidence.map((row) => row.id);
  const rejected = validateProjectPackage(incomplete);
  assert.equal(rejected.ok, false);
  assert.match(rejected.errors.join(" "), /evidence|reference/i);
});

test("archived relationship graphs survive a full export and import round trip", () => {
  const state = createDefaultState();
  const legacyApproval = state.approvals.find((row) => row.id === "apr_sso");
  legacyApproval.archivedAt = "2026-07-15T15:00:00.000Z";
  legacyApproval.updatedAt = legacyApproval.archivedAt;
  assert.equal(archiveEntity(state, "questions", "qst_sso").ok, true);

  const snapshot = exportSnapshot(state);
  const validation = validateSnapshot(snapshot);
  assert.equal(validation.ok, true);

  const target = createDefaultState();
  const imported = importSnapshot(target, snapshot);
  assert.equal(imported.ok, true);
  assert.ok(target.questions.find((row) => row.id === "qst_sso").archivedAt);
  assert.ok(target.approvals.find((row) => row.id === "apr_sso").archivedAt);

  const invalid = exportSnapshot(state);
  invalid.questions.find((row) => row.id === "qst_encryption").responseProjectId = "rsp_missing";
  assert.equal(validateSnapshot(invalid).ok, false);

  const inactiveTarget = exportSnapshot(state);
  inactiveTarget.answerLibrary.find((row) => row.id === "ans_sso").archivedAt = "2026-07-15T15:00:00.000Z";
  inactiveTarget.questions.find((row) => row.id === "qst_encryption").libraryAnswerId = "ans_sso";
  assert.equal(validateSnapshot(inactiveTarget).ok, false);
});

test("workspace import rejects unsafe stable IDs and unsafe relationship IDs", () => {
  const snapshot = exportSnapshot(createDefaultState());
  const unsafeId = "bad\\\" onmouseover=\\\"alert_1";
  snapshot.evidence[0].id = unsafeId;
  for (const question of snapshot.questions) {
    question.evidenceIds = question.evidenceIds.map((id) => id === "evd_soc2" ? unsafeId : id);
  }
  for (const answer of snapshot.answerLibrary) {
    answer.evidenceIds = answer.evidenceIds.map((id) => id === "evd_soc2" ? unsafeId : id);
  }

  const validation = validateSnapshot(snapshot);
  assert.equal(validation.ok, false);
  assert.match(validation.errors.join(" "), /unsafe id|unsafe record IDs/i);

  const clientId = createEntity(createDefaultState(), "evidence", {
    id: "bad/id",
    title: "Unsafe client ID",
    evidenceType: "Other",
    owner: "Avery Stone",
    status: "Current",
    sourceUri: "/evidence/unsafe-id",
    expiryDate: "2027-07-15",
    notes: "Must be rejected before persistence."
  });
  assert.equal(clientId.ok, false);
  assert.match(clientId.errors.join(" "), /Client-supplied record ID/);
});

test("approval decisions retain terminal history and prevent duplicate pending reviews", () => {
  const state = createDefaultState();
  const returned = applyWorkflowAction(state, "return-answer", {
    id: "qst_encryption",
    note: "Revise the key-rotation wording."
  });
  assert.equal(returned.ok, true);
  const history = state.approvals.filter((row) => row.questionId === "qst_encryption");
  assert.equal(history.length, 2);
  assert.ok(history.some((row) => row.decision === "Approved"));
  assert.ok(history.some((row) => row.decision === "Returned"));

  const existing = state.approvals.find((row) => row.id === "apr_ai_retention");
  const duplicate = createEntity(state, "approvals", {
    questionId: existing.questionId,
    reviewer: "Second Reviewer",
    decision: "Pending",
    requestedDate: existing.requestedDate,
    decidedDate: "",
    comments: ""
  });
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.errors.join(" "), /at most one pending approval/);
});

test("approval records are append-only outside explicit review workflow actions", () => {
  const state = createDefaultState();
  const terminal = state.approvals.find((row) => row.id === "apr_encryption");
  const terminalBefore = structuredClone(terminal);

  const patched = updateEntity(state, "approvals", terminal.id, {
    reviewer: "Tampered Reviewer",
    comments: "Changed after the decision."
  });
  assert.equal(patched.ok, false);
  assert.match(patched.errors.join(" "), /append-only/);
  assert.deepEqual(terminal, terminalBefore);

  const archived = archiveEntity(state, "approvals", terminal.id);
  assert.equal(archived.ok, false);
  assert.match(archived.errors.join(" "), /append-only/);
  assert.deepEqual(terminal, terminalBefore);

  const legacyArchived = state.approvals.find((row) => row.id === "apr_sso");
  legacyArchived.archivedAt = "2026-07-16T00:00:00.000Z";
  assert.equal(restoreEntity(state, "approvals", legacyArchived.id).ok, false);

  const pending = state.approvals.find((row) => row.id === "apr_ai_retention");
  assert.equal(updateEntity(state, "approvals", pending.id, { comments: "Bypass" }).ok, false);
  const decided = applyWorkflowAction(state, "approve-review", { id: pending.id });
  assert.equal(decided.ok, true);
  assert.equal(pending.decision, "Approved");
});

test("review-significant edits invalidate approved answers and require a fresh approval", () => {
  const state = createDefaultState();
  const question = state.questions.find((row) => row.id === "qst_encryption");
  const originalApproval = state.approvals.find((row) => row.id === "apr_encryption");
  const approvalBefore = structuredClone(originalApproval);

  const metadataOnly = updateEntity(state, "questions", question.id, { dueDate: "2026-07-18" });
  assert.equal(metadataOnly.ok, true);
  assert.equal(question.status, "Approved");

  const revised = updateEntity(state, "questions", question.id, {
    status: "Approved",
    answer: "Revised encryption language that has not been reviewed."
  });
  assert.equal(revised.ok, true);
  assert.equal(question.status, "Needs changes");
  assert.deepEqual(originalApproval, approvalBefore);
  const invalidation = state.activity.find((row) => row.action === "invalidated approved answer after reviewed content changed");
  assert.ok(invalidation);
  assert.equal(invalidation.actor, state.session.userName);
  assert.deepEqual(invalidation.metadata.changedFields, ["answer"]);

  assert.equal(applyWorkflowAction(state, "submit-answer", { id: question.id }).ok, true);
  const pending = state.approvals.find((row) => row.questionId === question.id && row.decision === "Pending");
  assert.ok(pending);
  assert.notEqual(pending.id, originalApproval.id);
  assert.equal(applyWorkflowAction(state, "approve-review", { id: pending.id }).ok, true);
  assert.equal(question.status, "Approved");
  assert.equal(state.approvals.filter((row) => row.questionId === question.id && row.decision === "Approved").length, 2);
});

test("workspace and project imports fail closed on malformed activity provenance", () => {
  const cases = [
    ["actor", "", /safe actor/],
    ["actor", "<script>alert(1)</script>", /safe actor/],
    ["action", "<script>alert(1)</script>", /safe action/],
    ["entityId", "bad/id", /safe entity reference/],
    ["createdAt", "2026-07-16T00:00:00+00:00", /strict UTC ISO timestamp/],
    ["metadata", [], /metadata must be an object/],
    ["metadata", { approvalId: "bad/id" }, /safe record ID/]
  ];
  for (const [field, value, message] of cases) {
    const snapshot = exportSnapshot(createDefaultState());
    snapshot.activity[0][field] = value;
    const validation = validateSnapshot(snapshot);
    assert.equal(validation.ok, false, `${field} should be rejected`);
    assert.match(validation.errors.join(" "), message);
  }

  const packageValue = exportProjectPackage(createDefaultState(), "rsp_northstar_bank").value;
  packageValue.activity = [{
    id: "act_forged",
    actor: "Source Workspace Admin",
    action: "forged source event",
    entityType: "responseProjects",
    entityId: packageValue.responseProject.id,
    metadata: {},
    createdAt: "2026-07-16T00:00:00.000Z"
  }];
  const packageValidation = validateProjectPackage(packageValue);
  assert.equal(packageValidation.ok, false);
  assert.match(packageValidation.errors.join(" "), /cannot import activity history/);
});

test("activity history is not truncated and response submission logs every changed question", () => {
  const state = createDefaultState();
  for (let index = 0; index < 505; index += 1) {
    addActivity(state, `retention event ${index}`, "workspace", state.workspace.id);
  }
  assert.equal(state.activity.length, 507);
  assert.equal(computeAnalytics(state).activity.length, 507);

  const project = state.responseProjects.find((row) => row.id === "rsp_northstar_bank");
  const projectQuestions = state.questions.filter((row) => row.responseProjectId === project.id);
  for (const question of projectQuestions) question.status = "Approved";
  const before = state.activity.length;
  const submitted = applyWorkflowAction(state, "submit-response", { id: project.id });
  assert.equal(submitted.ok, true);
  const newEvents = state.activity.slice(0, state.activity.length - before);
  assert.equal(newEvents.filter((row) => row.action === "submitted answer with response").length, projectQuestions.length);
  assert.equal(newEvents.filter((row) => row.action === "submitted response project").length, 1);
});

test("workflow actions reject records outside their configured source states", () => {
  const state = createDefaultState();
  assert.equal(applyWorkflowAction(state, "submit-response", { id: "rsp_red_cedar" }).ok, false);
  assert.equal(applyWorkflowAction(state, "mark-won", { id: "rsp_red_cedar" }).ok, false);
  assert.equal(applyWorkflowAction(state, "verify-evidence", { id: "evd_soc2" }).ok, false);
});

test("CSV and JSON exports retain customer data and neutralize formula strings", () => {
  const state = createDefaultState();
  state.responseProjects[0].notes = "=HYPERLINK(\"https://invalid.example\")";
  const csv = toCsv(state.responseProjects);
  assert.match(csv, /Northstar Bank security and AI RFP/);
  assert.match(csv, /'=HYPERLINK/);
  const snapshot = exportSnapshot(state);
  assert.equal(snapshot.product, "rfpstuff");
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.responseProjects.length, 3);
});
