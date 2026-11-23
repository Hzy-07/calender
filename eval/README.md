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

## 指标口径（与申报书 20 栏一致）

漏提取 ≤10%、误添加 ≤5%、标题正确 ≥90%、开始时间正确 ≥85%。
**分开报，不报总分**——单个"总体准确率"没有信息量。
