import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { APP_CONFIG } from "../server/config.js";
import { createDefaultState, exportSnapshot, validateSnapshot } from "../server/domain.js";
import { handleApi } from "../server/routes.js";

test("API persists a response title mutation and exports the actual display value", async () => {
  await withTempDb(async () => {
    const stateResponse = await callApi("GET", "/api/state");
    assert.equal(stateResponse.status, 200);
    assert.equal(stateResponse.body.config.name, "RFPStuff");
    assert.equal(stateResponse.body.config.port, 4220);
    assert.equal(stateResponse.body.config.dataEnv, "RFPSTUFF_DATA");

    const source = stateResponse.body.responseProjects[0];
    const title = "Acme Global 2026 security questionnaire";
    const createResponse = await callApi("POST", "/api/responseProjects", {
      ...source,
      title,
      customer: "Acme Global",
      requestType: "Security questionnaire",
      status: "Intake",
      receivedDate: "2026-07-15",
      dueDate: "2026-07-25",
      submissionUri: "/responses/acme-global/working",
      winValue: 310000
    });
    assert.equal(createResponse.status, 201);
    const created = createResponse.body.responseProjects.find((row) => row.title === title);
    assert.ok(created);
    assert.notEqual(created.id, source.id);

    const renamed = "Acme Global accelerated security questionnaire";
    const updateResponse = await callApi("PATCH", `/api/responseProjects/${created.id}`, { title: renamed });
    assert.equal(updateResponse.status, 200);
    assert.equal(updateResponse.body.responseProjects.find((row) => row.id === created.id).title, renamed);
    assert.equal(updateResponse.body.analytics.primaryBreakdown.Intake, 1);

    const drafting = await callApi("POST", "/api/actions/start-response", { id: created.id });
    assert.equal(drafting.status, 200);
    assert.equal(drafting.body.responseProjects.find((row) => row.id === created.id).status, "Drafting");
    const review = await callApi("POST", "/api/actions/begin-response-review", { id: created.id });
    assert.equal(review.status, 200);
    assert.equal(review.body.responseProjects.find((row) => row.id === created.id).status, "Review");

    const detailResponse = await callApi("GET", `/api/responseProjects/${created.id}`);
    assert.equal(detailResponse.status, 200);
    assert.equal(detailResponse.body.title, renamed);

    const exportResponse = await callApi("GET", "/api/export/responseProjects.csv");
    assert.equal(exportResponse.status, 200);
    assert.match(exportResponse.headers["content-disposition"], /rfpstuff-responseProjects\.csv/);
    assert.match(exportResponse.text, /Acme Global accelerated security questionnaire/);
  });
});

test("API workflow reuses canonical content, submits review, and persists approval state", async () => {
  await withTempDb(async () => {
    const reused = await callApi("POST", "/api/actions/reuse-library-answer", { id: "qst_sso" });
    assert.equal(reused.status, 200);
    const questionAfterReuse = reused.body.questions.find((row) => row.id === "qst_sso");
    assert.match(questionAfterReuse.answer, /Role mappings and deprovisioning/);
    assert.equal(questionAfterReuse.status, "Drafting");
    assert.equal(reused.body.answerLibrary.find((row) => row.id === "ans_sso").usageCount, 24);

    const submitted = await callApi("POST", "/api/actions/submit-answer", { id: "qst_sso" });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.body.questions.find((row) => row.id === "qst_sso").status, "In review");
    const pending = submitted.body.approvals.find((row) => row.questionId === "qst_sso" && row.decision === "Pending");
    assert.ok(pending);

    const approved = await callApi("POST", "/api/actions/approve-review", { id: pending.id });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.approvals.find((row) => row.id === pending.id).decision, "Approved");
    assert.equal(approved.body.questions.find((row) => row.id === "qst_sso").status, "Approved");

    const reloaded = await callApi("GET", "/api/state");
    assert.equal(reloaded.body.questions.find((row) => row.id === "qst_sso").status, "Approved");
    assert.ok(reloaded.body.activity.some((row) => row.action === "approved answer review" && row.entityType === "questions"));
  });
});

