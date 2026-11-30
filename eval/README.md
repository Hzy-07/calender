# eval/ — 事件抽取评测

三个文件构成最小可用的评测闭环：

| 文件 | 作用 |
|---|---|
| `SPEC.md` | 字段规范与判定规则（**先读这个**，标注前必须统一口径） |
| `labels_dev.csv` | 标注表：15 条种子样例 + 6 行空模板 |
| `evaluate.py` | 评测脚本，零依赖，Python 3.8+ |
| `predictions.example.csv` | 预测文件的格式示例（故意含错误，用来看指标怎么变） |

## 三条命令

```bash
# 1) 自检：用 gold 生成"完美预测"，确认标注表没写错
python eval/evaluate.py --labels eval/labels_dev.csv --from-gold

# 2) 看指标怎么动：拿示例预测（含 1 条漏提取、2 条误添加、1 处时间错位）
python eval/evaluate.py --labels eval/labels_dev.csv --pred eval/predictions.example.csv

# 3) 正式评测
python eval/evaluate.py --labels eval/labels_test.csv --pred eval/predictions.csv --out eval/runs/20261201/report.md
```

第 2 条的预期结果：召回 91.7%、精确 84.6%、误添加 15.4%、时间错位 1 条、澄清误建 1/2。
数字对得上，说明脚本工作正常。

## 预测文件怎么来

**App 里点「导出评测 CSV」**（表格工具栏，`.ics` 导出右边）：

- 「本次解析」导出当前表格；「本会话全部」把整段对话里每次解析按顺序编号导出，一次喂完 15 个样本只用点一次；
- 编号预填 `S0001`，导出后自动 +1，连着跑样本不用每次手改；编号必须和 `labels_*.csv` 里的 `sample_id` 对齐；
- 时间按事件自己的时区写成标注口径，导出的是模型抽出的**全部事件**，不看勾选状态（查重是后处理，算进指标会让数字虚高）。

导出的文件直接对拍：

```bash
python eval/evaluate.py --labels eval/labels_dev.csv --pred ~/Downloads/S0001-S0015.csv
```

手工整理也支持，一行一条**预测事件**，列固定为：

```csv
sample_id,title,start,end,all_day,location
S0001,高等数学,2026-12-03 08:00,2026-12-03 09:40,0,博学楼301
```

- `start/end`：`YYYY-MM-DD HH:MM`；全天事件写 `YYYY-MM-DD`；无结束时间留空；
- 也支持 JSON（`--pred xxx.json`），直接吃 App 里 `ParsedEvent` 的字段名 `startAt/endAt/allDay`（ISO 8601 带偏移也行，脚本只取墙钟时间）。

## 现在缺什么

- **真实样本**：`origin` 列全是 `synthetic`，需要补手机截图、群聊转发、邮件正文的真实材料，目标 60 条起；
- **保留测试集**：`labels_test.csv` 还没建，按来源和同一事件分组切 30%；
- **基线数字**：导出按钮有了，但还没拿真模型跑过一批，报告里目前没有可引用的基线。

## 基线结果（2026-11-30）

模型 `deepseek-chat`，15 条 dev 样本一次跑完，报告在 `eval/runs/20261130/report.md`：

| 指标 | 结果 | 目标 |
|---|---|---|
| 召回率 | 91.7% | — |
| 精确率 | 91.7% | — |
| 误添加率 | 0.0% | ≤5% |
| 漏提取率 | 8.3% | ≤10% |
| **标题正确率** | **45.5%** | ≥90% |
| 开始时间正确率 | 90.9% | ≥85% |
| 时间错位 | 1 条 | — |
| 澄清样本误建 | 0/2 | 观察项 |

结论：召回、误添加、时间三项已达标，**标题是明显短板**。

### 标题规则迭代（同日）

在系统提示词里补了「标题逐字取主体、去外壳、不加括号、不缩写、不省略限定词」后复跑
（`predictions-titles.csv` / `report-titles.md`）：

| 指标 | 迭代前 | 迭代后 | 目标 |
|---|---|---|---|
| 标题正确率 | 45.5% | **81.8%** | ≥90% |
| 其他指标 | 不变 | 不变 | — |

剩下的 3 条差异**不是模型的问题，是标注与原文不一致**：

| 样本 | 原文 | gold | 模型输出 |
|---|---|---|---|
| S0004 | 「第三次作业周五23:59截止」 | 数据结构第三次作业 | 第三次作业 |
| S0008 | 「到行政楼302参加面试」 | 实习面试 | 面试 |
| S0013 | 「高数调课通知」 | 高等数学 | 高数 |

gold 里出现了原文没有的信息（「数据结构」「实习」）或做了词形归一（「高数」→「高等数学」）。
按 SPEC「标题取原文主体」的口径，这三条 gold 需要修正，否则 90% 的目标在现有标注上不可达。


复跑（不需要浏览器）：

```bash
set DEEPSEEK_API_KEY=sk-...
npx tsx eval/run-baseline.ts --labels eval/labels_dev.csv --out eval/runs/20261130/predictions.csv
python eval/evaluate.py --labels eval/labels_dev.csv --pred eval/runs/20261130/predictions.csv
```

## 指标口径（与申报书 20 栏一致）

漏提取 ≤10%、误添加 ≤5%、标题正确 ≥90%、开始时间正确 ≥85%。
**分开报，不报总分**——单个"总体准确率"没有信息量。
