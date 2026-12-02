// GET /api/models（web/routes/models.ts。#451 の PR-3 のサーバー側）。一時 SQLite の place_settings・実際の createWebServer
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { PlaceSettingStore } from "../src/store/place-settings.ts";
import { modelRoutes } from "../src/web/routes/models.ts";
import { createWebServer, type WebServer } from "../src/web/server.ts";
import { tempDb, tempDir } from "./helpers/db.ts";

const LOGIN = "owner@example.com";
const NOW = new Date("2026-12-02T05:00:00.000Z");

type Response = { status: number; json: Record<string, unknown> };

function get(server: WebServer, path: string, login: string | null = LOGIN): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: server.address()!.port,
        method: "GET",
        path,
        headers: login === null ? {} : { "tailscale-user-login": login },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function setup(t: TestContext, model = "claude-opus-5-5"): Promise<{ server: WebServer; placeSettings: PlaceSettingStore }> {
  const placeSettings = new PlaceSettingStore(tempDb(t), () => NOW);
  const server = createWebServer({
    host: "127.0.0.1",
    port: 0,
    allowedLogin: LOGIN,
    staticDir: tempDir(t),
    templateSiteDir: tempDir(t),
    routes: modelRoutes({ cfg: { model }, placeSettings }),
    stopping: () => false,
    now: () => NOW,
    log: () => undefined,
  });
  await server.start();
  t.after(() => server.close());
  return { server, placeSettings };
}

test("GET /api/models: 一覧の順に key・label・engine、全体の既定の字、場所の既定は無し", async (t) => {
  const { server } = await setup(t);
  const res = await get(server, "/api/models");
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, {
    models: [
      { key: "opus", label: "Opus 5.5", engine: "claude" },
      { key: "sonnet", label: "Sonnet 5.5", engine: "claude" },
      { key: "haiku", label: "Haiku 4.5", engine: "claude" },
    ],
    defaultLabel: "Opus 5.5",
    places: {},
  });
});

test("GET /api/models: 一覧に無い全体の既定は ID のまま", async (t) => {
  const { server } = await setup(t, "claude-x-9");
  const res = await get(server, "/api/models");
  assert.equal(res.json.defaultLabel, "claude-x-9");
});

test("GET /api/models: 場所の既定は一覧の key の物だけ（大文字は key に直す・知らない key と model 無しは出さない）", async (t) => {
  const { server, placeSettings } = await setup(t);
  placeSettings.set("general", { label: null, model: "sonnet" });
  placeSettings.set("p:kakeibo", { label: "家計簿", model: "HAIKU" });
  placeSettings.set("p:old", { label: null, model: "gpt-1" });
  placeSettings.set("p:named", { label: "名前だけ", model: null });
  const res = await get(server, "/api/models");
  assert.deepEqual(res.json.places, { general: "sonnet", "p:kakeibo": "haiku" });
});

test("GET /api/models: 認証が無ければ 401", async (t) => {
  const { server } = await setup(t);
  const res = await get(server, "/api/models", null);
  assert.equal(res.status, 401);
});
