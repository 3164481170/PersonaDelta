# 识微 · PersonaDelta

自托管的跨场景行为建模工具。把获得授权的对话、截图或问卷回答提炼成结构化特征，比较同一个人在不同关系场景中的行为差值。没有聊天记录时，可以从两轮问卷、日常破冰问题或观察印象开始。

**先写下预测，再用真实回答校准。** 每道题同时给出次优可能和排除项，避免用谁都适用的巴纳姆式描述代替可证伪判断。已验证的事实优先于自评和印象。分数反映当前样本上的预测表现，不构成心理诊断。

## 仓库结构

```text
apps/server/                Express、better-sqlite3、模型客户端和业务 API
  src/mcp/                  共享工具、规则资源和两种 MCP 传输
  data/personadelta.db       运行时数据库，首次启动自动创建，Git 忽略
  test/                     单元测试、模拟模型及 CLI 跨端测试
apps/web/                   React、Vite、Tailwind 工作台和访客问卷
shared/
  schemas/                  Profile JSON Schema，唯一维护源
  prompts/                  六道冷启动种子题和本地判定规则
  profile.d.ts              由 Schema 生成的共享类型
scripts/schema.mjs          校验及同步 Skill Schema 副本
skill/persona-profiler/
  SKILL.md                  Agent 五个标准动作及护栏
  references/               反巴纳姆出题和校准规则
  schemas/                  与 Web 逐字节一致的画像契约
  scripts/profile_store.py  Python 标准库 CLI
```

## Docker Compose 自托管上线指南

准备 Linux、Docker Engine 和 Compose v2.24+。Nginx 是唯一发布端口的服务，通过内部网络访问 `app:3001`。Express 托管 React 静态文件和 SPA 页面，同时提供 API 与 MCP。SQLite 使用本机磁盘和单个应用实例，避免将 WAL 数据库放到网络文件系统。

> **公网必须使用 HTTPS，为 ADMIN_TOKEN 和 MCP_TOKEN 分别设置强随机口令。** 容器缺少任一口令时拒绝启动。默认 HTTP 仅用于本地验证、首次签证或受保护的上游代理。不要在明文网络发送口令、档案或问卷。这里按指定版本使用 Node 20 和 Nginx 1.27，长期公网运行前请评估其支持周期和安全更新。

### 1. 准备配置

在仓库根目录执行。已有本地档案时，启动前先看第 4 节的迁移步骤。根目录 `.env` 供 Compose 使用，源码开发读取 `apps/server/.env`。

```sh
umask 077
cp -n .env.example .env
chmod 600 .env
openssl rand -hex 32
openssl rand -hex 32
mkdir -p data backups deploy/certs
mkdir -p deploy/webroot/.well-known/acme-challenge
chmod 755 deploy/webroot deploy/webroot/.well-known deploy/webroot/.well-known/acme-challenge
```

将生成的两个随机值分别填入根目录 `.env`。不要把实际值写入示例文件、命令历史、截图或工单。

| 字段 | 配置方法 |
| --- | --- |
| `ADMIN_TOKEN`、`MCP_TOKEN` | 各用一个独立的 64 位十六进制随机值，分别保护工作台和 MCP |
| `LLM_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY` | 填写容器可达的 OpenAI 兼容地址、模型名和密钥。无密钥本地模型可留空 Key。访客问卷和 MCP 使用服务端配置 |
| `DB_PATH` | 保持 `/app/data/personadelta.db`，对应宿主机 `./data/personadelta.db` |
| `HTTP_PORT`、`HTTPS_PORT` | 默认 80、443。已有宿主机反代时按第 3 节绑定回环地址 |
| `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY` | 可选出站代理。将内网模型地址加入逗号分隔的 NO_PROXY。容器内的 127.0.0.1 指向容器自身 |
| `MCP_ALLOWED_ORIGINS` | 按需填写允许的浏览器来源，含协议和非默认端口，例如 `https://admin.example.com` |

仅使用项目专属数据目录。启动脚本将挂载目录和默认数据库文件的所有权交给 node 用户，随后降权运行。Compose 插值优先使用同名宿主环境变量，请核对代理、口令和端口。使用 `config -q` 校验，避免在日志中显示展开后的秘密。

### 2. 启动与更新

```sh
docker compose config -q
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1/api/health
```