test("API blocks approval-history mutations and invalidates changed approved content", async () => {
  await withTempDb(async () => {
    const terminalBefore = (await callApi("GET", "/api/approvals/apr_encryption")).body;
    const patchedApproval = await callApi("PATCH", "/api/approvals/apr_encryption", {
      reviewer: "Tampered Reviewer",
      comments: "Changed after approval."
    });
    assert.equal(patchedApproval.status, 400);
    assert.match(patchedApproval.body.errors.join(" "), /append-only/);
    const archivedApproval = await callApi("POST", "/api/approvals/apr_encryption/archive");
    assert.equal(archivedApproval.status, 400);
    assert.match(archivedApproval.body.errors.join(" "), /append-only/);
    const deletedApproval = await callApi("DELETE", "/api/approvals/apr_encryption", {});
    assert.equal(deletedApproval.status, 404);
    assert.deepEqual((await callApi("GET", "/api/approvals/apr_encryption")).body, terminalBefore);

    const changedQuestion = await callApi("PATCH", "/api/questions/qst_encryption", {
      status: "Approved",
      answer: "Changed after approval and awaiting a fresh review."
    });
    assert.equal(changedQuestion.status, 200);
    assert.equal(changedQuestion.body.questions.find((row) => row.id === "qst_encryption").status, "Needs changes");
    assert.ok(changedQuestion.body.activity.some((row) => row.action === "invalidated approved answer after reviewed content changed"));
    assert.deepEqual(changedQuestion.body.approvals.find((row) => row.id === "apr_encryption"), terminalBefore);
  });
});

test("API rejects bad relations and supports archive plus restore for unreferenced evidence", async () => {
  await withTempDb(async () => {
    const state = (await callApi("GET", "/api/state")).body;
    const badQuestion = await callApi("POST", "/api/questions", {
      ...state.questions[0],
      prompt: "Unknown project question",
      responseProjectId: "rsp_does_not_exist"
    });
    assert.equal(badQuestion.status, 400);
    assert.match(badQuestion.body.errors.join(" "), /active response project/);

    const created = await callApi("POST", "/api/evidence", {
      title: "Approved customer reference",
      evidenceType: "Customer reference",
      owner: "Avery Stone",
      status: "Current",
      sourceUri: "/evidence/reference.pdf",
      expiryDate: "2027-07-15",
      notes: "Available to response leads."
    });
    assert.equal(created.status, 201);
    const evidence = created.body.evidence.find((row) => row.title === "Approved customer reference");
    assert.ok(evidence);

    const archived = await callApi("POST", `/api/evidence/${evidence.id}/archive`);
    assert.equal(archived.status, 200);
    assert.ok(archived.body.evidence.find((row) => row.id === evidence.id).archivedAt);

    const restored = await callApi("POST", `/api/evidence/${evidence.id}/restore`);
    assert.equal(restored.status, 200);
    assert.equal(restored.body.evidence.find((row) => row.id === evidence.id).archivedAt, null);
  });
});

test("API validates whole-workspace imports before replacing durable data", async () => {
  await withTempDb(async () => {
    const exported = await callApi("GET", "/api/export/all.json");
    assert.equal(exported.status, 200);
    const snapshot = JSON.parse(exported.text);
    snapshot.questions[0].responseProjectId = "rsp_invalid";
    const invalid = await callApi("POST", "/api/import", snapshot);
    assert.equal(invalid.status, 400);
    assert.match(invalid.body.errors.join(" "), /active response project/);

    const unchanged = await callApi("GET", "/api/state");
    assert.equal(unchanged.body.questions[0].responseProjectId, "rsp_northstar_bank");

    const valid = JSON.parse(exported.text);
    valid.workspace.organizationName = "Imported Response Operations";
    const imported = await callApi("POST", "/api/import", valid);
    assert.equal(imported.status, 200);
    assert.equal(imported.body.workspace.organizationName, "Imported Response Operations");
    assert.equal(imported.body.activity[0].action, "imported workspace snapshot");
  });
});

