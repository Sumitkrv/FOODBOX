import { z } from "zod";
import { contentTypes } from "../services/media.js";
import { limitText } from "../services/auth-limits.js";
import { errorStatus } from "./errors.js";
import { operations } from "./operations.js";
import * as responses from "./responses.js";

const statusText = {
  400: "Malformed request", 401: "Not signed in", 403: "Not allowed", 404: "Not found", 405: "Method not allowed", 409: "Conflict with the current state",
  413: "Request too large", 415: "Unsupported format", 422: "Invalid input", 429: "Too many requests", 500: "Unexpected error",
  502: "External service failed", 503: "Service unavailable",
};
const access = {
  public: "Public.", guest: "Works for guests and signed-in customers.",
  "signed-in": "Needs a signed-in user. Returns only that user's records.", admin: "Needs the ADMIN role.",
  gateway: "Called by the payment gateway, without a session. The signature of the message proves where it comes from.",
};
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const plain = ({ $schema, $id, ...schema }) => schema;
const input = (schema) => plain(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }));

function componentSchemas() {
  const registry = z.registry();
  for (const [name, schema] of Object.entries(responses)) registry.add(schema, { id: name });
  const { schemas } = z.toJSONSchema(registry, { uri: (name) => `#/components/schemas/${name}` });
  return {
    ...Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, plain(schema)])),
    Error: {
      type: "object", required: ["success", "error", "requestId"],
      properties: {
        success: { const: false },
        error: {
          type: "object", required: ["code", "message"],
          properties: {
            code: { type: "string", enum: Object.keys(errorStatus) },
            message: { type: "string" },
            details: {
              type: "array", description: "Which field, or which record, caused the problem.",
              items: { type: "object", properties: { field: { type: "string" }, message: { type: "string" } } },
            },
            current: { anyOf: [ref("CheckoutQuote"), ref("SubscriptionQuote")], description: "Only with QUOTE_CHANGED: the present quote, to be reviewed again." },
          },
        },
        requestId: { type: "string", format: "uuid" },
      },
    },
  };
}

function parameters(schema, location) {
  if (!schema) return [];
  const { properties = {}, required = [] } = input(schema);
  return Object.entries(properties).map(([name, value]) => ({
    name, in: location, required: location === "path" || required.includes(name), schema: value,
  }));
}

function success({ data, paging, status = 200, text, pdf, redirect }) {
  if (pdf) return { [status]: { description: "PDF document", content: { "application/pdf": { schema: { type: "string", format: "binary" } } } } };
  if (redirect) return { [status]: { description: "Redirect", headers: { Location: { schema: { type: "string", format: "uri" } } } } };
  if (text) return { [status]: { description: "Text file", content: { "text/plain": { schema: { type: "string" } } } } };
  const pages = {
    page: { type: "integer" }, limit: { type: "integer" }, total: { type: "integer" }, totalPages: { type: "integer" },
    hasNext: { type: "boolean" }, hasPrevious: { type: "boolean" },
  };
  const meta = {
    pages: { type: "object", properties: pages, required: Object.keys(pages) },
    catalogue: ref("CatalogueMeta"),
    cursor: { type: "object", properties: { nextCursor: { type: ["string", "null"] } }, required: ["nextCursor"] },
    page: { type: "object", properties: { page: { type: "integer" }, hasMore: { type: "boolean" } }, required: ["page", "hasMore"] },
  }[paging];
  return {
    [status]: {
      description: "Success",
      headers: { "X-Request-ID": { schema: { type: "string", format: "uuid" } } },
      content: { "application/json": { schema: {
        type: "object", required: ["success", "data", "requestId", ...(meta ? ["meta"] : [])],
        properties: {
          success: { const: true }, message: { type: "string" },
          data: Array.isArray(data) ? { type: "array", items: ref(data[0]) } : ref(data),
          ...(meta && { meta }), requestId: { type: "string", format: "uuid" },
        },
      } } },
    },
  };
}

