# PersonaDelta

自托管人物画像工作台。Round 4 提供响应式工作台、两段式独立问卷、聊天破冰、观察代答、场景录入、增量画像、预测与校准。Skill 仍是占位。

## 本地运行

推荐 Node.js 24 和 npm 11。在项目根目录执行以下命令。

```sh
npm ci
cp apps/server/.env.example apps/server/.env
npm run dev:server
```

首次配置时复制模板即可。已有本地配置时跳过复制。仅运行健康检查、档案管理、校准和 Mock 测试时可留空 LLM 参数。
另开终端启动前端。

```sh
npm run dev:web
```

前端默认地址为 http://localhost:5173 。后端仅监听本机回环地址，默认端口为 3001。
运行 `curl http://127.0.0.1:3001/api/health`，数据库可读时返回 HTTP 200 和 `{"status":"ok"}`，查询失败时返回 HTTP 503。

## 工作台和手机问卷

开发服务器将 `/api` 代理到 `http://127.0.0.1:3001`。后端端口变化时，可用 `API_TARGET=http://127.0.0.1:3005 npm run dev:web`。模型设置支持测试未保存的配置，修改服务地址会清空密钥输入。Ollama 地址由后端访问。问卷始终使用服务端默认配置。

- 工作台首页为 `/`，档案页为 `/profiles/:id`，支持通过地址栏片段 `#view`、`#input`、`#lab`、`#json` 定位。待校准题目保存在数据库，尚未提交的表单内容仅保留在当前页面。
- 生产环境把 `apps/web/dist` 作为静态根目录。先将管理站点的 `/api/` 转发至管理端，其他页面路径回退到 `index.html`。仅在受保护的网络或身份认证后开放管理站点。为图片上传和模型延迟配置足够的代理请求体限制与超时。
- 访客链接默认使用当前站点地址。本机 localhost 地址不能直接在另一台手机打开。跨设备分享时，建议构建前设置 `VITE_QUIZ_ORIGIN=https://quiz.example.com`，将相同静态文件发布到独立 HTTPS 域名，路由 `/q/:shareCode` 回退到 `index.html`，仅允许静态资源和问卷页，并仅将 `/api/quiz/` 转发到 QUIZ_PORT。其他 API 一律拒绝。切勿将开发服务器直接暴露给访客。

## 检查与构建

```sh
npm run typecheck
npm test
npm run build
npm start -w apps/server
```

静态站点输出到 `apps/web/dist`，后端编译到 `apps/server/dist`。测试使用合成数据和内存数据库。

## 数据契约

- [Profile Schema](shared/schemas/profile.schema.json) 使用 JSON Schema Draft 7。修改后执行 `npm run generate` 同步 `shared/profile.d.ts`，并检查数据库的来源约束。前后端可通过 `import type { Profile } from "@personadelta/shared"` 引用。
- 缺少证据时将相应维度设为 `null`。已推导的维度必须包含置信度和至少一条证据。证据用引用标识定位，每种来源对应固定权重。锚点权重单独记录。
- [Skill](skill/persona-profiler/SKILL.md) 直接引用仓库中的契约。当前仅供查阅。
- 启动时自动在 `apps/server/data/persona.sqlite` 建表。画像存为 JSON 文档，常用字段由 SQLite 提取。服务端使用共享 Schema 校验画像，SQLite 启动时自动补齐旧库的预测详情列。

## 隐私

数据库未加密。请保护主机、数据目录与备份，勿将其放入静态站点。默认密钥放在服务端环境中，切勿使用 VITE_ 前缀。可选的 BYOK 设置以明文写入当前浏览器 localStorage，仅在可信设备使用。切回“服务端默认”并保存即可清除本机密钥。
Git 默认忽略环境文件、数据库、上传目录和 JSON 文件，仅放行指定工程文件及空值环境模板。
不要把人物资料写入放行文件、测试或文档。忽略规则无法阻止强制添加或已跟踪文件变更，提交前请检查 `git status` 和 `git diff --cached`。