应用健康后才会启动 Nginx。正常返回 `{"status":"ok"}`，自定义端口时修改 curl 地址。排错可在受信终端运行 `docker compose logs --tail=50 app nginx`。首次签证前限制公网对 HTTP 的访问，仅对外开放 ACME 验证路径。

更新前保留快照。下方命令用于默认模式。独立 HTTPS 模式需在后续启停和更新时继续使用第 3 节的两份 Compose 文件。

```sh
./scripts/backup_db.sh
git pull --ff-only
docker compose up -d --build
docker compose ps
```

用 `docker compose down` 停止服务。收到 SIGTERM 或 SIGINT 后，应用停止接收新连接，关闭 MCP 流，等待在途请求结束，再执行 WAL 检查点并关闭数据库。Compose 留出 200 秒退出时间。

### 3. 域名与 HTTPS

**方案 A · 独立 Nginx 容器与 Let's Encrypt**

域名解析到服务器，公网 80 和 443 可达。先按第 2 节启动 HTTP 站点。默认站点与 Certbot 共享 `deploy/webroot`。替换域名与邮箱，在同一终端签发证书并生成 HTTPS 配置。

```sh
DOMAIN=persona.example.com
EMAIL=admin@example.com
docker compose -f docker-compose.yml -f docker-compose.https.yml run --rm certbot \
  certonly --webroot -w /var/www/certbot --cert-name "$DOMAIN" -d "$DOMAIN" \
  --email "$EMAIL" --agree-tos --non-interactive
sed "s/YOUR_DOMAIN/$DOMAIN/g" deploy/nginx/https.conf.template > deploy/nginx/https.conf
docker compose -f docker-compose.yml -f docker-compose.https.yml config -q
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.https.yml exec -T nginx nginx -t
curl -fsS "https://$DOMAIN/api/health"
```

证书目录整体挂载，保留 `live/` 指向 `archive/` 的相对链接。HTTP 仅保留 ACME 验证路径，其他请求跳转 HTTPS。以下续期命令建议在宿主机定时任务中每天从仓库根目录运行一次，首次可在 renew 后加 `--dry-run` 演练。

```sh
docker compose -f docker-compose.yml -f docker-compose.https.yml run --rm certbot renew --webroot -w /var/www/certbot --quiet &&
docker compose -f docker-compose.yml -f docker-compose.https.yml exec -T nginx nginx -s reload
```

**方案 B · 宿主机已有 Nginx 或其他反代**

在根目录 `.env` 设置 `HTTP_PORT=127.0.0.1:18080`、`HTTPS_PORT=127.0.0.1:18443`，仅使用默认 Compose 文件。证书交由外层代理管理。将下方配置加入宿主 Nginx 的 HTTPS server 块，避免外层代理限制上传或缓冲 MCP 流。

```nginx
client_max_body_size 25M;
proxy_http_version 1.1;
proxy_set_header Host $http_host;
proxy_set_header Connection "";
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_request_buffering off;
proxy_read_timeout 180s;
location = /mcp {
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 3600s;
    proxy_pass http://127.0.0.1:18080;
}
location / {
    proxy_pass http://127.0.0.1:18080;
}
```

浏览器调用 MCP 时，将外部 HTTPS 来源加入 `MCP_ALLOWED_ORIGINS`。保留 Authorization 和 MCP 会话头，关闭敏感路径访问日志，限制口令尝试和问卷提交频率。

### 4. 迁移、备份与恢复

新版源码默认库为 `apps/server/data/personadelta.db`。相对 DB_PATH 基于 `apps/server` 解析，Web 与 Stdio 共用。旧版 `apps/server/data/persona.sqlite` 不会自动改名。继续在本机使用旧库可设置 `DB_PATH=./data/persona.sqlite`，Python CLI 通过 `--db` 指向同一文件。

1. 正常关闭所有写入者且 WAL 已合并后，可把本地数据库直接安全传输到服务器 `./data/personadelta.db`。若仍在运行或存在未合并的 WAL，先用下方脚本取得一致快照，避免只复制主文件造成数据丢失。
2. 停止目标服务。目标已有数据时先备份，将旧主文件及其 `-wal`、`-shm` 一起移至独立备份目录，再将快照放到空数据目录并命名为 `personadelta.db`。
3. 按原部署模式启动，核对档案、校准锚点和两项命中率。恢复快照采用相同步骤。