function failures({ access: level, method, path, params, query, body, image, errors = [] }) {
  const writes = method !== "get";
  const health = path.startsWith("/health");
  const codes = new Set([
    ...errors, "INTERNAL_ERROR",
    ...(health ? [] : ["RATE_LIMITED", "DATABASE_UNAVAILABLE"]),
    ...(params || query || body ? ["VALIDATION_ERROR"] : []),
    ...(body ? ["INVALID_JSON", "PAYLOAD_TOO_LARGE", "UNSUPPORTED_MEDIA_TYPE"] : image ? ["PAYLOAD_TOO_LARGE"] : []),
    ...(writes && level !== "gateway" ? ["ORIGIN_FORBIDDEN", "INVALID_CSRF"] : []),
    ...(["signed-in", "admin"].includes(level) ? ["AUTH_REQUIRED"] : []),
    ...(level === "admin" ? ["FORBIDDEN"] : []),
  ]);
  const byStatus = new Map();
  for (const code of codes) byStatus.set(errorStatus[code], [...byStatus.get(errorStatus[code]) ?? [], code]);
  return Object.fromEntries([...byStatus].map(([status, list]) => [status, {
    description: `${statusText[status]}: ${list.join(", ")}`,
    content: { "application/json": {
      schema: ref("Error"),
      example: { success: false, error: { code: list[0], message: statusText[status] }, requestId: "8a1f0c52-6d8e-4b7c-9b0a-2f6f3f0c1d11" },
    } },
  }]));
}

function operation(entry) {
  const { method, path, tag, summary, description, params, query, body, image, idempotent, limits, access: level } = entry;
  return {
    tags: [tag],
    operationId: `${method}${path.replace(/[:/-]+(\w)/g, (match, letter) => letter.toUpperCase())}`,
    summary,
    description: [access[level], description, limits && `Limits: ${limitText(limits)}.`].filter(Boolean).join(" "),
    security: { public: [], guest: [{}, { session: [] }], gateway: [] }[level] ?? [{ session: [] }],
    parameters: [
      ...parameters(params, "path"), ...parameters(query, "query"),
      ...(method === "get" || level === "gateway" ? [] : [{ $ref: "#/components/parameters/Csrf" }]),
      ...(level === "gateway" ? ["X-Razorpay-Signature", "X-Razorpay-Event-Id"].map((name) => ({ name, in: "header", required: true, schema: { type: "string" } })) : []),
      ...(idempotent ? [{ name: "Idempotency-Key", in: "header", schema: { type: "string", minLength: 16, maxLength: 100 }, required: true, description: "A new random value for each change. Keep it when the same request is sent again." }] : []),
    ],
    ...(body && { requestBody: { required: true, content: { "application/json": { schema: input(body) } } } }),
    ...(image && { requestBody: { required: true, content: Object.fromEntries(contentTypes.map((type) => [type, {}])) } }),
    responses: { ...success(entry), ...failures(entry) },
  };
}

export function buildOpenApi() {
  const paths = {};
  for (const entry of operations) {
    const path = `/api/v1${entry.path.replace(/:(\w+)/g, "{$1}")}`;
    paths[path] = { ...paths[path], [entry.method]: operation(entry) };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "FOODBOX API",
      version: "1.0.0",
      description: "Only routes that exist are listed. Amounts are integers in paise. Every POST, PUT, PATCH, and DELETE needs an allowed Origin and the `X-CSRF-Token` value from `GET /api/v1/auth/csrf`.",
    },
    servers: [{ url: "/" }],
    tags: [...new Set(operations.map(({ tag }) => tag))].map((name) => ({ name })),
    paths,
    components: {
      schemas: componentSchemas(),
      parameters: { Csrf: { name: "X-CSRF-Token", in: "header", required: true, schema: { type: "string" } } },
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "foodbox-at", description: "HttpOnly cookie set by sign-in. Production uses the __Host-foodbox-at name." },
      },
    },
  };
}
