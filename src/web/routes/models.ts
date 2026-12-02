// GET /api/models（docs/plan/models.md の PR-3 のサーバー側。docs/plan/web-ui-home.md §4.8 の V4。#451）。話題を始めるときに選べるモデルの一覧
// （agent/models.ts の一覧の順）・全体の既定の画面の字・場所の既定（place_settings）を返す。読むだけ。POST /api/topics の model には一覧の key を渡す。
// 行の engine は今は claude だけ（#530 の AG7 が同じ口に Antigravity の行を足す）
import { labelOf, MODEL_CHOICES, resolveModelKey } from "../../agent/models.ts";
import type { Config } from "../../config.ts";
import type { PlaceSettingStore } from "../../store/place-settings.ts";
import type { Route } from "../server.ts";

export type ModelRouteDeps = {
  cfg: Pick<Config, "model">;
  placeSettings: Pick<PlaceSettingStore, "list">;
};

/** 一覧の 1 行 */
export type ModelRow = {
  /** POST /api/topics の model に渡す key */
  key: string;
  /** 画面の字 */
  label: string;
  /** どの仕組みで動くか（AG7 で "antigravity" が増える） */
  engine: "claude";
};

export type ModelsResponse = {
  models: ModelRow[];
  /** 全体の既定（SELF_AGENT_MODEL）の画面の字。一覧に無い ID なら ID のまま */
  defaultLabel: string;
  /** 場所（群の key と同じ `general` か `p:<名前>`）→ 既定のモデルの key。一覧の key が置かれた場所だけ（無い場所は全体の既定） */
  places: Record<string, string>;
};

export function modelRoutes(deps: ModelRouteDeps): Route[] {
  return [
    {
      method: "GET",
      pattern: /^\/api\/models$/,
      handle: async () => {
        const places: Record<string, string> = {};
        for (const setting of deps.placeSettings.list()) {
          const picked = setting.model === null ? undefined : resolveModelKey(setting.model);
          if (picked !== undefined) places[setting.place] = picked.key;
        }
        const json: ModelsResponse = {
          models: MODEL_CHOICES.map((choice) => ({ key: choice.key, label: choice.label, engine: "claude" })),
          defaultLabel: labelOf(deps.cfg.model),
          places,
        };
        return { status: 200, json };
      },
    },
  ];
}