```sh
# 正在运行的 Compose 服务
./scripts/backup_db.sh
# 或用本机 Python 3 标准库备份指定文件
./scripts/backup_db.sh apps/server/data/persona.sqlite
```

两种模式均通过 SQLite 在线备份并执行 quick_check。成功后在 `./backups/` 生成带 UTC 时间戳的独立快照。定期将快照加密后另存到受控的异地存储。

### 5. 公网验收

- 打开首页与 `/profiles/:id`，刷新后应显示工作台或解锁页。未经授权的 `/api/profiles` 和 `/mcp` 请求应返回 401。
- 远程 MCP 地址为 `https://你的域名/mcp`，请求头为 `Authorization: Bearer <MCP_TOKEN>`。下文「接入 MCP」提供完整客户端 JSON。初始化后检查 8 个工具和 2 份规则资源，再调用 `list_profiles` 核对工作台数据。
- 取得参与者同意后生成测试问卷。在手机微信中通过移动网络打开 `https://你的域名/q/:shareCode`，确认标题正确、无需口令，完成 6+3 题并看到结果卡。回工作台刷新核对档案更新。微信域名限制、备案及外部模型连通性需在实际生产网络中验证。

## 本地开发

推荐 Node.js 24（也支持 20.19+ 的 20.x 和 22.13+）、npm 11。CLI 和集成测试还需 Python 3.10+，其 sqlite3 应支持 STRICT 表和 JSON 函数，推荐 SQLite 3.38+。无需 pip。若 better-sqlite3 没有当前平台的预编译包，安装 Python、C++ 编译器和构建工具后重试。

在仓库根目录安装依赖，首次运行且尚无配置时复制模板。

```sh
npm ci
cp -n apps/server/.env.example apps/server/.env
npm run dev
```

打开 http://localhost:5173 。`npm run dev` 并发启动两端，用 Ctrl+C 一起停止。也可以分别运行 `npm run dev:server` 和 `npm run dev:web`。管理 API 默认监听 127.0.0.1:3001，`PORT` 可更改端口，`QUIZ_PORT` 留空则不单独启动访客 API。

```sh
curl http://127.0.0.1:3001/api/health
curl -X POST http://127.0.0.1:3001/api/llm/test
```

健康检查成功返回 `{"status":"ok"}`。第二条会发起一次可能计费的模型请求，返回 `{"ok":true}` 表示基础连接正常。它不验证图片识别效果。档案管理、本地校准、CLI 和自动化测试不需要模型密钥。

## 访问控制与公网部署

在 `apps/server/.env` 配置并重启服务。公网部署前分别运行两次 `openssl rand -hex 32`，把两个独立随机值填到对应字段。不要给口令添加 `VITE_` 前缀。

| 变量 | 用途 | 留空行为 |
| --- | --- | --- |
| `ADMIN_TOKEN` | 工作台 API 口令，支持 `x-admin-token` 或 `Authorization: Bearer <ADMIN_TOKEN>` | 放行管理请求，仅建议可信本地开发时留空 |
| `MCP_TOKEN` | 远程 `/mcp` 只接受 `Authorization: Bearer <MCP_TOKEN>` | 回退到 `ADMIN_TOKEN`，两者都为空时远程 MCP 拒绝访问 |
| `MCP_ALLOWED_ORIGINS` | 允许的浏览器来源，如 `https://agent.example.com,https://admin.example.com`，精确匹配且无末尾斜线 | 允许同源和不带 Origin 的原生客户端 |

- 无需口令的接口只有 `GET /api/health`、`GET /api/auth/status`、`GET /api/quiz/:shareCode` 和对应的两次 POST 答题。状态接口仅返回 `authEnabled` 和 `authenticated` 两个布尔值。创建问卷需要管理员权限。
- 其余工作台 API 在启用鉴权后遇到缺失或无效口令返回 401。工作台启动时先检查状态，解锁成功后才把口令以明文存入此站点的 localStorage。401 或「锁定退出」会清除管理员口令并锁定工作台，浏览器的 BYOK 设置单独保留。更换口令后重启后端即可吊销旧口令。
- 访客 `/q/:shareCode` 不查询管理员状态，也不发送管理员或模型密钥。向微信分享时使用访客 HTTPS 域名拼接返回的 `path`，仅代理问卷 API 到 `QUIZ_PORT`。不要把口令写进链接。
- 公网入口使用 HTTPS，限制请求速率、请求体和出站网络，关闭敏感请求头和问卷路径日志。保留 `Authorization`、`Mcp-Session-Id`、`MCP-Protocol-Version` 和流式响应。TLS 在代理终止时，浏览器 MCP 客户端的外部来源需加入 `MCP_ALLOWED_ORIGINS`。允许来源的 CORS 预检可免密返回 204，实际 MCP 调用仍逐次校验 Bearer。不要开放 Vite 或将整个仓库作为静态目录。

