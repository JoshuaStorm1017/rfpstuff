import {
  APP_CONFIG
} from "./config.js";
import {
  applyWorkflowAction,
  archiveEntity,
  collectionKeys,
  createEntity,
  exportProjectPackage,
  exportSnapshot,
  getCollectionConfig,
  importProjectPackage,
  importSnapshot,
  shapeState,
  setActivityActor,
  toCsv,
  updateEntity,
  updateWorkspace,
  restoreEntity
} from "./domain.js";
import { readDb, writeDb } from "./store.js";

const collectionSet = new Set(collectionKeys());
const defaultMaximumImportMiB = 100;
const maximumConfigurableImportMiB = 1024;
const trustedActorPattern = /^[\p{L}\p{N} ._@+-]{1,120}$/u;
let mutationQueue = Promise.resolve();

export async function handleApi(req, res, url) {
  try {
    if (["POST", "PATCH", "PUT", "DELETE"].includes(req.method || "")) assertMutationRequest(req);

    if (req.method === "GET" && url.pathname === "/api/state") {
      return sendJson(res, 200, shapeState(await readDb()));
    }

    if (req.method === "GET" && url.pathname === "/api/export/all.json") {
      const db = await readDb();
      return download(res, `${APP_CONFIG.slug}-workspace.json`, "application/json", `${JSON.stringify(exportSnapshot(db), null, 2)}\n`);
    }

    const projectExportMatch = url.pathname.match(/^\/api\/export\/project\/([^/]+)\.json$/);
    if (req.method === "GET" && projectExportMatch) {
      const projectId = decodePathSegment(projectExportMatch[1]);
      const exported = exportProjectPackage(await readDb(), projectId);
      if (!exported.ok) return sendJson(res, exported.status || 400, { errors: exported.errors });
      return download(res, `${APP_CONFIG.slug}-project-${exported.value.responseProject.id}.json`, "application/json", `${JSON.stringify(exported.value, null, 2)}\n`);
    }

    const exportMatch = url.pathname.match(/^\/api\/export\/([a-zA-Z0-9]+)\.(json|csv)$/);
    if (req.method === "GET" && exportMatch) {
      const [, collectionKey, format] = exportMatch;
      if (!collectionSet.has(collectionKey)) return sendJson(res, 400, { errors: ["Export collection is not supported."] });
      const db = await readDb();
      const rows = db[collectionKey] || [];
      if (format === "json") return download(res, `${APP_CONFIG.slug}-${collectionKey}.json`, "application/json", `${JSON.stringify(rows, null, 2)}\n`);
      return download(res, `${APP_CONFIG.slug}-${collectionKey}.csv`, "text/csv", toCsv(rows));
    }

    if (req.method === "POST" && url.pathname === "/api/import") {
      return await mutate(req, res, async (db) => importSnapshot(db, await readJson(req)));
    }

    if (req.method === "POST" && url.pathname === "/api/import/project") {
      return await mutate(req, res, async (db) => importProjectPackage(db, await readJson(req)));
    }

    if (req.method === "PATCH" && url.pathname === "/api/workspace") {
      return await mutate(req, res, async (db) => updateWorkspace(db, await readJson(req)));
    }

    const actionMatch = url.pathname.match(/^\/api\/actions\/([^/]+)$/);
    if (req.method === "POST" && actionMatch) {
      return await mutate(req, res, async (db) => applyWorkflowAction(db, actionMatch[1], await readJson(req)));
    }

    const collectionRoot = url.pathname.match(/^\/api\/([a-zA-Z0-9]+)$/);
    if (collectionRoot && req.method === "POST" && collectionSet.has(collectionRoot[1])) {
      return await mutate(req, res, async (db) => createEntity(db, collectionRoot[1], await readJson(req)));
    }

    const itemMatch = url.pathname.match(/^\/api\/([a-zA-Z0-9]+)\/([^/]+)(?:\/(archive|restore))?$/);
    if (itemMatch && collectionSet.has(itemMatch[1])) {
      const [, collectionKey, encodedId, operation] = itemMatch;
      const id = decodePathSegment(encodedId);
      if (req.method === "PATCH" && !operation) return await mutate(req, res, async (db) => updateEntity(db, collectionKey, id, await readJson(req)));
      if (req.method === "POST" && operation === "archive") return await mutate(req, res, async (db) => archiveEntity(db, collectionKey, id));
      if (req.method === "POST" && operation === "restore") return await mutate(req, res, async (db) => restoreEntity(db, collectionKey, id));
      if (req.method === "GET" && !operation) {
        const db = await readDb();
        const row = (db[collectionKey] || []).find((item) => item.id === id);
        if (!row) return sendJson(res, 404, { errors: [`${getCollectionConfig(collectionKey).singular} was not found.`] });
        return sendJson(res, 200, row);
      }
    }

    return sendJson(res, 404, { errors: ["Route was not found."] });
  } catch (error) {
    if (!error.status || error.status >= 500) console.error(error);
    return sendJson(res, error.status || 500, { errors: [error.publicMessage || "Unexpected server error."] });
  }
}

