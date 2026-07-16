import { APP_CONFIG } from "./config.js";

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const isoTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const safeIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const safeActivityActorPattern = /^[\p{L}\p{N} .,'’_@+-]{1,120}$/u;
const safeActivityActionPattern = /^[\p{L}\p{N}][\p{L}\p{N} .,'’_@+:/()&-]{0,199}$/u;
const safeMetadataKeyPattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const forbiddenMetadataKeys = new Set(["__proto__", "constructor", "prototype"]);
const activityActor = Symbol("activityActor");
const projectPackageType = "response-project";
const projectPackageSchemaVersion = 1;
const terminalApprovalDecisions = new Set(["Approved", "Returned", "Rejected"]);
const reviewSignificantQuestionFields = [
  "responseProjectId",
  "section",
  "prompt",
  "answer",
  "writer",
  "reviewer",
  "confidence",
  "risk",
  "libraryAnswerId",
  "evidenceIds",
  "sourceUri"
];

export function nowIso() {
  return new Date().toISOString();
}

export function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function clean(value) {
  return String(value ?? "").trim();
}

export function isSafeId(value) {
  return safeIdPattern.test(clean(value));
}

export function setActivityActor(state, actor) {
  const value = clean(actor);
  if (!value) return;
  Object.defineProperty(state, activityActor, {
    configurable: true,
    enumerable: false,
    value
  });
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function publicConfig() {
  const { seeds: _seeds, ...rest } = APP_CONFIG;
  return clone(rest);
}

export function collectionKeys() {
  return APP_CONFIG.collections.map((collection) => collection.key);
}

export function getCollectionConfig(key) {
  const config = APP_CONFIG.collections.find((collection) => collection.key === key);
  if (!config) throw new Error(`Unknown collection: ${key}`);
  return config;
}

export function createDefaultState() {
  const state = clone(APP_CONFIG.seeds);
  for (const collection of APP_CONFIG.collections) {
    state[collection.key] = Array.isArray(state[collection.key]) ? state[collection.key] : [];
  }
  state.activity = Array.isArray(state.activity) ? state.activity : [];
  state.workspace = state.workspace || { id: `workspace_${APP_CONFIG.slug}` };
  state.session = state.session || { userId: "usr_local", userName: "Local Admin", role: "admin" };
  return state;
}

export function normalizeState(input) {
  const base = createDefaultState();
  const source = isRecord(input) ? input : {};
  const state = { ...base, ...clone(source) };
  state.workspace = { ...base.workspace, ...(isRecord(source.workspace) ? source.workspace : {}) };
  state.session = { ...base.session, ...(isRecord(source.session) ? source.session : {}) };
  for (const collection of APP_CONFIG.collections) {
    state[collection.key] = Array.isArray(source[collection.key]) ? source[collection.key] : base[collection.key];
  }
  state.activity = Array.isArray(source.activity) ? source.activity : base.activity;
  return state;
}

export function activeRows(state, collectionKey) {
  return (state[collectionKey] || []).filter((row) => !row.archivedAt);
}

export function addActivity(state, action, entityType, entityId, metadata = {}) {
  state.activity.unshift({
    id: uid("act"),
    actor: state[activityActor] || state.session?.userName || "Local Admin",
    action,
    entityType,
    entityId,
    metadata,
    createdAt: nowIso()
  });
}

export function validateWorkspace(input) {
  const value = {};
  const errors = [];
  for (const field of APP_CONFIG.workspaceFields) {
    value[field.name] = normalizeField(field, input?.[field.name], null, createDefaultState(), errors);
    if (field.required && isEmptyValue(value[field.name])) errors.push(`${field.label} is required.`);
  }
  return result(errors, value);
}

export function updateWorkspace(state, patch) {
  const validation = validateWorkspace({ ...state.workspace, ...patch });
  if (!validation.ok) return validation;
  state.workspace = { ...state.workspace, ...validation.value, updatedAt: nowIso() };
  addActivity(state, "updated workspace", "workspace", state.workspace.id, { organizationName: state.workspace.organizationName });
  return result([], shapeState(state));
}

export function validateEntity(state, collectionKey, input, existing = null, options = {}) {
  const collection = getCollectionConfig(collectionKey);
  const errors = [];
  const value = {};
  for (const field of collection.fields) {
    const raw = input?.[field.name] ?? existing?.[field.name] ?? field.default ?? "";
    value[field.name] = normalizeField(field, raw, collectionKey, state, errors, options);
    if (field.required && isEmptyValue(value[field.name])) errors.push(`${field.label} is required.`);
  }
  validateBusinessFields(state, collectionKey, value, errors, existing, options);
  return result(uniqueStrings(errors), value);
}

export function createEntity(state, collectionKey, input) {
  const collection = getCollectionConfig(collectionKey);
  if (Object.hasOwn(input || {}, "id") && !isSafeId(input.id)) {
    return result(["Client-supplied record ID must use 1-128 letters, numbers, underscores, or hyphens."]);
  }
  const validation = validateEntity(state, collectionKey, input);
  if (!validation.ok) return validation;
  const initialStatusError = validateInitialWorkflowState(collectionKey, validation.value);
  if (initialStatusError) return result([initialStatusError]);
  const timestamp = nowIso();
  const row = {
    id: uid(collection.prefix),
    ...validation.value,
    archivedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp
  };
  state[collectionKey].push(row);
  addActivity(state, `created ${collection.singular.toLowerCase()}`, collectionKey, row.id, rowSummary(collection, row));
  return result([], shapeState(state), 201);
}

export function updateEntity(state, collectionKey, id, input) {
  const collection = getCollectionConfig(collectionKey);
  if (!isSafeId(id)) return result(["Record ID must use 1-128 letters, numbers, underscores, or hyphens."]);
  const row = findRow(state, collectionKey, id);
  if (!row) return result([`${collection.singular} was not found or is archived.`]);
  if (collectionKey === "approvals") {
    return result(["Approval records are append-only and can change only through explicit approval workflow actions."]);
  }
  const managedField = workflowManagedField(collectionKey);
  if (managedField && Object.hasOwn(input || {}, managedField) && input[managedField] !== row[managedField]) {
    return result([`${collection.singular} ${managedField} changes must use a workflow action.`]);
  }
  const validation = validateEntity(state, collectionKey, input, row);
  if (!validation.ok) return validation;
  const changedReviewFields = collectionKey === "questions"
    ? reviewSignificantQuestionFields.filter((field) => !sameValue(row[field], validation.value[field]))
    : [];
  if (row.status === "Submitted" && changedReviewFields.length) {
    return result(["Submitted answers are immutable. Create a new response revision instead of changing submitted content."]);
  }
  const invalidatesApproval = row.status === "Approved" && changedReviewFields.length > 0;
  if (invalidatesApproval) validation.value.status = "Needs changes";
  Object.assign(row, validation.value, { updatedAt: nowIso() });
  if (invalidatesApproval) {
    closeStalePendingApprovals(state, row);
    addActivity(state, "invalidated approved answer after reviewed content changed", collectionKey, row.id, {
      prompt: row.prompt,
      responseProjectId: row.responseProjectId,
      changedFields: changedReviewFields,
      previousStatus: "Approved",
      nextStatus: "Needs changes"
    });
  }
  addActivity(state, `updated ${collection.singular.toLowerCase()}`, collectionKey, row.id, rowSummary(collection, row));
  return result([], shapeState(state));
}

export function archiveEntity(state, collectionKey, id) {
  const collection = getCollectionConfig(collectionKey);
  if (!isSafeId(id)) return result(["Record ID must use 1-128 letters, numbers, underscores, or hyphens."]);
  if (collectionKey === "approvals") return result(["Approval records are append-only and cannot be archived."]);
  const row = findRow(state, collectionKey, id);
  if (!row) return result([`${collection.singular} was not found or is already archived.`]);
  const references = activeReferences(state, collectionKey, id);
  if (references.length) {
    const labels = references.map(({ collection: source, count }) => `${count} ${source.label.toLowerCase()}`).join(", ");
    return result([`${collection.singular} cannot be archived while referenced by ${labels}.`]);
  }
  row.archivedAt = nowIso();
  row.updatedAt = nowIso();
  addActivity(state, `archived ${collection.singular.toLowerCase()}`, collectionKey, row.id, rowSummary(collection, row));
  return result([], shapeState(state));
}

export function restoreEntity(state, collectionKey, id) {
  const collection = getCollectionConfig(collectionKey);
  if (!isSafeId(id)) return result(["Record ID must use 1-128 letters, numbers, underscores, or hyphens."]);
  if (collectionKey === "approvals") return result(["Approval records are append-only and cannot be restored through generic record controls."]);
  const row = (state[collectionKey] || []).find((item) => item.id === id);
  if (!row) return result([`${collection.singular} was not found.`]);
  if (!row.archivedAt) return result([`${collection.singular} is already active.`]);
  const validation = validateEntity(state, collectionKey, row);
  if (!validation.ok) return validation;
  Object.assign(row, validation.value, { archivedAt: null, updatedAt: nowIso() });
  addActivity(state, `restored ${collection.singular.toLowerCase()}`, collectionKey, row.id, rowSummary(collection, row));
  return result([], shapeState(state));
}

export function applyWorkflowAction(state, actionKey, payload = {}) {
  const action = APP_CONFIG.actions.find((item) => item.key === actionKey);
  if (!action) return result(["Workflow action is not supported."]);
  const collection = getCollectionConfig(action.collection);
  const recordId = clean(payload.id);
  if (!isSafeId(recordId)) return result(["Record ID must use 1-128 letters, numbers, underscores, or hyphens."]);
  const row = findRow(state, action.collection, recordId);
  if (!row) return result([`${collection.singular} was not found or is archived.`]);
  if (action.from && !action.from.includes(row[action.field])) {
    return result([`${action.label} is not available while ${action.field} is ${row[action.field]}.`]);
  }

  const specialResult = applyRfpWorkflow(state, action, row, payload);
  if (specialResult && !specialResult.ok) return specialResult;
  if (!action.effect) {
    if (action.type === "nextOption") {
      const field = collection.fields.find((item) => item.name === action.field);
      const options = field?.options || [];
      const index = options.indexOf(row[action.field]);
      row[action.field] = options[Math.min(Math.max(index, 0) + 1, options.length - 1)] || row[action.field];
    } else if (action.type === "increment") {
      row[action.field] = Number(row[action.field] || 0) + Number(action.amount || 1);
    } else {
      row[action.field] = action.value;
    }
  }

  if (action.noteField && clean(payload.note)) row[action.noteField] = clean(payload.note);
  row.updatedAt = nowIso();
  addActivity(state, action.activity, action.collection, row.id, rowSummary(collection, row));
  return result([], shapeState(state));
}

export function computeAnalytics(state) {
  const metrics = {};
  for (const metric of APP_CONFIG.metrics) metrics[metric.key] = computeMetric(state, metric);
  const primary = getCollectionConfig(APP_CONFIG.primaryCollection);
  const rows = activeRows(state, primary.key);
  return {
    metrics,
    primaryBreakdown: countBy(rows, primary.fields.find((field) => field.name === "status") ? "status" : primary.fields[0].name),
    activity: [...state.activity].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  };
}

export function shapeState(state) {
  const normalized = normalizeState(state);
  return {
    ...clone(normalized),
    analytics: computeAnalytics(normalized),
    config: publicConfig()
  };
}

export function toCsv(rows) {
  const normalizedRows = rows.map((row) => flatten(row));
  const columns = Array.from(normalizedRows.reduce((set, row) => {
    for (const key of Object.keys(row)) set.add(key);
    return set;
  }, new Set()));
  if (!columns.length) return "\n";
  const lines = [columns.join(",")];
  for (const row of normalizedRows) lines.push(columns.map((column) => csvCell(row[column])).join(","));
  return `${lines.join("\n")}\n`;
}

export function exportSnapshot(state) {
  const snapshot = clone(normalizeState(state));
  snapshot.exportedAt = nowIso();
  snapshot.product = APP_CONFIG.slug;
  snapshot.schemaVersion = 1;
  return snapshot;
}

export function exportProjectPackage(state, projectId) {
  const id = clean(projectId);
  if (!isSafeId(id)) return result(["Project ID must use 1-128 letters, numbers, underscores, or hyphens."]);
  const responseProject = (state.responseProjects || []).find((row) => row.id === id);
  if (!responseProject) return result(["Response project was not found."], null, 404);

  const questions = (state.questions || []).filter((row) => row.responseProjectId === id);
  const questionIds = new Set(questions.map((row) => row.id));
  const approvals = (state.approvals || []).filter((row) => questionIds.has(row.questionId));
  const answerIds = new Set(questions.map((row) => row.libraryAnswerId).filter(Boolean));
  const answerLibrary = (state.answerLibrary || []).filter((row) => answerIds.has(row.id));
  const evidenceIds = new Set(questions.flatMap((row) => row.evidenceIds || []));
  for (const answer of answerLibrary) {
    for (const evidenceId of answer.evidenceIds || []) evidenceIds.add(evidenceId);
  }
  const evidence = (state.evidence || []).filter((row) => evidenceIds.has(row.id));
  const packageValue = {
    product: APP_CONFIG.slug,
    packageType: projectPackageType,
    schemaVersion: projectPackageSchemaVersion,
    exportedAt: nowIso(),
    sourceWorkspace: {
      id: state.workspace?.id || "",
      organizationName: state.workspace?.organizationName || ""
    },
    manifest: {
      responseProjectId: responseProject.id,
      questionIds: questions.map((row) => row.id),
      answerLibraryIds: answerLibrary.map((row) => row.id),
      evidenceIds: evidence.map((row) => row.id),
      approvalIds: approvals.map((row) => row.id)
    },
    responseProject: clone(responseProject),
    questions: clone(questions),
    answerLibrary: clone(answerLibrary),
    evidence: clone(evidence),
    approvals: clone(approvals)
  };
  const validation = validateProjectPackage(packageValue);
  if (!validation.ok) {
    return result(validation.errors.map((error) => `Project package cannot be exported: ${error}`), null, 409);
  }
  return result([], packageValue);
}

export function validateProjectPackage(packageValue) {
  if (!isRecord(packageValue)) return result(["Project package must be a JSON object."]);
  const errors = [];
  if (packageValue.product !== APP_CONFIG.slug) errors.push(`Project package product must be ${APP_CONFIG.slug}.`);
  if (packageValue.packageType !== projectPackageType) errors.push(`Project package type must be ${projectPackageType}.`);
  if (packageValue.schemaVersion !== projectPackageSchemaVersion) errors.push(`Project package schema version must be ${projectPackageSchemaVersion}.`);
  if (!isIsoTimestamp(packageValue.exportedAt)) errors.push("Project package exportedAt must be a valid timestamp.");
  if (!isRecord(packageValue.responseProject)) errors.push("Project package requires one responseProject object.");
  for (const key of ["questions", "answerLibrary", "evidence", "approvals"]) {
    if (!Array.isArray(packageValue[key])) errors.push(`Project package ${key} must be an array.`);
  }
  if (!isRecord(packageValue.manifest)) errors.push("Project package manifest is required.");
  if (Object.hasOwn(packageValue, "activity")) {
    errors.push("Project packages cannot import activity history; the receiving workspace records the merge with its authenticated local actor.");
  }
  if (errors.length) return result(errors);

  const base = createDefaultState();
  const snapshot = {
    product: APP_CONFIG.slug,
    schemaVersion: 1,
    workspace: base.workspace,
    session: base.session,
    activity: [],
    responseProjects: [clone(packageValue.responseProject)],
    questions: clone(packageValue.questions),
    answerLibrary: clone(packageValue.answerLibrary),
    evidence: clone(packageValue.evidence),
    approvals: clone(packageValue.approvals)
  };
  const snapshotValidation = validateSnapshot(snapshot);
  if (!snapshotValidation.ok) errors.push(...snapshotValidation.errors.map((error) => `Package graph: ${error}`));
  if (errors.length) return result(uniqueStrings(errors));

  const normalized = snapshotValidation.value;
  const responseProject = normalized.responseProjects[0];
  if (packageValue.manifest.responseProjectId !== responseProject.id) errors.push("Project package manifest responseProjectId does not match the project.");
  validateManifestIds(packageValue.manifest, "questionIds", normalized.questions, errors);
  validateManifestIds(packageValue.manifest, "answerLibraryIds", normalized.answerLibrary, errors);
  validateManifestIds(packageValue.manifest, "evidenceIds", normalized.evidence, errors);
  validateManifestIds(packageValue.manifest, "approvalIds", normalized.approvals, errors);

  if (normalized.questions.some((row) => row.responseProjectId !== responseProject.id)) {
    errors.push("Every packaged question must belong to the packaged response project.");
  }
  const questionIds = new Set(normalized.questions.map((row) => row.id));
  if (normalized.approvals.some((row) => !questionIds.has(row.questionId))) {
    errors.push("Every packaged approval must belong to a packaged question.");
  }
  const referencedAnswerIds = new Set(normalized.questions.map((row) => row.libraryAnswerId).filter(Boolean));
  if (!sameIds(referencedAnswerIds, normalized.answerLibrary.map((row) => row.id))) {
    errors.push("Project package canonical answers must exactly match the questions' referenced answers.");
  }
  const referencedEvidenceIds = new Set(normalized.questions.flatMap((row) => row.evidenceIds || []));
  for (const answer of normalized.answerLibrary) {
    for (const evidenceId of answer.evidenceIds || []) referencedEvidenceIds.add(evidenceId);
  }
  if (!sameIds(referencedEvidenceIds, normalized.evidence.map((row) => row.id))) {
    errors.push("Project package evidence must exactly match the questions' and canonical answers' referenced evidence.");
  }

  return errors.length ? result(uniqueStrings(errors)) : result([], {
    responseProject,
    questions: normalized.questions,
    answerLibrary: normalized.answerLibrary,
    evidence: normalized.evidence,
    approvals: normalized.approvals
  });
}

export function importProjectPackage(state, packageValue) {
  const validation = validateProjectPackage(packageValue);
  if (!validation.ok) return validation;
  const incoming = validation.value;
  const candidate = clone(normalizeState(state));
  const packageCollections = {
    responseProjects: [incoming.responseProject],
    questions: incoming.questions,
    answerLibrary: incoming.answerLibrary,
    evidence: incoming.evidence,
    approvals: incoming.approvals
  };
  const idMaps = {};
  let remappedCount = 0;

  for (const collection of APP_CONFIG.collections) {
    const reserved = new Set((candidate[collection.key] || []).map((row) => row.id));
    idMaps[collection.key] = new Map();
    for (const row of packageCollections[collection.key]) {
      const nextId = allocateMergedId(collection.prefix, row.id, reserved);
      idMaps[collection.key].set(row.id, nextId);
      reserved.add(nextId);
      if (nextId !== row.id) remappedCount += 1;
    }
  }

  const remapped = remapProjectPackage(incoming, idMaps);
  const remappedCollections = {
    responseProjects: [remapped.responseProject],
    questions: remapped.questions,
    answerLibrary: remapped.answerLibrary,
    evidence: remapped.evidence,
    approvals: remapped.approvals
  };
  for (const collection of APP_CONFIG.collections) candidate[collection.key].push(...remappedCollections[collection.key]);

  const errors = [];
  for (const collection of APP_CONFIG.collections) {
    for (const row of remappedCollections[collection.key]) {
      const rowValidation = validateEntity(candidate, collection.key, row, row, {
        allowArchivedRelations: Boolean(row.archivedAt),
        importing: true
      });
      if (!rowValidation.ok) errors.push(...rowValidation.errors.map((error) => `${collection.singular} ${row.id}: ${error}`));
    }
  }
  if (errors.length) return result(uniqueStrings(errors));

  for (const collectionKey of collectionKeys()) state[collectionKey] = candidate[collectionKey];
  addActivity(state, "imported response project package", "responseProjects", remapped.responseProject.id, {
    sourceProjectId: incoming.responseProject.id,
    remappedIds: remappedCount,
    questions: remapped.questions.length,
    canonicalAnswers: remapped.answerLibrary.length,
    evidence: remapped.evidence.length,
    approvals: remapped.approvals.length
  });
  const shaped = shapeState(state);
  shaped.packageImport = {
    sourceProjectId: incoming.responseProject.id,
    projectId: remapped.responseProject.id,
    remappedIds: remappedCount
  };
  return result([], shaped);
}

export function validateSnapshot(snapshot) {
  if (!isRecord(snapshot)) return result(["Workspace import must be a JSON object."]);
  const errors = [];
  if (snapshot.product !== APP_CONFIG.slug) errors.push(`Workspace product must be ${APP_CONFIG.slug}.`);
  if (snapshot.schemaVersion !== 1) errors.push("Workspace schema version must be 1.");
  if (!isRecord(snapshot.workspace)) errors.push("Workspace settings are required.");
  if (!isRecord(snapshot.session)) errors.push("Local session details are required.");
  for (const key of collectionKeys()) {
    if (!Array.isArray(snapshot[key])) errors.push(`${key} must be an array.`);
  }
  if (!Array.isArray(snapshot.activity)) errors.push("activity must be an array.");
  if (errors.length) return result(errors);

  const workspaceValidation = validateWorkspace(snapshot.workspace);
  if (!workspaceValidation.ok) errors.push(...workspaceValidation.errors.map((error) => `Workspace: ${error}`));
  const candidate = clone(snapshot);
  const normalizedCollections = {};

  for (const collection of APP_CONFIG.collections) {
    const ids = new Set();
    normalizedCollections[collection.key] = [];
    for (const [index, row] of snapshot[collection.key].entries()) {
      if (!isRecord(row)) {
        errors.push(`${collection.label} row ${index + 1} must be an object.`);
        continue;
      }
      const id = clean(row.id);
      if (!id) errors.push(`${collection.label} row ${index + 1} requires a stable id.`);
      else if (!isSafeId(id)) errors.push(`${collection.label} row ${index + 1} has an unsafe id. IDs must use 1-128 letters, numbers, underscores, or hyphens.`);
      if (ids.has(id)) errors.push(`${collection.label} contains duplicate id ${id}.`);
      ids.add(id);
      normalizedCollections[collection.key].push({ ...row, id });
    }
  }

  Object.assign(candidate, normalizedCollections);
  for (const collection of APP_CONFIG.collections) {
    normalizedCollections[collection.key] = normalizedCollections[collection.key].map((row, index) => {
      const validation = validateEntity(candidate, collection.key, row, row, {
        allowArchivedRelations: Boolean(row.archivedAt),
        importing: true
      });
      if (!validation.ok) errors.push(...validation.errors.map((error) => `${collection.label} row ${index + 1}: ${error}`));
      const timestamps = validateImportedMetadata(row, collection.label, index, errors);
      return { id: row.id, ...(validation.value || {}), ...timestamps };
    });
  }

  const userId = clean(snapshot.session.userId);
  const userName = clean(snapshot.session.userName);
  const role = clean(snapshot.session.role);
  if (!userId) errors.push("Local session user ID is required.");
  else if (!isSafeId(userId)) errors.push("Local session user ID must use 1-128 letters, numbers, underscores, or hyphens.");
  if (!userName) errors.push("Local session display name is required.");
  else if (!safeActivityActorPattern.test(userName)) errors.push("Local session display name contains unsafe characters or exceeds 120 characters.");
  if (!["admin", "editor", "reviewer"].includes(role)) errors.push("Local session role must be admin, editor, or reviewer.");

  const workspaceId = clean(snapshot.workspace.id);
  if (!workspaceId) errors.push("Workspace ID is required.");
  else if (!isSafeId(workspaceId)) errors.push("Workspace ID must use 1-128 letters, numbers, underscores, or hyphens.");

  const activity = [];
  const activityIds = new Set();
  const entityIds = new Map(APP_CONFIG.collections.map((collection) => [collection.key, new Set(normalizedCollections[collection.key].map((row) => row.id))]));
  for (const [index, entry] of snapshot.activity.entries()) {
    if (!isRecord(entry)) {
      errors.push(`Activity row ${index + 1} must be an object.`);
      continue;
    }
    const id = clean(entry.id);
    const actor = clean(entry.actor);
    const action = clean(entry.action);
    const entityType = clean(entry.entityType);
    const entityId = clean(entry.entityId);
    if (!isSafeId(id)) errors.push(`Activity row ${index + 1} requires a safe stable id.`);
    if (!actor || !safeActivityActorPattern.test(actor)) errors.push(`Activity row ${index + 1} requires a non-empty safe actor.`);
    if (!action || !safeActivityActionPattern.test(action)) errors.push(`Activity row ${index + 1} requires a non-empty safe action.`);
    if (!entityType || !isSafeId(entityId)) errors.push(`Activity row ${index + 1} requires a safe entity reference.`);
    if (!isIsoTimestamp(entry.createdAt)) errors.push(`Activity row ${index + 1} requires a strict UTC ISO timestamp.`);
    if (activityIds.has(id)) errors.push(`Activity contains duplicate id ${id}.`);
    activityIds.add(id);
    if (entityType === "workspace") {
      if (entityId !== workspaceId) errors.push(`Activity row ${index + 1} references an unknown workspace.`);
    } else if (!entityIds.has(entityType) || !entityIds.get(entityType).has(entityId)) {
      errors.push(`Activity row ${index + 1} references an unknown entity.`);
    }
    const metadata = validateActivityMetadata(entry.metadata, index, errors);
    activity.push({
      id,
      actor,
      action,
      entityType,
      entityId,
      metadata,
      createdAt: entry.createdAt
    });
  }

  return errors.length ? result(uniqueStrings(errors)) : result([], {
    workspace: { id: workspaceId, ...workspaceValidation.value },
    session: { userId, userName, role },
    ...normalizedCollections,
    activity
  });
}

export function importSnapshot(state, snapshot) {
  const validation = validateSnapshot(snapshot);
  if (!validation.ok) return validation;
  const incoming = validation.value;
  for (const collectionKey of collectionKeys()) state[collectionKey] = incoming[collectionKey];
  state.workspace = incoming.workspace;
  state.session = { ...state.session, ...incoming.session };
  state.activity = incoming.activity;
  addActivity(state, "imported workspace snapshot", "workspace", state.workspace.id, { product: APP_CONFIG.slug });
  return result([], shapeState(state));
}

function applyRfpWorkflow(state, action, row, payload) {
  if (!action.effect) return null;
  if (action.effect === "submitResponse") {
    if (row.status !== "Review") return result(["A response must be in review before submission."]);
    const questions = activeRows(state, "questions").filter((question) => question.responseProjectId === row.id);
    if (!questions.length) return result(["A response needs at least one active question before submission."]);
    const blockers = questions.filter((question) => !["Approved", "Submitted"].includes(question.status));
    if (blockers.length) return result([`${blockers.length} active question${blockers.length === 1 ? " is" : "s are"} not approved for submission.`]);
    if (!clean(row.submissionUri)) return result(["Submission URI is required before submission."]);
    row.status = "Submitted";
    for (const question of questions) {
      if (question.status === "Approved") {
        question.status = "Submitted";
        question.updatedAt = nowIso();
        addActivity(state, "submitted answer with response", "questions", question.id, {
          prompt: question.prompt,
          responseProjectId: row.id
        });
      }
    }
    return result([], row);
  }
  if (action.effect === "reuseLibraryAnswer") {
    const answer = findRow(state, "answerLibrary", row.libraryAnswerId);
    if (!answer) return result(["Link an active canonical answer before reusing library content."]);
    if (answer.verificationState !== "Verified") return result(["Only verified canonical answers can be reused."]);
    row.answer = answer.approvedAnswer;
    row.confidence = "High";
    row.status = "Drafting";
    answer.usageCount = Number(answer.usageCount || 0) + 1;
    answer.updatedAt = nowIso();
    addActivity(state, "recorded canonical answer reuse", "answerLibrary", answer.id, { canonicalQuestion: answer.canonicalQuestion, questionId: row.id });
    return result([], row);
  }
  if (action.effect === "submitQuestion") {
    const readiness = validateQuestionReadiness(state, row);
    if (!readiness.ok) return readiness;
    row.status = "In review";
    createOrResetApproval(state, row, "Pending", "");
    return result([], row);
  }
  if (action.effect === "approveQuestion") {
    if (row.status !== "In review") return result(["Only an answer in review can be approved."]);
    row.status = "Approved";
    createOrResetApproval(state, row, "Approved", clean(payload.note));
    return result([], row);
  }
  if (action.effect === "returnQuestion") {
    const note = clean(payload.note);
    if (!note) return result(["Review comments are required when returning an answer."]);
    row.status = "Needs changes";
    createOrResetApproval(state, row, "Returned", note);
    return result([], row);
  }
  if (action.effect === "verifyLibrary") {
    if (!clean(row.approvedAnswer) || !clean(row.sourceUri)) return result(["An approved answer and source URI are required for verification."]);
    row.verificationState = "Verified";
    row.lastReviewedDate = todayDate();
    row.nextReviewDate = addDays(todayDate(), Number(state.workspace.reviewCadenceDays || 180));
    return result([], row);
  }
  if (action.effect === "approveReview" || action.effect === "returnReview") {
    const question = findRow(state, "questions", row.questionId);
    if (!question) return result(["The linked active question was not found."]);
    if (action.effect === "approveReview") {
      const readiness = validateQuestionReadiness(state, question);
      if (!readiness.ok) return readiness;
      row.decision = "Approved";
      question.status = "Approved";
    } else {
      const note = clean(payload.note);
      if (!note) return result(["Review comments are required when returning an answer."]);
      row.decision = "Returned";
      row.comments = note;
      question.status = "Needs changes";
    }
    row.decidedDate = todayDate();
    question.updatedAt = nowIso();
    addActivity(state, action.activity, "questions", question.id, { prompt: question.prompt, approvalId: row.id });
    return result([], row);
  }
  return result(["Workflow effect is not supported by this server version."]);
}

function validateQuestionReadiness(state, question) {
  const errors = [];
  if (!clean(question.answer)) errors.push("Draft answer is required before review.");
  if (!clean(question.writer)) errors.push("Writer is required before review.");
  if (!clean(question.reviewer)) errors.push("Reviewer is required before review.");
  if (["High", "Critical"].includes(question.risk)) {
    const evidence = (question.evidenceIds || []).map((id) => findRow(state, "evidence", id)).filter(Boolean);
    if (!evidence.length) errors.push("High and critical answers require linked evidence.");
    if (evidence.some((item) => item.status !== "Current")) errors.push("High and critical answers require current evidence.");
  }
  return result(errors, question);
}

function createOrResetApproval(state, question, decision, comments) {
  const approvals = activeRows(state, "approvals").filter((approval) => approval.questionId === question.id);
  let approval = approvals.find((item) => item.decision === "Pending");
  const timestamp = nowIso();
  if (!approval) {
    approval = {
      id: uid("apr"),
      questionId: question.id,
      reviewer: question.reviewer,
      decision,
      requestedDate: todayDate(),
      decidedDate: decision === "Pending" ? "" : todayDate(),
      comments,
      archivedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    state.approvals.push(approval);
    addActivity(state, "created answer review", "approvals", approval.id, { reviewer: approval.reviewer, questionId: question.id });
    return approval;
  }
  approval.reviewer = question.reviewer;
  approval.decision = decision;
  approval.requestedDate = decision === "Pending" ? todayDate() : approval.requestedDate;
  approval.decidedDate = decision === "Pending" ? "" : todayDate();
  approval.comments = comments || approval.comments || "";
  approval.updatedAt = timestamp;
  return approval;
}

function closeStalePendingApprovals(state, question) {
  const timestamp = nowIso();
  for (const approval of activeRows(state, "approvals").filter((row) => row.questionId === question.id && row.decision === "Pending")) {
    approval.decision = "Returned";
    approval.decidedDate = todayDate();
    approval.comments = "Automatically returned because reviewed answer content changed.";
    approval.updatedAt = timestamp;
    addActivity(state, "invalidated pending review after answer content changed", "approvals", approval.id, {
      questionId: question.id,
      responseProjectId: question.responseProjectId
    });
  }
}

function computeMetric(state, metric) {
  let rows = activeRows(state, metric.collection);
  if (!["countWhere", "percentWhere"].includes(metric.type) && metric.where) rows = rows.filter((row) => matchesWhere(row, metric.where));
  if (metric.type === "count") return rows.length;
  if (metric.type === "countWhere") return rows.filter((row) => matchesWhere(row, metric.where)).length;
  if (metric.type === "dueSoon") {
    const now = startOfToday();
    const limit = now + Number(metric.days || 30) * 86400000;
    return rows.filter((row) => {
      const time = dateTime(row[metric.dateField]);
      return Number.isFinite(time) && time >= now && time <= limit;
    }).length;
  }
  if (metric.type === "overdue") {
    const now = startOfToday();
    return rows.filter((row) => {
      const time = dateTime(row[metric.dateField]);
      return Number.isFinite(time) && time < now;
    }).length;
  }
  if (metric.type === "sum") return rows.reduce((sum, row) => sum + Number(row[metric.field] || 0), 0);
  if (metric.type === "percentWhere") {
    if (!rows.length) return 0;
    return Math.round((rows.filter((row) => matchesWhere(row, metric.where)).length / rows.length) * 100);
  }
  return 0;
}

function normalizeField(field, raw, currentCollection, state, errors, options = {}) {
  if (field.type === "number") {
    if (raw === "" || raw === null || raw === undefined) return "";
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      errors.push(`${field.label} must be a number.`);
      return 0;
    }
    if (field.min !== undefined && number < field.min) errors.push(`${field.label} must be at least ${field.min}.`);
    if (field.max !== undefined && number > field.max) errors.push(`${field.label} must be at most ${field.max}.`);
    return number;
  }
  if (field.type === "boolean") return raw === true || raw === "true" || raw === "on";
  if (field.type === "tags" || field.type === "multiselect") return arrayValue(raw).map(clean).filter(Boolean).slice(0, 50);
  if (field.type === "select") {
    const value = clean(raw);
    if (!value && !field.required) return "";
    if (!field.options.includes(value)) errors.push(`${field.label} must be one of: ${field.options.join(", ")}.`);
    return value;
  }
  if (field.type === "date") {
    const value = clean(raw);
    if (!value) return "";
    if (!isIsoDate(value)) errors.push(`${field.label} must be a real date in YYYY-MM-DD format.`);
    return value;
  }
  if (field.type === "email") {
    const value = clean(raw).toLowerCase();
    if (value && !emailPattern.test(value)) errors.push(`${field.label} must be a valid email address.`);
    return value;
  }
  if (field.type === "url") {
    const value = clean(raw);
    if (value && !isReasonableUrlOrPath(value)) errors.push(`${field.label} must be an HTTP URL or local path.`);
    return value;
  }
  if (field.type === "relation") {
    const value = clean(raw);
    if (!value) return "";
    if (!isSafeId(value)) {
      errors.push(`${field.label} must use a safe record ID.`);
      return value;
    }
    const rows = options.allowArchivedRelations ? (state[field.collection] || []) : activeRows(state, field.collection);
    if (!rows.some((row) => row.id === value)) {
      const qualifier = options.allowArchivedRelations ? "existing" : "active";
      errors.push(`${field.label} must reference an ${qualifier} ${getCollectionConfig(field.collection).singular.toLowerCase()} record.`);
    }
    return value;
  }
  if (field.type === "relationMany") {
    const values = [...new Set(arrayValue(raw).map(clean).filter(Boolean))];
    const unsafe = values.filter((value) => !isSafeId(value));
    if (unsafe.length) errors.push(`${field.label} contains unsafe record IDs.`);
    const source = options.allowArchivedRelations ? (state[field.collection] || []) : activeRows(state, field.collection);
    const allowed = new Set(source.map((row) => row.id));
    const invalid = values.filter((value) => !allowed.has(value));
    if (invalid.length) {
      const qualifier = options.allowArchivedRelations ? "unknown" : "inactive or unknown";
      errors.push(`${field.label} contains ${qualifier} references: ${invalid.join(", ")}.`);
    }
    return values;
  }
  const value = clean(raw);
  const maximum = field.type === "textarea" ? 20000 : 1000;
  if (value.length > maximum) errors.push(`${field.label} must be ${maximum} characters or fewer.`);
  return value;
}

function validateBusinessFields(state, collectionKey, value, errors, existing = null, options = {}) {
  if (collectionKey === "responseProjects" && value.receivedDate && value.dueDate && value.dueDate < value.receivedDate) {
    errors.push("Due date cannot be before received date.");
  }
  if (collectionKey === "questions" && value.responseProjectId && value.dueDate) {
    const project = findRow(state, "responseProjects", value.responseProjectId);
    if (project && project.dueDate && value.dueDate > project.dueDate) errors.push("Answer due date cannot be after the response project due date.");
  }
  if (collectionKey === "answerLibrary" && value.lastReviewedDate && value.nextReviewDate && value.nextReviewDate < value.lastReviewedDate) {
    errors.push("Next review date cannot be before last reviewed date.");
  }
  if (collectionKey === "approvals") {
    if (value.decision === "Pending" && value.decidedDate) errors.push("Pending approvals cannot have a decided date.");
    if (terminalApprovalDecisions.has(value.decision) && !value.decidedDate) errors.push("A decided date is required for completed approvals.");
    if (value.decidedDate && value.requestedDate && value.decidedDate < value.requestedDate) errors.push("Decided date cannot be before requested date.");
    if (!options.allowArchivedRelations && value.decision === "Pending") {
      const duplicate = activeRows(state, "approvals").some((approval) => (
        approval.id !== existing?.id
        && approval.questionId === value.questionId
        && approval.decision === "Pending"
      ));
      if (duplicate) errors.push("A question can have at most one pending approval.");
      const question = findRow(state, "questions", value.questionId);
      if (question && question.status !== "In review") errors.push("Pending approvals require a question that is in review.");
    }
  }
}

function workflowManagedField(collectionKey) {
  if (collectionKey === "responseProjects" || collectionKey === "questions") return "status";
  if (collectionKey === "approvals") return "decision";
  return "";
}

function validateInitialWorkflowState(collectionKey, value) {
  if (collectionKey === "responseProjects" && !["Intake", "Drafting"].includes(value.status)) return "New response projects must begin in intake or drafting.";
  if (collectionKey === "questions" && !["Unassigned", "Drafting"].includes(value.status)) return "New questions must begin unassigned or in drafting.";
  if (collectionKey === "approvals" && value.decision !== "Pending") return "New approvals must begin pending.";
  return "";
}

function activeReferences(state, targetCollection, id) {
  const references = [];
  for (const source of APP_CONFIG.collections) {
    let count = 0;
    for (const field of source.fields) {
      if (field.collection !== targetCollection || !["relation", "relationMany"].includes(field.type)) continue;
      count += activeRows(state, source.key).filter((row) => field.type === "relation" ? row[field.name] === id : (row[field.name] || []).includes(id)).length;
    }
    if (count) references.push({ collection: source, count });
  }
  return references;
}

function validateImportedMetadata(row, label, index, errors) {
  const createdAt = isIsoTimestamp(row.createdAt) ? row.createdAt : "";
  const updatedAt = isIsoTimestamp(row.updatedAt) ? row.updatedAt : "";
  const archivedAt = row.archivedAt === null || row.archivedAt === "" ? null : isIsoTimestamp(row.archivedAt) ? row.archivedAt : "";
  if (!createdAt) errors.push(`${label} row ${index + 1} requires a valid createdAt timestamp.`);
  if (!updatedAt) errors.push(`${label} row ${index + 1} requires a valid updatedAt timestamp.`);
  if (archivedAt === "") errors.push(`${label} row ${index + 1} has an invalid archivedAt timestamp.`);
  return { archivedAt, createdAt, updatedAt };
}

function validateActivityMetadata(metadata, index, errors) {
  if (!isRecord(metadata)) {
    errors.push(`Activity row ${index + 1} metadata must be an object.`);
    return {};
  }
  let visited = 0;
  visitActivityMetadata(metadata, `Activity row ${index + 1} metadata`, 0, errors, () => {
    visited += 1;
    return visited <= 500;
  });
  return clone(metadata);
}

function visitActivityMetadata(value, path, depth, errors, countNode) {
  if (!countNode()) {
    errors.push(`${path} exceeds 500 values.`);
    return;
  }
  if (depth > 6) {
    errors.push(`${path} exceeds six levels of nesting.`);
    return;
  }
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) errors.push(`${path} contains a non-finite number.`);
    return;
  }
  if (typeof value === "string") {
    if (value.length > 20000) errors.push(`${path} contains text longer than 20,000 characters.`);
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) errors.push(`${path} contains unsafe control characters.`);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 100) errors.push(`${path} contains more than 100 values.`);
    value.forEach((item, itemIndex) => visitActivityMetadata(item, `${path}[${itemIndex}]`, depth + 1, errors, countNode));
    return;
  }
  if (!isRecord(value)) {
    errors.push(`${path} contains an unsupported value.`);
    return;
  }
  const entries = Object.entries(value);
  if (entries.length > 100) errors.push(`${path} contains more than 100 keys.`);
  for (const [key, nested] of entries) {
    if (!safeMetadataKeyPattern.test(key) || forbiddenMetadataKeys.has(key)) {
      errors.push(`${path} contains unsafe key ${JSON.stringify(key)}.`);
      continue;
    }
    if (key.endsWith("Id") && nested !== "" && (typeof nested !== "string" || !isSafeId(nested))) {
      errors.push(`${path}.${key} must contain a safe record ID.`);
    }
    if (key.endsWith("Ids") && Array.isArray(nested) && nested.some((id) => !isSafeId(id))) {
      errors.push(`${path}.${key} must contain only safe record IDs.`);
    }
    visitActivityMetadata(nested, `${path}.${key}`, depth + 1, errors, countNode);
  }
}