## 接入 MCP

本地 Stdio 和远程 Streamable HTTP 复用管理端的服务、模型环境变量与 `apps/server/data/personadelta.db`。MCP 不读取浏览器 BYOK。客户端能读写全部档案并触发模型请求，请仅授权可信客户端。以下为支持 `mcpServers` 的客户端配置，替换路径、域名与口令后任选一种接入。

### 远程 Streamable HTTP

启动 Express 后，直连地址为 `http://127.0.0.1:3001/mcp`。公网请使用受保护的 HTTPS 管理域名。以下配置适用于支持自定义请求头的客户端，如 Claude Code 的本地 MCP 配置。把含口令的配置保存在仓库外，优先使用客户端的密钥管理功能。

```json
{
  "mcpServers": {
    "personadelta": {
      "type": "http",
      "url": "https://admin.example.com/mcp",
      "headers": {
        "Authorization": "Bearer REPLACE_WITH_MCP_TOKEN"
      }
    }
  }
}
```

默认在初始化时创建会话，后续请求携带服务端返回的 `Mcp-Session-Id`。可用 DELETE 结束会话，空闲 30 分钟后过期，单进程最多保留 128 个会话。会话失效返回 404 时重新初始化。无状态客户端可将地址改为 `/mcp?stateless=1`。管理与 MCP 口令分开设置时，两者不能互换。

### 本地 Stdio

在仓库根目录运行 `npm ci` 和 `npm run build`，将下方路径替换为本机绝对路径。Claude Desktop 等客户端可以直接启动 Node 进程，无需启动 Web 服务或传入 HTTP 口令。保留 `skill/persona-profiler/references` 和 `shared` 目录。

```json
{
  "mcpServers": {
    "personadelta": {
      "command": "node",
      "args": ["/absolute/path/PersonaDelta/apps/server/dist/mcp/stdio.js"]
    }
  }
}
```

开发时也可在仓库根目录或 `apps/server` 执行 `npm run mcp:stdio`。进程等待标准输入中的 JSON-RPC 消息，协议独占 stdout，诊断输出走 stderr。项目的 `.npmrc` 关闭 npm 启动横幅，其他命令需要 npm 诊断时可用 `npm --loglevel=notice ci` 等显式打开。

### 工具和资源

| 工具 | 输入与结果 |
| --- | --- |
| `list_profiles` | 空对象，返回 `profiles` 摘要、两项命中率和盲区数量 |
| `create_profile` | `alias`，返回含 `id` 的新档案 |
| `get_profile` | `profileId`，返回压缩画像、`blind_spots` 和 `stats` |
| `ingest_context` | `profileId`、`text`、`source_type`、`context_tag`，仅接收文本，保留已验证锚点 |
| `generate_probes` | `profileId` 和可选 `count`，默认 6，范围 5–8 |
| `create_quiz_session` | `profileId` 和可选 `title`，返回 `shareCode`、`title` 和 `path` |
| `predict_question` | `profileId`、`question` 和可选 `context_tag`、`axis`，返回带 `id` 的预测，触及盲区时降为 low |
| `calibrate_prediction` | `predictionId`、`actual_answer`、`score`（1、0.5 或 0）和可选 `root_cause`，返回锚点和最新统计 |

通过 `resources/read` 读取两份只读 Markdown 规范。出题前读 `persona://rules/anti-barnum`，评分前读 `persona://rules/calibration`。预测和校准均与工作台互通，同一题只能校准一次。

## 模型配置

在 `apps/server/.env` 设置 `LLM_BASE_URL`、`LLM_MODEL` 和可选的 `LLM_API_KEY`。例如本地 Ollama 可填 `http://127.0.0.1:11434/v1` 和已安装的模型名。截图需要支持视觉输入的模型。只提供主机时自动补齐 `/v1/chat/completions`，有路径时追加 `/chat/completions`，也可直接填写完整端点。

