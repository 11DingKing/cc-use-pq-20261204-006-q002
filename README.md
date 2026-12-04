# 多语种研究资料发布台账

资料中心可以登记原始资料与派生关系、审核限定用途的发布单，以及在上游授权撤回后跟进实际领取者的处置。台账只保存合成资料的标识、摘要和办理记录。工具在受信工作站上使用，由工作站限制数据库、输入材料和归档文件的访问。命令中的人员代号来自本地受信名册，调用者负责确认当事人的身份。

## 运行

使用 Node.js 22.23.4 自带的 SQLite 支持。项目无需第三方包。

```sh
node bin/archive.mjs --help
npm run acceptance
npm run acceptance:combos
npm test
npm run build
```

验收脚本通过 CLI 在临时数据库中走一次授权、领取、撤回、处置与复核。示例中的全部资料均为合成数据。`npm run acceptance:combos` 用一套全新的合成线索，跨多张发布单重现受限组合的登记、挡领、独立特批、特批过期、旧发布撤回与审计回放。

## 日常办理

1. 用 `init` 导入名册。名册包含资料集、可用语种、各语种的最低独立来源数和人员职责。操作需指定账本、人员、UTC 时间、请求号及 JSON 文件。单独的 `-` 表示从标准输入读取 JSON。
2. 编辑人员用 `submit` 登记 `node`。原始资料没有父项，译文和对齐结果引用已登记的父项。派生资料共享同一原始来源时，在语种覆盖中只计一次。
3. 权限管理员用 `grant` 授权原始资料。每份授权记录用途、接收方、起止时间及是否允许派生使用。发布期内，每位接收方对全部相关原始资料都需要有效授权。
4. 编辑人员通过 `preview` 查询拟发布资料的资格，然后以 `propose-release` 固定发布范围和授权依据。独立审核员提交 `approve-release` 时需提交原发布单的 `seal`。编辑在起效后办理 `publish-release`。接收方提交 `collect` 后可用 `packet` 查询自己的清单摘要。
5. 管理员可撤回授权、隔离上游资料或撤回发布。到期清理由 `process-expired` 分批办理。停用通知只发给已领取者。接收方提交 `ack-stop`，审核员以 `review-stop` 独立处理。退回后可用 `resubmit-stop` 提交新证据，已有回证和决定按办理顺序保留。
6. 资料管理人（`steward`，`curator` 亦可）用 `register-combo-rule` 登记经确认的受限组合：`clues` 列出同一保护范围的原始来源线索（必须是本资料集已登记的 `source`），`parts` 列出合起来构成禁发组合的各个部分（每部分是若干线索，通常一条线索一个部分），并附 `name` 与 `note`。规则带 `seal`。领取（`collect`）在既有授权与发布资格检查之后追加组合判断：线索一律沿已确认的原始来源关系辨认，译文、转写、摘要、对齐件或同一线索的另行登记都归一到原始来源，不会被当成无关部分；已见线索只来自该接收方自己的实际领取记录（`deliveries`），跨用途、跨旧发布一并计算，其他接收方的领取不计入，已批准或已发布但无人领取的单不产生已见线索。接收方一旦在某次领取后凑齐全部部分且没有有效特批，`collect` 以 `combo_restricted` 拒绝，提示只要求联系资料管理员，不含任何规则或线索信息。
7. 确有组合使用需要时，独立审核员用 `approve-combo` 办理特批：提交规则 `id`、规则 `seal`、接收方 `recipient`、前瞻的 `starts`/`ends`（最长 180 日）与 `note`；办理人须有该资料集的 `reviewer` 角色且不得是规则登记人。特批只在其窗口、接收人与所绑定规则组合内放开组合闸门，不替代 `grant` 等任何单独授权——授权不足时领取仍按原错误拒绝。特批过期后组合判断自动恢复拦截；旧发布或旧授权被撤回只会停止继续交付，已经实际披露的线索仍留在该接收方的已见集合中参与下一次判断。每次成功领取都会在领取记录上保存 `combo` 依据（`clear` 或 `waived` 及所用特批），并随流水答案留痕。

查询文件使用 `{ "view": "...", "args": { ... } }`。接收方可通过 `notice-inbox` 查看自己的待办，审核台账的人员可以查询 `pending-stops` 和 `receipt-matrix`。有权限的人员可以按发布单与接收方查询 `resolution-history`。带分页的查询可接收 `limit` 和 `after`，从返回的 `next` 继续。受限组合另有三个查询：审计人员用 `combo-rules`（按资料集列规则摘要）与 `combo-evidence`（按规则列出每位接收方每个部分的实际领取来源、时间、撤回标记、各特批窗口状态及当时 `incomplete`/`restricted`/`waived` 结论，可带 `recipient` 与分页）核对准许或拒绝的依据；`curator`/`steward`/`auditor` 可用 `combo-check` 对指定发布单与接收方预判下一次领取的组合结论。各项输入示例见 `examples/scenario.mjs`、`examples/acceptance.mjs`、`examples/combo-scenario.mjs` 与 `examples/combo-acceptance.mjs`。

## 受限组合办理示例

规则与特批都走通用 `submit`（材料 JSON 经文件或 `-` 标准输入），请求号即规则/特批的台账标识：

```json
{
  "kind": "register-combo-rule",
  "collection": "crossmatch",
  "name": "南北线索同源配对",
  "clues": ["clue-north", "clue-south"],
  "parts": [["clue-north"], ["clue-south"]],
  "note": "两条原始线索合起来可交叉识别同一批材料"
}
```

`clues` 是同一保护范围的原始来源；`parts` 是禁发组合的互补部分，每部分引用 `clues` 内的线索。登记返回 `seal`，特批必须原样带回：

```json
{
  "kind": "approve-combo",
  "rule": "rule-pair",
  "seal": "<register-combo-rule 返回的 seal>",
  "recipient": "lin",
  "starts": "2026-12-04T04:22:00.000Z",
  "ends": "2026-12-04T04:40:00.000Z",
  "note": "独立审核员特批的明确组合使用"
}
```

领取仍是 `{ "kind": "collect", "release": "<发布单>" }`：凑齐组合且无有效特批时返回 `{"code":"combo_restricted","message":"该领取会凑齐受保护的交叉识别组合；请联系资料管理员办理组合特批，未获有效特批前不能领取"}`（退出码 1），提示不包含规则、线索或其他接收方信息。审计核对使用 `{"view":"combo-evidence","args":{"rule":"rule-pair","recipient":"lin"}}`，或在 `as-known` 中按日志位置回放同一查询。完整跨发布结果由 `npm run acceptance:combos` 重现。

## 核验与恢复

- `verify-packet` 对照已发放记录核验持有的清单，分别报告原发放来源和现行资格。撤回后原清单仍有可验证的发放记录。
- `as-known` 允许全局审计人员按日志位置查询当时可知的状态，以调查授权和审核决定。
- `audit` 重放日志并核对派生状态。若原日志可核验，`rebuild` 可重建派生状态。审计人员也可以用 `verify-state` 检查来源、发布范围、回证关系，以及组合规则摘要、特批独立性与窗口、领取记录上的特批依据是否成立。
- `export` 导出日志前缀。独立保存 `audit` 提供的检查点位置和哈希，再将其整理成只含 `position` 与 `head` 的 JSON 文件。`restore` 用该文件核验归档并恢复到空台账。怀疑原日志损坏时，应使用此前独立留存的检查点与归档。
- 同一人员可用原请求号和原 JSON 重试既有办理。错误在标准错误流返回 JSON，业务拒绝退出码为 1，审计发现派生状态异常时相应检查退出码为 2。
