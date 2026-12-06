# 星枢 GEO v3.0 · SEO + GEO 一体化商业 SaaS 系统

一套兼顾**「立即推自己 3 个网站」+「直接拿去地推谈单卖账号」**的多租户商业 SaaS 平台。国内主流 AI 生态开箱即用，架构底层完整预留海外生态。

### v3.0 极简画廊级 UI 重构（借鉴 Linear / Dub.co / Midday / Cal.com / Resend）
- **悬浮内嵌画布 + 减法信息架构**：彻底移除笨重深蓝顶栏与框套框卡片，采用细微发丝线排版与极简单行导航
- **渐进式披露右侧抽屉（Slide-Over Drawers）**：新建客户报告、配置 8 家大模型 Key、拆解竞品与写作全部收进抽屉，主屏清爽无压迫感
- **全局 `Ctrl+K / ⌘K` 快捷命令面板**：一键跳页面、切 3 个站点或秒切「极简浅色 / Linear 暗夜黑」双主题

### v2.0 融合 GitHub 高星项目核心能力
- **品牌别名归并 + 1~3 次稳态采样 + LLM 智能裁判打分**（借鉴 `elmohq/elmo`、`oneglanse`、`AI2HU/gego`）
- **AutoGEO 竞品引文逆向拆解 + 一键反超稿**（借鉴 ICLR 2026 `cxcscmu/AutoGEO`）
- **8 维度去 AI 味降痕 + 知识库反幻觉核验守门**（借鉴 `wangzhuo-coding/geo-content-optimizer`）
- **全站多页深爬 + `/llms-full.txt` 全站语料包自动生成**（借鉴 `addyosmani/agentic-seo`）
- **AI 自动托管闭环 Agent + 后台定时调度**（自动巡检 → 抓掉队词 → 拆竞品 → 写降痕反超稿 → 推草稿/自动发站）

---

## 一、快速启动（Windows 本地零配置）

直接在 PowerShell 运行一键启动脚本：
```powershell
cd d:\工作区\geo-seo-saas
.\start-dev.ps1
```

或分别手动启动：
```powershell
# 1. 启动后端 (默认端口 8000，自动初始化本地 SQLite 数据库与示范数据)
cd d:\工作区\geo-seo-saas\backend
.\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8000 --reload

# 2. 启动前端 (默认端口 3000)
cd d:\工作区\geo-seo-saas\frontend
npm run dev
```

打开浏览器访问：
- **管理后台**：`http://localhost:3000`
- **默认旗舰版管理员账号**：`admin@xingshu.cn` / `admin123456`
- **地推样板报告直达链接**：`http://localhost:3000/report/demo-xingshu-2026`
- **后端 Swagger API 文档**：`http://localhost:8000/docs`

---

## 二、云服务器一键 Docker 生产部署

```bash
docker compose up -d --build
```
会自动启动 `PostgreSQL 16 + Redis 7 + FastAPI 后端 + Next.js 前端`。上正式域名时，只需把 `docker-compose.yml` 中的 `NEXT_PUBLIC_API_URL` 和 `FRONTEND_URL` 改为你的正式域名，并替换 `SECRET_KEY` 即可。

---

## 三、上手 3 步走

1. **改造成你自己的 3 个网站**：进入左侧「AI 引擎与 SaaS → 我的 3 个网站 & 知识库」，把预置的 3 个示范站点改成你的真实域名与品牌名，并录入产品优势资料。
2. **填入高性价比大模型 API Key**：进入「大模型 API 配置」，按需填入 **DeepSeek、豆包（火山方舟）、通义千问（百炼）、腾讯混元、智谱 GLM（Flash 免费）** 的 Key（不填也能直接用零成本演示模式体验全流程和地推演示）。
3. **打通自建前后端网站自动发布**：进入「内容工厂 & 发布 → 自建网站自动发布对接」，复制现成的 Node.js / Python / PHP 接收接口代码贴进你网站后端，保存 Webhook 通道并点「测试联通」，以后生成文章就能一键推送发布！