请求头 `x-llm-model`、`x-llm-base-url`、`x-llm-api-key` 仅覆盖当次调用。指定地址后不会沿用服务器密钥，无密钥时使用占位值。请求默认启用 JSON 模式，不支持时回退为提示词约束。每次请求最多尝试三次，每次超时 60 秒。输出始终经过结构和业务校验，最终失败返回 502，不写入部分结果。

### DeepSeek 官方多模态

将以下内容填入 `apps/server/.env`，用自己的密钥替换占位符并重启后端。参考 [官方快速开始](https://api-docs.deepseek.com/) 和 [视觉输入指南](https://api-docs.deepseek.com/guides/vision/)。

```dotenv
LLM_BASE_URL=https://api.deepseek.com
LLM_API_KEY=替换为你的密钥
LLM_MODEL=deepseek-flash
PORT=3001
```

**分屏传图**时建议将长聊天记录按屏切开，按时间顺序选择清晰截图，保持发言人位置一致。裁掉账号、头像、地址等标识，在文本框说明目标发言人和先后顺序，选好场景再提交。避免不同截图重复计入同一段对话。应用支持一次最多 5 张 PNG、JPEG 或 WebP，每张最多 5 MiB，工作台附件总计最多 24 MiB。图片会发送至所选模型提供方。

### Ollama 本地离线

先安装 Ollama，在联网环境下载支持视觉输入的模型。若系统服务已运行，跳过 `ollama serve`。否则另开终端运行它，再下载模型。

```sh
ollama serve
# 在另一个终端运行
ollama pull gemma3:4b
ollama list
```

```dotenv
LLM_BASE_URL=http://127.0.0.1:11434/v1
LLM_API_KEY=
LLM_MODEL=gemma3:4b
PORT=3001
```

模型和 npm 依赖准备好后可断网运行。确认浏览器模型设置已切回服务端默认并保存，避免本地设置仍指向云端。若 Ollama 运行在其他主机或容器，请使用后端可达的地址。纯文本模型无法处理截图。

## 工作台和手机问卷

开发服务器将 `/api` 代理到 `http://127.0.0.1:3001`。后端端口变化时，可用 `API_TARGET=http://127.0.0.1:3005 npm run dev:web`。模型设置支持测试未保存的配置，修改服务地址会清空密钥输入。Ollama 地址由后端访问。问卷始终使用服务端默认配置。

- 工作台首页为 `/`，档案页为 `/profiles/:id`，支持通过地址栏片段 `#view`、`#input`、`#lab`、`#json` 定位。待校准题目保存在数据库，尚未提交的表单内容仅保留在当前页面。
- 生产环境把 `apps/web/dist` 作为静态根目录。先将管理站点的 `/api/` 和按需启用的 `/mcp` 转发至管理端，其他页面路径回退到 `index.html`。仅在受保护的网络或身份认证后开放管理站点。为图片上传和模型延迟配置足够的代理请求体限制与超时。
- 访客链接默认使用当前站点地址。本机 localhost 地址不能直接在另一台手机打开。跨设备分享时，建议构建前设置 `VITE_QUIZ_ORIGIN=https://quiz.example.com`，将相同静态文件发布到独立 HTTPS 域名，路由 `/q/:shareCode` 回退到 `index.html`，仅允许静态资源和问卷页，并仅将 `/api/quiz/` 转发到 QUIZ_PORT。其他 API 一律拒绝。切勿将开发服务器直接暴露给访客。

## 构建、生产启动与校验

```sh
npm run check:schema
npm run typecheck
npm test
npm run build
npm start -w apps/server
```

`npm run build` 生成 `apps/server/dist` 和 `apps/web/dist`。生产命令由 Express 同时托管工作台、问卷、API 和 MCP，默认地址为 http://127.0.0.1:3001 。也可用前置代理单独托管静态文件。保留工作区依赖、shared 和服务端数据目录。在可信机器上，可用以下最小 Caddy 配置在本机 8787 端口同时访问静态页面和 API。把 root 改为实际绝对路径，保存为 Caddyfile 后运行 `caddy run --config Caddyfile`。

```caddyfile
http://localhost:8787 {
    bind 127.0.0.1
    handle /mcp {
        reverse_proxy 127.0.0.1:3001
    }
    handle /api/* {
        reverse_proxy 127.0.0.1:3001
    }
    handle {
        root * /absolute/path/PersonaDelta/apps/web/dist
        try_files {path} /index.html
        file_server
    }
}
```

只编辑 [共享 Schema](shared/schemas/profile.schema.json)，再执行 `npm run generate` 重新生成 TypeScript 声明和 Skill 副本。`npm run check:schema` 只读比较字节，不会自动修复差异。`npm test` 包含此检查、共享契约测试、后端测试和两种 CLI 模式的临时数据库回归测试。

## 接入 AI Skill

将 Agent 的技能加载路径指向 [skill/persona-profiler](skill/persona-profiler/SKILL.md)，或按宿主要求把整个目录链接到其技能目录。允许 Agent 读取同级 references、schemas 和仓库的 [种子题库](shared/prompts/seed_questions.json)，授权其运行 Python 脚本。若将技能复制出仓库，请显式指定数据库绝对路径或本地服务地址，并为问卷动作保留题库访问路径。

Agent 负责理解已授权素材、根据 [反巴纳姆规范](skill/persona-profiler/references/anti_barnum_rules.md) 出题、按 [校准规范](skill/persona-profiler/references/calibration_rubric.md) 判分和选择误差归因。CLI 只读写结构化数据，不调用模型。使用 Web 创建档案并至少启动一次后端，确保旧数据库完成迁移。预测必须先通过 Web 或 API 保存，才能用预测 ID 校准。

### CLI 快速操作

从仓库根目录执行。全局连接参数放在子命令前，`--db` 与 `--api-url` 二选一。默认直连仓库的 `apps/server/data/personadelta.db`，路径错误时不会创建空库。API 模式只连接回环地址的管理端，支持以 `/api` 结尾的 URL，禁止重定向。除帮助外，成功时输出一份 JSON，错误时输出带 error 字段的 JSON 并返回非零退出码。

```sh
CLI=skill/persona-profiler/scripts/profile_store.py
DB=apps/server/data/personadelta.db
BASE=http://127.0.0.1:3001
python3 "$CLI" --help
python3 "$CLI" --db "$DB" list
# 从 list 结果复制目标 id
ID='替换为人物ID'
python3 "$CLI" --db "$DB" get --id "$ID"
python3 "$CLI" --api-url "$BASE" stats --id "$ID"
```

`get` 输出供推理的压缩视图，保留每个场景最近 6 条差值、最近 12 个锚点的短摘录和维度来源。若有连续两次零分的维度，needs_chat_log_or_probe 会提示补充素材。压缩视图不能代替完整备份。标准 profile.json 从工作台的“原始 JSON”下载。

启用管理员口令后，给下文所有 CLI 的 API 调用加上全局参数 `--admin-token-file`。例如 `python3 "$CLI" --api-url "$BASE" --admin-token-file /secure/admin.token list`。文件仅写入口令本身，保存在仓库外并限制为仅当前用户可读。直连 SQLite 依靠本机文件权限。下文 curl 示例默认本机免密，启用鉴权时请通过受保护的 curl 配置文件传入管理员请求头。

### 增量合并

在仓库外安全目录准备一个 UTF-8 JSON 文件，例如下列合成样例。只填写本次新增的特征，confidence 为加权前的 0–100 支持度。

```json
{
  "source_type": "chat_log",
  "context_tag": "close_friend",
  "language_fingerprint": {"average_sentence_length_chars": 9, "tone_particles": ["呀"]},
  "context_deltas": [
    {"context": "close_friend", "baseline": "stranger", "observed_difference": "对熟人会主动接话"}
  ],
  "defense_and_triggers": {"hard_boundaries": ["不公开私人消息"]},
  "derived_axes": {"communication_style": {"value": "偏好简短回应", "confidence": 80}},
  "blind_spots": {"missing_contexts": ["partner"]}
}
```

```sh
python3 "$CLI" --db "$DB" merge --id "$ID" --input /secure/path/patch.json
```

也可将上面的连接参数换成 `--api-url "$BASE"`。不要对同一素材重复执行。CLI 会规范化补丁并忽略外部提供的锚点、证据引用和权重。chat_log 必须有关系标签，其他可选来源为 stealth_probe、self_quiz、observer_intake。需要自动计分和滤镜交叉检查时请走两轮问卷流程。CLI 仅合并已整理的问卷特征。

### 校准和核对

```sh
curl "$BASE/api/profiles/$ID/predictions"
# 从待校准列表复制题目 id，保持原始预测口径
PID='替换为预测ID'
python3 "$CLI" --api-url "$BASE" calibrate --id "$ID" --prediction-id "$PID" \
  --score 0.5 --actual '只对熟人这样回复' --root-cause single_context_bias
python3 "$CLI" --db "$DB" stats --id "$ID"
```

评分仅允许 1、0.5、0。按 Skill 规范，零分或高置信度半分需要指定 `--root-cause`，可用 stereotype_overfit、single_context_bias、beauty_filter_noise、blind_spot_violation。脚本不猜测根因。校准在一个事务内更新题目、画像版本、锚点及维度证据，新锚点带 verified_at 和可选 root_cause。stats 返回总题数与得分率、高置信度题数与得分率、anchor_count 和 blind_spots。分数均为 0–1，无样本返回 null。

## 隐私

数据库未加密。请保护主机、数据目录与备份，勿将其放入静态站点。默认密钥放在服务端环境中，切勿使用 VITE_ 前缀。可选的 BYOK 设置以明文写入当前浏览器 localStorage，仅在可信设备使用。切回“服务端默认”并保存即可清除本机密钥。
Git 默认忽略环境文件、数据库、上传目录和 JSON 文件，仅放行指定工程文件及空值环境模板。
不要把人物资料写入放行文件、测试或文档。忽略规则无法阻止强制添加或已跟踪文件变更，提交前请检查 `git status` 和 `git diff --cached`。

不要把真实聊天、原图或密钥写入 Agent 提示模板、命令历史或测试样例。CLI 的标准输出、--actual 参数、下载的 JSON、SQLite 备份、应用日志和模型服务日志都可能含敏感信息。只传脱敏短句，关闭敏感日志，限制文件权限。备份前停止写入或使用 SQLite 一致性备份。重复评分和跨人物回写会被拒绝。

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
| POST /profiles/:id/merge | 接收 CLI 规范化的结构化增量，不调用模型。请使用上文 CLI 处理原始补丁 |
| GET /profiles/:id/predictions | 返回未校准预测，按最近生成排序 |
| POST /profiles/:id/predict | `{"question":"好友临时取消旅行时会怎么回复？","context_tag":"close_friend","axis":"communication_style"}`，仅 question 必填 |
| POST /profiles/:id/predictions/batch-test | `{"count":5}`，默认 5，允许 5 到 10，返回 predictions 数组 |
| POST /predictions/:predictionId/calibrate | `{"actual_answer":"先发短句确认","score":0.5}`，可指定 profile_id 校验归属及 root_cause 记录归因，返回 profile、anchor、stats |

录入必须选择场景 `partner / close_friend / stranger / public_social / visual` 和来源 `chat_log / stealth_probe / self_quiz / observer_intake`。最高权重来源 `calibrated_truth` 仅由校准产生。可用 `image_base64` 传原始 Base64、data URL 或按顺序排列的字符串数组，也可在 multipart/form-data 中重复使用 `image` 字段。最多 5 张 PNG、JPEG 或 WebP，每张最多 5 MiB。整个请求最多 25 MiB，Base64 编码会增加约三分之一的体积，较大图片优先使用 multipart。可附带 text。版本冲突返回 409，请重新获取画像再录入。

预测返回 `id`、`natural_question`、`prediction`、`secondary_possibility`、`excluded`、`confidence`、`reasoning`、`contexts`、`affected_axes` 和 `insufficient_evidence`。盲测时只向答题者展示 natural_question。预测输入只包含本题参数和压缩画像，包括每个场景最近 6 条记录和最近 12 个锚点的简短摘录。服务端结合显式标签、关键词和模型分类判断盲区。缺失场景、低置信维度或证据不足均降为 low。基率和语义区分度依赖模型判断与规则过滤，未经过人群统计验证。

校准一次生效，重复提交返回 409。每个锚点权重为 1。已知维度按 1、0.5、0 分分别调整 +10、−3、−20 点，限制在 0 到 100，低于 50 进入盲区。未知维度从 20 点开始积累实测证据。此启发式置信度不等同于概率。统计实时按已校准题目的分数求均值，`total / hit_rate` 为总体，`high_confidence_total / high_confidence_hit_rate` 仅计算预测时最终为 high 的题目。无样本时均值为 null。

## 部署边界

服务面向可信单用户，口令持有人可访问全部档案。BYOK 可指定模型地址，开放远程访问前请配置身份验证和出站地址限制。只接入可信服务，远程端点使用 HTTPS。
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