function result(errors, value = null, status = 200) {
  return errors.length ? { ok: false, errors, status: status >= 400 ? status : 400 } : { ok: true, value, status };
}

function validateManifestIds(manifest, key, rows, errors) {
  if (!Array.isArray(manifest[key])) {
    errors.push(`Project package manifest ${key} must be an array.`);
    return;
  }
  if (!sameIds(new Set(manifest[key]), rows.map((row) => row.id)) || new Set(manifest[key]).size !== manifest[key].length) {
    errors.push(`Project package manifest ${key} does not match packaged records.`);
  }
}

function sameIds(expected, actualValues) {
  const actual = new Set(actualValues);
  if (expected.size !== actual.size) return false;
  return [...expected].every((id) => actual.has(id));
}

function allocateMergedId(prefix, sourceId, reserved) {
  if (!reserved.has(sourceId)) return sourceId;
  let value = uid(prefix);
  while (reserved.has(value)) value = uid(prefix);
  return value;
}

function remapProjectPackage(incoming, idMaps) {
  const responseProject = { ...clone(incoming.responseProject), id: idMaps.responseProjects.get(incoming.responseProject.id) };
  const evidence = incoming.evidence.map((row) => ({ ...clone(row), id: idMaps.evidence.get(row.id) }));
  const answerLibrary = incoming.answerLibrary.map((row) => ({
    ...clone(row),
    id: idMaps.answerLibrary.get(row.id),
    evidenceIds: (row.evidenceIds || []).map((id) => idMaps.evidence.get(id))
  }));
  const questions = incoming.questions.map((row) => ({
    ...clone(row),
    id: idMaps.questions.get(row.id),
    responseProjectId: responseProject.id,
    libraryAnswerId: row.libraryAnswerId ? idMaps.answerLibrary.get(row.libraryAnswerId) : "",
    evidenceIds: (row.evidenceIds || []).map((id) => idMaps.evidence.get(id))
  }));
  const approvals = incoming.approvals.map((row) => ({
    ...clone(row),
    id: idMaps.approvals.get(row.id),
    questionId: idMaps.questions.get(row.questionId)
  }));
  return { responseProject, questions, answerLibrary, evidence, approvals };
}

