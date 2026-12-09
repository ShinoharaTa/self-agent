// GET・PUT /api/places/<place>/settings（web/routes/place-settings.ts。#451 の PR-4）。一時 SQLite の place_settings・実際の createWebServer
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { PLACE_LABEL_MAX_LENGTH, PlaceSettingStore } from "../src/store/place-settings.ts";
import { placeSettingRoutes } from "../src/web/routes/place-settings.ts";
import { createWebServer, type WebServer } from "../src/web/server.ts";
import { tempDb, tempDir } from "./helpers/db.ts";

const LOGIN = "owner@example.com";
const NOW = new Date("2026-12-09T05:00:00.000Z");

type Response = { status: number; json: Record<string, unknown> };

function call(server: WebServer, method: "GET" | "PUT", path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const port = server.address()!.port;
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          "tailscale-user-login": LOGIN,
          ...(method === "PUT" ? { origin: `http://127.0.0.1:${port}`, "x-self-agent": "1", "content-type": "application/json" } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(data);
  });
}

async function setup(t: TestContext, projectExists?: (name: string) => boolean): Promise<{ server: WebServer; placeSettings: PlaceSettingStore }> {
  const placeSettings = new PlaceSettingStore(tempDb(t), () => NOW);
  const server = createWebServer({
    host: "127.0.0.1",
    port: 0,
    allowedLogin: LOGIN,
    staticDir: tempDir(t),
    templateSiteDir: tempDir(t),
    routes: placeSettingRoutes({ placeSettings, generalDir: "General", ...(projectExists === undefined ? {} : { projectExists }) }),
    stopping: () => false,
    now: () => NOW,
    log: () => undefined,
  });
  await server.start();
  t.after(() => server.close());
  return { server, placeSettings };
}

test("GET: 行が無ければ全部 null。在れば表示名・key・更新日時（一覧に無い key は null）", async (t) => {
  const { server, placeSettings } = await setup(t);
  assert.deepEqual((await call(server, "GET", "/api/places/general/settings")).json, { place: "general", label: null, model: null, updatedAt: null });
  placeSettings.set("p:alpha", { label: "開発係", model: "sonnet" });
  placeSettings.set("p:old", { label: null, model: "gpt-1" });
  const alpha = await call(server, "GET", "/api/places/p:alpha/settings");
  assert.equal(alpha.status, 200);
  assert.deepEqual(alpha.json, { place: "p:alpha", label: "開発係", model: "sonnet", updatedAt: NOW.toISOString() });
  // エンコードした鍵も同じ行
  assert.deepEqual((await call(server, "GET", "/api/places/p%3Aalpha/settings")).json, alpha.json);
  assert.equal((await call(server, "GET", "/api/places/p:old/settings")).json.model, null);
});

test("PUT: 表示名と key を置き、同じ形で返す。前後の空白は除き、空・空白だけ・null は無し。model の null は全体の既定", async (t) => {
  const { server, placeSettings } = await setup(t);
  const put = await call(server, "PUT", "/api/places/p:alpha/settings", { label: "  開発係\n ", model: "Sonnet" });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json, { place: "p:alpha", label: "開発係", model: "sonnet", updatedAt: NOW.toISOString() });
  assert.deepEqual(placeSettings.get("p:alpha"), { place: "p:alpha", label: "開発係", model: "sonnet", updatedAt: NOW.toISOString() });
  for (const label of ["", "   ", null]) {
    const cleared = await call(server, "PUT", "/api/places/p:alpha/settings", { label, model: null });
    assert.equal(cleared.status, 200);
    assert.deepEqual(placeSettings.get("p:alpha"), { place: "p:alpha", label: null, model: null, updatedAt: NOW.toISOString() });
  }
});

test("PUT: p:<General の名前> は general の行", async (t) => {
  const { server, placeSettings } = await setup(t);
  const put = await call(server, "PUT", "/api/places/p:General/settings", { label: "雑談係", model: "haiku" });
  assert.equal(put.json.place, "general");
  assert.equal(placeSettings.get("general")?.label, "雑談係");
  assert.equal(placeSettings.get("p:General"), undefined);
});

test("PUT: 一覧に無い key・空文字は 400 invalid_model、長すぎる表示名は 400 label_too_long、形の違いは 400 bad_request。どれも書かない", async (t) => {
  const { server, placeSettings } = await setup(t);
  const path = "/api/places/general/settings";
  for (const model of ["gpt-1", "", "claude-sonnet-5-5"]) {
    assert.deepEqual(await call(server, "PUT", path, { label: null, model }), { status: 400, json: { error: "invalid_model" } });
  }
  const long = "あ".repeat(PLACE_LABEL_MAX_LENGTH + 1);
  assert.deepEqual(await call(server, "PUT", path, { label: long, model: null }), { status: 400, json: { error: "label_too_long" } });
  assert.equal((await call(server, "PUT", path, { label: "あ".repeat(PLACE_LABEL_MAX_LENGTH), model: null })).status, 200);
  placeSettings.set("general", { label: null, model: null });
  for (const body of [{ model: null }, { label: null }, { label: 1, model: null }, { label: null, model: 3 }, {}]) {
    assert.deepEqual(await call(server, "PUT", path, body), { status: 400, json: { error: "bad_request" } }, JSON.stringify(body));
  }
  assert.deepEqual(placeSettings.get("general"), { place: "general", label: null, model: null, updatedAt: NOW.toISOString() });
});

test("鍵の形が違えば 404（other・空・知らない形）。PUT は CSRF の 3 条件が要る", async (t) => {
  const { server, placeSettings } = await setup(t);
  for (const place of ["other", "p:", "p:a%2Fb", "x", "p:a%20b", "%E0%A4%A"]) {
    assert.equal((await call(server, "GET", `/api/places/${place}/settings`)).status, 404, place);
    assert.equal((await call(server, "PUT", `/api/places/${place}/settings`, { label: null, model: null })).status, 404, place);
  }
  const noHeader = await call(server, "PUT", "/api/places/general/settings", { label: "x", model: null }, { "x-self-agent": "0" });
  assert.deepEqual(noHeader, { status: 403, json: { error: "csrf" } });
  assert.equal(placeSettings.get("general"), undefined);
});

test("PUT: 無いプロジェクトの p:<名前> は 404 で行を作らない。在るプロジェクトと general は書ける", async (t) => {
  const asked: string[] = [];
  const { server, placeSettings } = await setup(t, (name) => (asked.push(name), name === "alpha"));
  assert.deepEqual(await call(server, "PUT", "/api/places/p:gone/settings", { label: "x", model: null }), { status: 404, json: { error: "not_found" } });
  assert.equal(placeSettings.get("p:gone"), undefined);
  assert.equal((await call(server, "PUT", "/api/places/p:alpha/settings", { label: "x", model: null })).status, 200);
  assert.equal((await call(server, "PUT", "/api/places/general/settings", { label: "x", model: null })).status, 200);
  assert.equal((await call(server, "PUT", "/api/places/p:General/settings", { label: "y", model: null })).status, 200);
  assert.deepEqual(asked, ["gone", "alpha"]);
});
