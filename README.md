# PersonaDelta

自托管人物画像工作台。Round 1 包含数据契约、SQLite 初始化、健康检查、响应式占位页和 Skill 目录。尚未实现人物分析、采集、问卷、预测、校准或 LLM 调用。

## 本地运行

推荐 Node.js 24 和 npm 11。在项目根目录执行以下命令。

```sh
npm ci
cp apps/server/.env.example apps/server/.env
npm run dev:server
```

首次配置时复制模板即可。已有本地配置时跳过复制。当前可留空所有 LLM 参数。
另开终端启动前端。

```sh
npm run dev:web
```

前端默认地址为 http://localhost:5173 。后端仅监听本机回环地址，默认端口为 3001。
运行 `curl http://127.0.0.1:3001/api/health`，数据库可读时返回 HTTP 200 和 `{"status":"ok"}`，查询失败时返回 HTTP 503。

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
- 启动时自动在 `apps/server/data/persona.sqlite` 建表。画像存为 JSON 文档，常用字段由 SQLite 提取。数据库只校验部分约束，未来写入接口应先按完整 Schema 校验并启用日期格式检查。

## 隐私

数据库未加密。请保护主机、数据目录与备份，勿将其放入静态站点。密钥仅放在服务端环境中，切勿使用 VITE_ 前缀。
Git 默认忽略环境文件、数据库、上传目录和 JSON 文件，仅放行指定工程文件及空值环境模板。
不要把人物资料写入放行文件、测试或文档。忽略规则无法阻止强制添加或已跟踪文件变更，提交前请检查 `git status` 和 `git diff --cached`。
