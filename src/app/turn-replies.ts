// ターンの終わり方ごとの返信の文。handler.ts と limit-retry.ts の両方が使うので、循環 import にならないようここに置く（handler.ts からも export する）

export const FAILURE_REPLY = "処理に失敗しました。時間をおいてもう一度送ってください。";
/** [中断] で止めたターンの返信 */
export const ABORTED_REPLY = "中断しました。続けるときは発言してください";
export const EMPTY_REPLY = "（返答が空でした）";
