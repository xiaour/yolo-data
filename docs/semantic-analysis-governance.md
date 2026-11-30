# 指标语义、证据与分析发布

## 运行原则

正式指标定义、数据集字段定义和用户个人偏好是不同层级。平台先把语义编译成查询契约，再执行权限限制、查询、计算和结果对账。模型负责拆解问题和解释，不能通过修改聚合、输出别名或补一段口径说明绕过执行规则。

用户过滤与每条权限限制以 AND 连接，不能相互覆盖。列权限沿 sourceField / sourceFields 传播。DATETIME/TIMESTAMP 的日期区间使用结束日次日零点的排他边界。TopN 占比先在完整范围计算分母，再排序截取；超出可读取上限会阻断，不把局部结果当作总体。

平均值、比率、去重计数、MIN/MAX 等不自动跨组求和或平均。需要整体值时，应回到指标定义取得整体分子分母或重新聚合。缺失数值不作为零处理。

## 登记正式指标

管理员通过现有本地指标保存接口 POST /api/local-indicators 或 PUT /api/local-indicators/:indicatorId 写入 raw.semanticDefinition。旧记录保留，不会在启动时自动改写。

示例仅说明结构，datasetId、字段、粒度和口径必须替换为真实业务定义：

```json
{
  "name": "含税销售额",
  "bizName": "taxed_sales",
  "businessCaliber": "排除作废订单的含税销售额",
  "raw": {
    "semanticDefinition": {
      "datasetId": 1,
      "aliases": ["业绩", "收入"],
      "grain": ["order_line_id"],
      "timeField": "sales_time",
      "allowedDimensions": ["province", "business_type"],
      "metrics": [
        {"field": "taxed_amount", "aggregator": "SUM", "additive": true, "unit": "元"}
      ],
      "fixedFilters": [
        {"field": "order_status", "operator": "!=", "value": "VOID"}
      ]
    }
  }
}
```

派生指标在 metrics 中登记基础度量，并用 formula 声明表达式树。例如毛利率使用已聚合的毛利额除以销售额，不能平均明细毛利率：

```json
{
  "metrics": [
    {"field": "gross_profit", "aggregator": "SUM", "unit": "元"},
    {"field": "sales_amount", "aggregator": "SUM", "unit": "元"}
  ],
  "outputFormat": "PERCENT",
  "formula": {
    "op": "DIVIDE",
    "left": {"field": "gross_profit", "aggregator": "SUM"},
    "right": {"field": "sales_amount", "aggregator": "SUM"}
  }
}
```

公式支持 ADD、SUBTRACT、MULTIPLY、DIVIDE。固定过滤、允许维度和时间字段进入执行约束。不同定义引用同一字段且不能唯一裁决时阻断，不静默选择。正式指标内容产生稳定版本哈希，指标 ID、版本、字段及聚合进入 semanticBinding，随契约、查询指纹和工作区快照保存。执行前检查语义及权限是否变化；发生变化需要重新编译或发起查询。

没有 semanticDefinition 的旧指标仅作为描述性目录；数据集字段仍可按已登记聚合查询，标记为 DATASET_DEFINED，不自动宣称正式认证。完成迁移的主题可以设置：

```json
{"semanticPolicy":{"policies":{"requireGovernedMetrics":true}}}
```

此时未绑定正式指标的查询会被拒绝。默认保留旧数据集查询能力，避免把尚未建设的目录误当成已治理指标。当前正式定义通过保存接口登记；页面尚无专门的公式治理编辑器。

grain 是业务负责人声明的行粒度。代码不通过字段名证明主键唯一、连接不膨胀或财务对账正确；投产前仍需在真实数据上核验粒度、空值、去重规则和公式，与独立记录对账。

## 分析取证与报告

简单问数直接使用确定性查询结果。复杂分析可以逐步补充查询，每个查询都经过完整契约和权限校验。首次查询后，后续契约必须提供 evidencePurpose，以及指向本轮已执行契约的 parentContractId。每轮最多六个不同查询契约。原始查询工具不能绕过该入口。

每份快照保持独立，analysisRun 保存目的、契约、语义版本、查询指纹、数据哈希和读取时间。不同数据库请求不保证同一数据库快照时点；目前记录明确标记 READ_AT_DIFFERENT_TIMES，不能当作数据库级一致性事务。

正式报告需要 output/analysis.json，并提供 bindings 为每个非空数值绑定来源。来源必须是本轮已执行查询、同一账号和会话的快照，不能引用自生成报告来证明自身。

```json
{
  "target": "totals.current",
  "expression": {
    "op": "SOURCE",
    "artifactId": "工具返回的查询产物ID",
    "dataHash": "工具返回的数据哈希",
    "field": "sales_amount",
    "aggregation": "SUM",
    "filters": [{"field": "province", "operator": "=", "value": "浙江省"}]
  }
}
```

SOURCE 支持唯一单元格 VALUE、可加字段 SUM、MIN/MAX、COUNT 和 COUNT_DISTINCT。派生值支持 ADD/SUBTRACT/MULTIPLY/DIVIDE、ABS 及嵌套表达式，不能写常量绕过来源。base/current 仅允许 VALUE 或可加指标 SUM，其他统计必须先查询，不能在报告里另造一套指标公式。逐行变化及增长率还有独立一致性检查。

平台重新计算 bindings、核对数值及分组，不以文件成功生成或模型自报 verified 作为通过依据。无法表达或证据不足的计算会被阻断，需要补充取数或建设可执行公式。

最终发布的数值观察由平台重建；原因、机会和行动属于待验证假设，不因引用了某一行就变成已证实的因果。输出精确数字有据不代表因果已经得到识别。

分析代码的原始输出先标为 PENDING，不进入用户可读下载列表。验证失败的文件隔离；验证成功后仅发布规范化 JSON 和 Markdown 报告。任意模型生成的 XLSX/其他附件不会随报告自动获得通过认证的资格。需要表格时可导出平台查询快照，或新增对应文件的逐单元格验证器。

结果验证或数值反思失败会阻断正式答案；重规划有上限，耗尽后报告失败，不把错误结果附带警告当作成功。用户回答流在结果验证与反思后才开始，执行过程仍正常展示。

## 用户记忆

自动提炼的业务知识、术语、时间范围和口径进入 REVIEW_REQUIRED，不能直接合并为默认规则。用户在记忆页查看全文并点击“确认口径”后，记录转为人工确认、待合并。普通展示偏好可自动合并。明确要求“记住”的个人定义仍记录为显式来源。

仓库内归因 Skill 的示例也已更新为来源绑定协议。如果数据库中已经导入过旧版 Skill，应在 Skill 管理中主动同步；启动保持“仅补缺失配置”，不会覆盖管理员已经维护的内容。

历史待合并的自动口径在整理时转回待确认，既有已合并文档保留以免覆盖用户内容。历史文档需要人工检查；不会自动重写或假装已经验证。个人记忆不能覆盖正式指标定义或权限。

## 回归验证

```bash
node --test tests/semanticGovernance.test.js tests/semanticGovernance.integration.test.js
npm test
npm run eval
```

专门回归覆盖范围交集、列别名、日期末日、TopN 分母、聚合约束、语义失效、报告数值及来源、文件隔离、记忆确认和反思。集成测试使用独立临时数据库，执行真实生成 SQL，不接触部署中的业务库。