export async function readJson(req) {
  let body = "";
  let bytes = 0;
  const maximumBodyBytes = maximumImportBytes();
  for await (const chunk of req) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > maximumBodyBytes) {
      throw requestError(413, `Request body exceeds the configured ${formatMiB(maximumBodyBytes)} MiB limit. Increase RFPSTUFF_MAX_IMPORT_MB before importing a larger trusted snapshot.`);
    }
    body += chunk;
  }
  if (!body.trim()) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw requestError(400, "Request body must be valid JSON.");
  }
}

export function maximumImportBytes(environment = process.env) {
  const configured = String(environment.RFPSTUFF_MAX_IMPORT_MB ?? "").trim();
  if (!configured) return defaultMaximumImportMiB * 1024 * 1024;
  const mebibytes = Number(configured);
  if (!Number.isFinite(mebibytes) || mebibytes < 1 || mebibytes > maximumConfigurableImportMiB) {
    throw requestError(500, `RFPSTUFF_MAX_IMPORT_MB must be a number from 1 through ${maximumConfigurableImportMiB}.`);
  }
  return Math.floor(mebibytes * 1024 * 1024);
}

export function sendJson(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(`${JSON.stringify(payload)}\n`);
}

async function mutate(req, res, mutator) {
  const operation = mutationQueue.then(async () => {
    const db = await readDb();
    const actor = trustedRequestActor(req);
    if (actor) setActivityActor(db, actor);
    const result = await mutator(db);
    if (!result.ok) return sendJson(res, result.status || 400, { errors: result.errors });
    await writeDb(db);
    return sendJson(res, result.status || 200, result.value);
  });
  mutationQueue = operation.catch(() => undefined);
  return operation;
}

function assertMutationRequest(req) {
  const contentType = headerValue(req, "content-type").toLowerCase();
  if (!/^application\/json(?:\s*;|$)/.test(contentType)) {
    throw requestError(415, "State-changing requests require application/json.");
  }

  const fetchSite = headerValue(req, "sec-fetch-site").toLowerCase();
  if (fetchSite && !["same-origin", "none"].includes(fetchSite)) {
    throw requestError(403, "Cross-origin state changes are not allowed.");
  }

  const origin = headerValue(req, "origin");
  if (!origin) return;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    throw requestError(403, "Request origin is invalid.");
  }
  const requestHost = headerValue(req, "host").split(",")[0].trim().toLowerCase();
  let normalizedRequestHost = "";
  try {
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Unsupported origin protocol");
    normalizedRequestHost = new URL(`${parsed.protocol}//${requestHost}`).host.toLowerCase();
  } catch {
    throw requestError(403, "Request host is invalid.");
  }
  if (!requestHost || parsed.host.toLowerCase() !== normalizedRequestHost) {
    throw requestError(403, "Cross-origin state changes are not allowed.");
  }
}

function trustedRequestActor(req) {
  if (process.env.RFPSTUFF_TRUST_REMOTE_USER !== "true") return "";
  const actor = headerValue(req, "x-remote-user").trim();
  if (!actor) return "";
  if (!trustedActorPattern.test(actor)) throw requestError(400, "Trusted remote user header is invalid.");
  return actor;
}

function headerValue(req, name) {
  const value = req.headers?.[name];
  if (Array.isArray(value)) return value[0] || "";
  return typeof value === "string" ? value : "";
}

function decodePathSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw requestError(400, "Record ID path segment is invalid.");
  }
}

function formatMiB(bytes) {
  return Number((bytes / 1024 / 1024).toFixed(2));
}

function download(res, filename, contentType, body) {
  res.writeHead(200, {
    "content-type": `${contentType}; charset=utf-8`,
    "content-disposition": `attachment; filename="${filename}"`,
    "x-content-type-options": "nosniff"
  });
  res.end(body);
}

function requestError(status, publicMessage) {
  const error = new Error(publicMessage);
  error.status = status;
  error.publicMessage = publicMessage;
  return error;
}