test("API exports dependency-complete project packages, merges them, and rejects bad project IDs", async () => {
  await withTempDb(async () => {
    const exported = await callApi("GET", "/api/export/project/rsp_northstar_bank.json");
    assert.equal(exported.status, 200);
    assert.match(exported.headers["content-disposition"], /rfpstuff-project-rsp_northstar_bank\.json/);
    assert.equal(exported.body.packageType, "response-project");
    assert.deepEqual(new Set(exported.body.questions.map((row) => row.id)), new Set(["qst_encryption", "qst_ai_retention"]));
    assert.deepEqual(new Set(exported.body.answerLibrary.map((row) => row.id)), new Set(["ans_encryption", "ans_ai_retention"]));
    assert.deepEqual(new Set(exported.body.evidence.map((row) => row.id)), new Set(["evd_soc2", "evd_ai_policy"]));
    assert.deepEqual(new Set(exported.body.approvals.map((row) => row.id)), new Set(["apr_encryption", "apr_ai_retention"]));

    const missing = await callApi("GET", "/api/export/project/rsp_missing.json");
    assert.equal(missing.status, 404);
    assert.match(missing.body.errors.join(" "), /not found/i);
    const unsafe = await callApi("GET", "/api/export/project/bad%2Fid.json");
    assert.equal(unsafe.status, 400);
    assert.match(unsafe.body.errors.join(" "), /Project ID/);

    const before = await callApi("GET", "/api/state");
    const merged = await callApi("POST", "/api/import/project", exported.body);
    assert.equal(merged.status, 200);
    assert.notEqual(merged.body.packageImport.projectId, "rsp_northstar_bank");
    assert.ok(merged.body.packageImport.remappedIds > 0);
    assert.equal(merged.body.responseProjects.length, before.body.responseProjects.length + 1);
    assert.equal(merged.body.questions.filter((row) => row.responseProjectId === merged.body.packageImport.projectId).length, exported.body.questions.length);

    const persisted = await callApi("GET", "/api/state");
    assert.ok(persisted.body.responseProjects.some((row) => row.id === merged.body.packageImport.projectId));
    assert.ok(persisted.body.activity.some((row) => row.action === "imported response project package" && row.entityId === merged.body.packageImport.projectId));
  });
});

test("API restores a valid exported snapshot larger than the legacy 5 MiB boundary", async () => {
  await withTempDb(async () => {
    const snapshot = exportSnapshot(createDefaultState());
    snapshot.workspace.organizationName = "Large Portable Response Team";
    for (let index = 0; index < 1100; index += 1) {
      snapshot.activity.push({
        id: `act_large_${index}`,
        actor: "Archive Operator",
        action: "retained migration event",
        entityType: "workspace",
        entityId: snapshot.workspace.id,
        metadata: { detail: "x".repeat(4800) },
        createdAt: "2026-07-16T00:00:00.000Z"
      });
    }
    assert.equal(validateSnapshot(snapshot).ok, true);
    const bodyText = `${JSON.stringify(snapshot, null, 2)}\n`;
    assert.ok(Buffer.byteLength(bodyText) > 5 * 1024 * 1024);
    assert.ok(Buffer.byteLength(bodyText) < 100 * 1024 * 1024);

    const imported = await callRawApi("POST", "/api/import", bodyText);
    assert.equal(imported.status, 200);
    assert.equal(imported.body.workspace.organizationName, "Large Portable Response Team");
    assert.equal(imported.body.activity.length, snapshot.activity.length + 1);

    const persisted = await callApi("GET", "/api/state");
    assert.equal(persisted.body.workspace.organizationName, "Large Portable Response Team");
    assert.equal(persisted.body.activity.length, snapshot.activity.length + 1);
  });
});

test("API honors the configured import-body limit with a clear recovery instruction", async () => {
  await withTempDb(async () => {
    process.env.RFPSTUFF_MAX_IMPORT_MB = "1";
    try {
      const oversized = JSON.stringify({ payload: "x".repeat(1024 * 1024) });
      const response = await callRawApi("POST", "/api/import", oversized);
      assert.equal(response.status, 413);
      assert.match(response.body.errors.join(" "), /configured 1 MiB limit/);
      assert.match(response.body.errors.join(" "), /RFPSTUFF_MAX_IMPORT_MB/);
    } finally {
      delete process.env.RFPSTUFF_MAX_IMPORT_MB;
    }
  });
});

