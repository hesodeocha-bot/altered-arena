# 出力JSONフォーマット（v2.0 超軽量差分スキーマ）

試合の開始から決着までを1つの完全なJSON（jsonコードブロック）で出力すること。
- `dbVersion` には現在DBのバージョン番号（例：`"2.0.0"`）を記録する。
- `skillDict` / `stateDict` はビューアーが `db/` から直接読むため**出力不要**。
- `arena.baseMap` は8×8の初期地形のみ8行配列で1回出力。
- `turns[i].destroyed` はそのターンに破壊された座標のみ。
- `turns[i].overlays` はそのターン開始時に盤面上に存在する一時地形（`!!`・`@@`）をすべて出力（空の時は `{}`）。
- `turns[i].order` はID配列（補正で基礎戦術と異なる場合のみ `{ "id": "A-1", "tactics": 73 }`）。
- `turns[i].moves` は移動したユニットのみ `{ "id": "A-1", "path": ["A4", "B4"] }`。
- `turns[i].stats` は第1ターンは全6体、第2ターン以降は変化したユニットの変化項目のみ記述（脱落時は `{ "id": "B-1", "down": true }`）。
- `events[].pr` は差分配列 `["A-1", -23]`（複数同時時は `[["A-1", -20], ["B-2", -30]]`）。必ずPR0到達まで厳密に検算する。
- `events[].text` は「1行目：主体行動名」「判定行：主導/受動を各1行（`呼称 判定種別【数値】 ｜ 適用スキル・タグ`）」「最終行：確定結果のみ（`【】`や`vs`不可）」で統一。
- `quotes` は `{ "pre": ["呼称「…」"], "post": ["呼称「…」"] }` の前後分割形式。
- `plan`（方針）は該当キャラの口調・一人称を踏襲した行動前のモノローグ。
- `commentary`・`result.summary` は星励演武の公式女性実況アナウンサーによる「」囲みの熱量あるセリフ（140～220文字目安）。

## 構造テンプレート
```json
{
  "date": "20260416",
  "dbVersion": "2.0.0",
  "arena": {
    "id": "old_city",
    "name": "旧市街",
    "tags": ["outdoor", "closed", "many_obstacles", "high_elevation", "destructible"],
    "effects": "タグ効果の簡潔な要約",
    "baseMap": ["1: ..,..,##,..,^^,..,..,..", "..."]
  },
  "teamA": {
    "name": "スクワッドA名",
    "roster": [
      { "id": "A-1", "charId": "alonzo", "name": "アロンゾ・クサナギ", "callName": "アロンゾ", "pr": 150, "pf": 100, "feeler": 5, "stats": "格84 射32 機72 感62 戦68", "gear": "バイソン, ノヴァ", "skills": "超硬プロテクション, 逆境燃焼, 勝利の執念, 弁舌, パワースロー" }
    ]
  },
  "teamB": { "name": "スクワッドB名", "roster": [] },
  "turns": [
    {
      "turn": 1,
      "env": "快晴 / ギミックなし",
      "order": ["B-2", "A-1"],
      "overlays": {},
      "moves": [{ "id": "B-2", "path": ["H4", "G4"] }],
      "stats": [{ "id": "A-1", "pos": "A4", "pr": 150, "pf": 100, "equipped": "バイソン", "stored": ["ノヴァ"] }],
      "logs": [
        {
          "actor": "B-2",
          "plan": "キャラ本人の口調での行動前思考",
          "prep": "ゴースト展開",
          "quotes": { "pre": ["呼称「…」"], "post": ["呼称「…」"] },
          "events": [
            { "type": "move", "text": "[H4(平地) → G4(平地)]" },
            { "type": "hit", "text": "武器名（スキル名）\n呼称 命中【90】 ｜ 適用スキル\n呼称 回避【72】\nPR -25ダメージ", "pf": "PF -12", "pr": ["A-1", -25] }
          ]
        }
      ],
      "endPhase": {
        "gimmick": "ギミック結果（該当なし時は省略）",
        "gimmickFailed": [],
        "pfRecovery": [{ "id": "A-1", "gain": 15, "after": 85 }]
      },
      "commentary": "「実況セリフ」"
    }
  ],
  "result": {
    "winner": "勝利スクワッド名",
    "endTurn": "第Nターン決着",
    "voice": "MATCH DECIDED. WINNER, スクワッド名!",
    "survivors": ["[A-1] 選手名（残PR 120/150 / PF 80/100）"],
    "fallen": ["[B-1] 選手名（第Nターン / 撃破：A-1 選手名）"],
    "comments": [{ "id": "A-1", "name": "呼称", "side": "A", "text": "試合後コメント" }],
    "summary": "「総評・MVP実況セリフ」"
  }
}
