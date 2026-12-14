import assert from "node:assert/strict";
import test from "node:test";
import { readJsonResponse } from "../lib/http-response.ts";

test("reads JSON responses", async () => {
  const result = await readJsonResponse<{ ok: boolean }>(
    Response.json({ ok: true }),
    "Request failed."
  );
  assert.deepEqual(result, { ok: true });
});

test("reports an empty response with its HTTP status", async () => {
  await assert.rejects(
    readJsonResponse(new Response(null, { status: 500 }), "Data tidak dapat dibaca."),
    /Data tidak dapat dibaca\. Server mengirim respons kosong \(HTTP 500\)\./
  );
});

test("reports a non-JSON response without exposing its body", async () => {
  await assert.rejects(
    readJsonResponse(new Response("<html>error</html>", { status: 502 }), "Data tidak dapat dibaca."),
    /Data tidak dapat dibaca\. Respons server tidak valid \(HTTP 502\)\./
  );
});