test("API returns a useful client error for malformed JSON", async () => {
  await withTempDb(async () => {
    const response = await callRawApi("POST", "/api/import", "{not-json");
    assert.equal(response.status, 400);
    assert.deepEqual(response.body.errors, ["Request body must be valid JSON."]);
  });
});

test("API rejects cross-origin and non-JSON state changes", async () => {
  await withTempDb(async () => {
    const state = (await callApi("GET", "/api/state")).body;
    const body = { ...state.workspace, organizationName: "Blocked cross-origin write" };

    const crossOrigin = await callApi("PATCH", "/api/workspace", body, {
      origin: "https://attacker.example",
      "sec-fetch-site": "cross-site"
    });
    assert.equal(crossOrigin.status, 403);
    assert.match(crossOrigin.body.errors.join(" "), /Cross-origin/);

    const wrongType = await callApi("PATCH", "/api/workspace", body, {
      "content-type": "text/plain"
    });
    assert.equal(wrongType.status, 415);
    assert.match(wrongType.body.errors.join(" "), /application\/json/);

    const unchanged = await callApi("GET", "/api/state");
    assert.notEqual(unchanged.body.workspace.organizationName, "Blocked cross-origin write");
  });
});

test("trusted proxy actor attribution is explicit, sanitized, and persisted in activity", async () => {
  await withTempDb(async () => {
    process.env.RFPSTUFF_TRUST_REMOTE_USER = "true";
    try {
      const state = (await callApi("GET", "/api/state")).body;
      const response = await callApi("PATCH", "/api/workspace", {
        ...state.workspace,
        organizationName: "Proxy-attributed response team"
      }, {
        "x-remote-user": "Nadia Brooks"
      });
      assert.equal(response.status, 200);
      assert.equal(response.body.activity[0].actor, "Nadia Brooks");
      assert.equal(response.body.session.userName, "Josh Storm");

      const invalid = await callApi("PATCH", "/api/workspace", state.workspace, {
        "x-remote-user": "<script>alert(1)</script>"
      });
      assert.equal(invalid.status, 400);
      assert.match(invalid.body.errors.join(" "), /remote user header is invalid/);
    } finally {
      delete process.env.RFPSTUFF_TRUST_REMOTE_USER;
    }
  });
});

async function withTempDb(run) {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), `${APP_CONFIG.slug}-`));
  process.env[APP_CONFIG.dataEnv] = path.join(tempDir, "workspace.json");
  try {
    await run();
  } finally {
    delete process.env[APP_CONFIG.dataEnv];
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function callApi(method, pathname, body, headers = {}) {
  const req = new MockRequest(method, body === undefined ? "" : JSON.stringify(body), headers);
  return finishCall(req, pathname);
}

async function callRawApi(method, pathname, bodyText, headers = {}) {
  const req = new MockRequest(method, bodyText, headers);
  return finishCall(req, pathname);
}

async function finishCall(req, pathname) {
  const res = new MockResponse();
  await handleApi(req, res, new URL(pathname, "http://local.test"));
  return {
    status: res.status,
    headers: res.headers,
    text: res.text,
    body: parseJson(res.text)
  };
}

class MockRequest extends Readable {
  constructor(method, bodyText, headers = {}) {
    super();
    this.method = method;
    this.headers = {
      host: "local.test",
      origin: "http://local.test",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...headers
    };
    this.bodyText = bodyText;
    this.sent = false;
  }

  _read() {
    if (this.sent) return this.push(null);
    this.sent = true;
    this.push(this.bodyText);
  }
}

class MockResponse {
  constructor() {
    this.status = 200;
    this.headers = {};
    this.text = "";
  }

  writeHead(status, headers = {}) {
    this.status = status;
    this.headers = headers;
  }

  end(chunk = "") {
    this.text += chunk;
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
