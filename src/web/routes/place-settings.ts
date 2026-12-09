// GET・PUT /api/places/<place>/settings（docs/plan/models.md の PR-4。#451）。場所の担当の表示名と既定のモデル（place_settings）を読み書きする。
// place は群の key と同じ形（`general` か `p:<名前>`。URL ではエンコードしてもよい）。p:<General の名前> は general と同じ行。
// PUT は無いプロジェクトの p:<名前> を 404 で断る（行を作らない）。既定のモデルは次に始めた話題だけに効く（進行中のセッションの sessions.model は変えない。プロンプトキャッシュの規則）
import { resolveModelKey } from "../../agent/models.ts";
import { normalizeTopicTitle } from "../../app/session-ops.ts";
import { GENERAL_GROUP, OTHER_GROUP, TOPIC_GROUP_PATTERN } from "../../app/topics.ts";
import { PLACE_LABEL_MAX_LENGTH, type PlaceSettingStore } from "../../store/place-settings.ts";
import type { Route, RouteResult } from "../server.ts";

export type PlaceSettingRouteDeps = {
  placeSettings: Pick<PlaceSettingStore, "get" | "set">;
  /** General のディレクトリの名前（p:<この名前> は general と同じ行）。無ければ undefined */
  generalDir: string | undefined;
  /** プロジェクトが在るか（SELF_AGENT_WORKSPACE_DIR の直下。main は cc/starter.ts の projectDir を束ねて渡す）。無ければ見ない */
  projectExists?: (name: string) => boolean;
};

/** 応答の形（GET と PUT で同じ） */
export type PlaceSettingJson = {
  place: string;
  /** 担当の表示名。無ければ null */
  label: string | null;
  /** 既定のモデルの key。無い・一覧に無い key なら null（全体の既定） */
  model: string | null;
  /** 最後に書いた時刻（ISO）。行が無ければ null */
  updatedAt: string | null;
};

const NOT_FOUND: RouteResult = { status: 404, json: { error: "not_found" } };
const BAD_REQUEST: RouteResult = { status: 400, json: { error: "bad_request" } };

/** パスの捕獲 → 行の鍵。形が合わなければ undefined（other は場所でないので受けない） */
function placeOf(raw: string | undefined, generalDir: string | undefined): string | undefined {
  let place: string;
  try {
    place = decodeURIComponent(raw ?? "");
  } catch {
    return undefined;
  }
  if (!TOPIC_GROUP_PATTERN.test(place) || place === OTHER_GROUP) return undefined;
  return generalDir !== undefined && place === `p:${generalDir}` ? GENERAL_GROUP : place;
}

function jsonOf(deps: PlaceSettingRouteDeps, place: string): PlaceSettingJson {
  const row = deps.placeSettings.get(place);
  const model = row?.model === null || row?.model === undefined ? undefined : resolveModelKey(row.model);
  return { place, label: row?.label ?? null, model: model?.key ?? null, updatedAt: row?.updatedAt ?? null };
}

export function placeSettingRoutes(deps: PlaceSettingRouteDeps): Route[] {
  const pattern = /^\/api\/places\/([^/]{1,200})\/settings$/;
  return [
    {
      method: "GET",
      pattern,
      handle: async ({ params }) => {
        const place = placeOf(params[0], deps.generalDir);
        if (place === undefined) return NOT_FOUND;
        return { status: 200, json: jsonOf(deps, place) };
      },
    },
    {
      method: "PUT",
      pattern,
      // body は { label: string | null, model: string | null }（どちらも要る。表示名の空白だけ・空は null = 無し。model の null は全体の既定）
      handle: async ({ params, body }) => {
        const place = placeOf(params[0], deps.generalDir);
        if (place === undefined) return NOT_FOUND;
        if (place !== GENERAL_GROUP && deps.projectExists !== undefined && !deps.projectExists(place.slice("p:".length))) return NOT_FOUND;
        const rawLabel = body?.label;
        const rawModel = body?.model;
        if (rawLabel !== null && typeof rawLabel !== "string") return BAD_REQUEST;
        if (rawModel !== null && typeof rawModel !== "string") return BAD_REQUEST;
        const label = rawLabel === null ? "" : normalizeTopicTitle(rawLabel);
        if ([...label].length > PLACE_LABEL_MAX_LENGTH) return { status: 400, json: { error: "label_too_long" } };
        // モデルは一覧の key だけ（空文字も知らない key として断る。POST /api/topics の model と同じ）
        const picked = rawModel === null ? undefined : resolveModelKey(rawModel);
        if (rawModel !== null && picked === undefined) return { status: 400, json: { error: "invalid_model" } };
        deps.placeSettings.set(place, { label: label === "" ? null : label, model: picked?.key ?? null });
        return { status: 200, json: jsonOf(deps, place) };
      },
    },
  ];
}