## 模型配置

在 `apps/server/.env` 设置 `LLM_BASE_URL`、`LLM_MODEL` 和可选的 `LLM_API_KEY`。例如本地 Ollama 可填 `http://127.0.0.1:11434/v1` 和已安装的模型名。截图需要支持视觉输入的模型。只提供主机时自动补齐 `/v1/chat/completions`，有路径时追加 `/chat/completions`，也可直接填写完整端点。

请求头 `x-llm-model`、`x-llm-base-url`、`x-llm-api-key` 仅覆盖当次调用。指定地址后不会沿用服务器密钥，无密钥时使用占位值。请求默认启用 JSON 模式，不支持时回退为提示词约束。每次请求最多尝试三次，每次超时 60 秒。输出始终经过结构和业务校验，最终失败返回 502，不写入部分结果。

## API 快速参考

路径统一以 `/api` 开头。请求默认使用 JSON。表中的 `:id` 是人物 ID，`:predictionId` 是单题或批次中返回的预测 ID。

| 方法及路径 | 输入与结果 |
| --- | --- |
| POST /llm/test | 空对象，成功返回 `{"ok":true}` |
| POST /profiles | `{"alias":"测试对象"}`，返回初始画像 |
| GET /profiles | 返回人物摘要列表，含 blind_count 和命中率统计 |
| GET /profiles/:id | 返回画像及额外的 `stats`，导出标准画像时需移除此字段 |
| PATCH /profiles/:id | `{"alias":"新别名"}`，只允许改名 |
| DELETE /profiles/:id | 级联删除，返回 204 |
| POST /profiles/:id/ingest | `{"context_tag":"close_friend","source_type":"chat_log","text":"合成素材"}`，返回更新后画像 |
| GET /profiles/:id/predictions | 返回未校准预测，按最近生成排序 |
| POST /profiles/:id/predict | `{"question":"好友临时取消旅行时会怎么回复？","context_tag":"close_friend","axis":"communication_style"}`，仅 question 必填 |
| POST /profiles/:id/predictions/batch-test | `{"count":5}`，默认 5，允许 5 到 10，返回 predictions 数组 |
| POST /predictions/:predictionId/calibrate | `{"actual_answer":"先发短句确认","score":0.5}`，返回 profile、anchor、stats |

录入必须选择场景 `partner / close_friend / stranger / public_social / visual` 和来源 `chat_log / stealth_probe / self_quiz / observer_intake`。最高权重来源 `calibrated_truth` 仅由校准产生。可用 `image_base64` 传原始 Base64 或 data URL，也可用 multipart/form-data 的 `image` 字段传单张 PNG、JPEG 或 WebP，最大 5 MiB。可附带 text。版本冲突返回 409，请重新获取画像再录入。

预测返回 `id`、`natural_question`、`prediction`、`secondary_possibility`、`excluded`、`confidence`、`reasoning`、`contexts`、`affected_axes` 和 `insufficient_evidence`。盲测时只向答题者展示 natural_question。预测输入只包含本题参数和压缩画像，包括每个场景最近 6 条记录和最近 12 个锚点的简短摘录。服务端结合显式标签、关键词和模型分类判断盲区。缺失场景、低置信维度或证据不足均降为 low。基率和语义区分度依赖模型判断与规则过滤，未经过人群统计验证。

校准一次生效，重复提交返回 409。每个锚点权重为 1。已知维度按 1、0.5、0 分分别调整 +10、−3、−20 点，限制在 0 到 100，低于 50 进入盲区。未知维度从 20 点开始积累实测证据。此启发式置信度不等同于概率。统计实时按已校准题目的分数求均值，`total / hit_rate` 为总体，`high_confidence_total / high_confidence_hit_rate` 仅计算预测时最终为 high 的题目。无样本时均值为 null。

## 部署边界