function findRow(state, collectionKey, id) {
  return activeRows(state, collectionKey).find((row) => row.id === id);
}

function rowSummary(collection, row) {
  return { [collection.displayField]: row[collection.displayField] || row.id };
}

function arrayValue(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") return raw.split(",").map((item) => item.trim()).filter(Boolean);
  return [];
}

function isEmptyValue(value) {
  return value === "" || value === null || value === undefined || (Array.isArray(value) && value.length === 0);
}

function isReasonableUrlOrPath(value) {
  return /^(https?:\/\/|file:\/\/|\/|\.\/|\.\.\/|[a-zA-Z]:\\)/.test(value);
}

function isIsoDate(value) {
  if (!isoDatePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isIsoTimestamp(value) {
  if (typeof value !== "string" || !isoTimestampPattern.test(value)) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return false;
  const canonical = parsed.toISOString();
  return value === canonical || (!value.includes(".") && value === canonical.replace(".000Z", "Z"));
}

function sameValue(left, right) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function uniqueStrings(values) {
  return [...new Set(values)];
}

function todayDate() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function startOfToday() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dateTime(value) {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : NaN;
}

function matchesWhere(row, where = {}) {
  for (const [field, expected] of Object.entries(where)) {
    const actual = row[field];
    if (Array.isArray(expected)) {
      if (!expected.includes(actual)) return false;
    } else if (expected && typeof expected === "object" && "not" in expected) {
      if (actual === expected.not) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function countBy(rows, field) {
  return rows.reduce((counts, row) => {
    const key = row[field] || "Unspecified";
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

function flatten(value, prefix = "", output = {}) {
  if (Array.isArray(value)) {
    output[prefix] = value.join("|");
    return output;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) flatten(nested, prefix ? `${prefix}.${key}` : key, output);
    return output;
  }
  output[prefix] = value ?? "";
  return output;
}

function csvCell(value) {
  let text = String(value ?? "");
  if (typeof value === "string" && /^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}