服务默认仅供可信单用户在本机使用，未内置鉴权。BYOK 可指定模型地址，开放远程访问前请配置身份验证和出站地址限制。只接入可信服务，远程端点使用 HTTPS。
录入时原始素材会发送给选定的模型服务。应用在内存中处理图片，数据库保存抽取特征、预测和校准回答。特征过滤无法保证清除所有身份信息，模型提供方也可能留存请求。使用已获授权并预先脱敏的材料，敏感场景优先选用本地模型。

## 无聊天记录时建档

先在管理端通过 `POST /api/profiles` 创建空档案。三种模式可以混用。请提前告知参与者数据用途、模型服务和保存方式，取得授权后再录入。问卷结果仅作为待验证线索。

### A · 两段式问卷 API

1. 管理端调用 `POST /api/profiles/:id/quiz/create`，传 `{}` 或 `{"title":"周末充电小测"}`，得到 `shareCode` 和标题。分享码持有人可以答题，请私下传递。
2. 访客调用 `GET /api/quiz/:shareCode` 获取当前轮次、标题、副标题和展示题目。客户端只需渲染题干和选项，并按返回的题号提交。
3. `POST /api/quiz/:shareCode/round1` 示例为 `{"answers":{"q1":"A","q2":"B","q3":"C","q4":"A","q5":"B","q6":"D"}}`。服务端先按[种子题库](shared/prompts/seed_questions.json)从 50 分累计七轴分数，截断到 0–100，匹配规则后再请求三道追问。刷新后仍可取得同一组追问。
4. `POST /api/quiz/:shareCode/round2` 示例为 `{"answers":{"q7":"B","q8":"C","q9":"A"}}`。访客只得到 `card` 的 title、recharge、comfort。模型从正向文案中选择组合。内部分析和原始作答保存在本地 SQLite，只有管理端画像包含 quiz_summary。问卷不接收访客的模型配置，使用服务器默认模型。
5. 缺题或非法选项返回 400，已完成或越序返回 409，模型结果无法通过校验时返回 502，可重试本轮。完成状态与画像更新在同一事务提交。

**对外部署**时可设置 `QUIZ_PORT=3002` 并重启后端，使用 HTTPS 反向代理仅转发到该回环端口。该端口只挂载访客问卷 API。默认不启动此端口。访客站点需部署前端静态文件并为 /q/ 路径配置回退。不要公开管理端 PORT、数据库或题库文件，避免在访问日志中留存分享码。

### B · 自然破冰

- `POST /api/profiles/:id/probes/generate` 传 `{"count":6}`。默认 6 句，可选 5–8 句，优先覆盖盲区，返回 probes 数组。
- `POST /api/profiles/:id/probes/intake` 传 `{"question":"休息日会去哪儿？","reply":"想去河边走走。","context_tag":"close_friend"}`。场景可选，不提供时不会臆测关系场景。

### C · 观察者代答

`POST /api/profiles/:id/intake/observer` 支持 social_style、reply_rhythm、aesthetic_style、hobbies、impressions 中的至少一项，值为文本或非空文本数组。例如 `{"hobbies":["散步","看展"],"reply_rhythm":"常在午休集中回复"}`。观察者的描述不会充当本人的语言样本。

### 证据与盲区

维度冲突优先比较来源权重。实测锚点 1.0、聊天记录 0.85、自然回复 0.75、自填问卷 0.6、观察印象 0.4。模型置信度按来源折算，同级重复证据的置信度上限为该来源权重乘 100。证据引用保留，实测否定早期推断时标记待修正，不直接推断相反性格。

quiz_summary 记录最近一次自填问卷的原始偏好分数、规则提示和待核对维度。偏好分数不等于画像置信度。命中自评与行为不一致规则时，沟通和依恋维度若仅有低权重来源，置信度最多为 49。blind_spots.uncovered 补充真实文字语言指纹和深度亲密冲突处理等证据缺口。
