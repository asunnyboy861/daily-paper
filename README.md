# 今报 · DailyPaper

> 每日数字报 · 与官方同步 —— 把各报官方电子版整理成干净、快速、移动端友好的在线读报站。

- 线上站点：<https://asunnyboy861.github.io/daily-paper/>
- 当前接入（8 份）：人民日报（`rmrb`）、郑州日报（`zzrb`）、河南商报（`hnsb`）、大河报（`dhb`）、经济日报（`jjrb`）、国际商报（`gjsb`）、南阳日报（`nyrb`）、科技日报（`kjrb`）
  - 方正电子报系：郑州日报、河南商报、大河报（2023 模板）；南阳日报（老版模板）（`adapters/founder.js`）
  - 人民网 amucsite freePaper 系：人民日报、经济日报、国际商报（`adapters/amuc.js`）
  - API 型（SPA + JSON 接口）：科技日报（`adapters/stdaily.js`）
- 架构说明与复刻规范：[TR-20261228在线看报纸操作指南.MD](./TR-20261228在线看报纸操作指南.MD)

## 特性

- **每日自动同步**：GitHub Actions 每天北京时间 06:00 / 08:00 / 10:00 / 12:00 抓取官方当日页面，校验日期标记与结构后原子替换。
- **只存最新、不累积 PDF**：不存储 PDF（只保留官方 PDF 直链）；每次同步整体替换 `data/latest/<id>/`；`data` 分支用孤儿单提交 force-push，历史恒为 1 个 commit。
- **与官方一致**：内容 100% 实时取自官方；每篇文章有“官方原文”、每版有“官方 PDF”；官方未出刊/休刊/抓取失败时保留上一期并明确标注状态。
- **官方原版直连（不依赖本机）**：`/live/<id>/` 页按日期规则构造官方入口、嵌入官方版面（iframe，河南商报/大河报/郑州日报/人民日报/经济日报可用）、列出各版官方大图与官方 PDF 直链；国际商报官方禁止嵌入（SAMEORIGIN），提供各版官方链接。构建在云端每天定时执行，直连页日期自动保持最新。
- **可扩展**：`papers.json` 注册表 + 适配器端口；方正电子报系报纸只改 JSON，异构站点只加一个 adapter 文件。
- **SEO 友好**：构建期预渲染全部页面（首页/报纸页/文章页/关于/404），含 title/description/keywords、canonical、Open Graph、JSON-LD（WebSite / CollectionPage / NewsArticle / BreadcrumbList / FAQPage）、`sitemap.xml`、`robots.txt`、RSS `feed.xml`、`manifest.webmanifest`。
- **阅读体验**：版面图灯箱缩放/拖动、正文字号调节、深浅色主题、阅读进度条、移动端适配。

## 目录结构

```text
.
├─ .github/workflows/sync.yml   # 定时同步 → 校验 → 推送 data 分支 → 构建 → 部署 Pages
├─ adapters/
│  ├─ founder.js                # 方正电子报通用适配器（zzrb / hnsb / dhb / nyrb 共用）
│  ├─ amuc.js                   # amucsite freePaper 通用适配器（rmrb / jjrb / gjsb 共用）
│  ├─ stdaily.js                # 科技日报 API 适配器（periodTime / editionId / articleId）
│  └─ index.js                  # 适配器注册表
├─ scripts/
│  ├─ sync.js                   # 同步主流程（CLI：--paper --date --force --dry-run）
│  ├─ validate.js               # 数据契约与质量门禁（V1–V8）
│  ├─ build.js                  # 静态站点生成（含 SEO 资产）
│  ├─ serve.js                  # 本地预览服务器
│  └─ lib/{http,image,text,date,store}.js
├─ site/assets/{styles.css,app.js,icon.svg}
├─ test/{adapters.test.js,fixtures/}   # 离线契约测试（node --test）
├─ papers.json                  # 报纸注册表（唯一扩展入口）
└─ TR-20261228在线看报纸操作指南.MD   # 完整设计与复刻规范
```

## 本地开发

```bash
npm install
node scripts/sync.js --date 2026-12-28 --dry-run   # 只解析不写盘
node scripts/sync.js --date 2026-12-28             # 同步并生成 data/latest/
node scripts/validate.js                           # 数据校验
node scripts/build.js                              # 生成 dist/
node scripts/serve.js                              # 预览 http://localhost:4173/daily-paper/
npm test                                           # 离线契约测试
npm run publish                                    # 国内网络：同步两报 → 推送 data 分支 → 触发 Actions 部署
```

## 网络可达性与同步方案（重要）

实测 GitHub Actions 海外 Runner（美国 IP）无法直接访问两个源站：

| 源站 | 海外访问实测（GitHub Runner，美国 IP） | 处理 |
| --- | --- | --- |
| `paper.people.com.cn/rmrb`（人民日报） | 200（版面页与官方大图均可直连） | `cloudFetch: true`，云端直接抓取 |
| `paper.ce.cn`（经济日报） | 200（版面页与官方大图均可直连） | `cloudFetch: true`，云端直接抓取 |
| `zzrb.zynews.cn`（郑州日报） | DNS 返回 `127.0.0.1`（仅国内解析）；强制解析到真实 IP `121.42.235.139` 后 200 | `papers.json` 配 `resolveIp`，`cloudFetch: true`，云端可抓取 |
| `newpaper.dahe.cn/hnsb`、`/dhb`（河南商报、大河报） | 403（WAF 拦截海外 IP；换 UA / 强制 IP / Cloudflare Worker 代理均 403） | `cloudFetch: false`，由**国内本机**抓取 |
| `epa.comnews.cn`（国际商报） | 418（WAF 拦截海外 IP） | `cloudFetch: false`，由**国内本机**抓取 |
| `epaper.stdaily.com`（科技日报，API + `kjrbdy.stdaily.com` 版面图） | 200（接口与图片均可直连） | `cloudFetch: true`，云端直接抓取 |
| `epaper.01ny.cn/http_rb`（南阳日报） | 403（WAF 拦截海外 IP） | `cloudFetch: false`，由**国内本机**抓取 / 官方直连 |

**结论：海外云函数（GitHub Actions / Cloudflare Worker 含 Smart Placement / Supabase Edge Functions）出口均为美国/欧洲 IP，无法抓取被 WAF 按 IP 拦截的 3 家站点（hnsb / dhb 403、gjsb 418）。** 因此采用「云端抓取 + 官方原版直连」双轨，**不依赖任何本机常开**：

1. **云端抓取（GitHub Actions，每天 06:00/08:00/10:00/12:00 北京时间）**：抓取 `cloudFetch: true` 的报纸（人民日报、经济日报、郑州日报、科技日报），校验、推送 `data` 分支、构建、部署 Pages。共 303 个文章页。
2. **官方原版直连页 `/live/<id>/`（全部 6 报，纯官方 URL 构造，无需服务器抓取源站）**：每次构建按当天日期自动生成官方入口、版面嵌入（iframe）、各版官方大图/PDF 直链。对海外被拦截的河南商报、大河报、国际商报，即使 `data` 分支没有当日文字数据，也能通过直连页实时看到官方当日版面（官方页面/官方大图/官方 PDF 由浏览器直接访问官方站点）。构建本身每天在云端定时执行，因此直连页日期每天自动更新，**不需要本机开机**。
3. **本机 `npm run publish`（可选增强，非必需）**：国内网络下抓取全部 6 报的正文与版面图，推送 `data` 分支并触发部署，使被拦截的 3 报也有本站文字阅读版；不运行也不影响站点每日更新（自动降级为官方直连页）。

> 若希望被拦截的 3 报也实现「纯云端」抓取，唯一路径是部署在中国大陆/香港的服务器或云函数（如阿里云函数计算、腾讯云 SCF，需少量费用）；Supabase 免费版为海外出口且 7 天无活动暂停，不适合承担抓取。

## 新增一份报纸

**方正电子报系（`zzrb` / `hnsb` / `dhb` 模板）**：在 `papers.json` 的 `papers` 追加一项（参考现有 `hnsb` / `dhb` 配置），然后：

```bash
node scripts/sync.js --paper <id> --dry-run
```

**人民网 amucsite freePaper 系（`rmrb` / `jjrb` / `gjsb` 模板，URL 形如 `/pc/layout/{YYYY}{MM}/{DD}/node_01.html`）**：同样只加 JSON，`adapter: "amuc"`；如该报提前出版次日日期，可加 `"dateOffsets": [1, 0]`（先试明天再试今天，如国际商报）。新源站需先用 `--dry-run` 实测：海外 Runner 不可达的保持 `cloudFetch: false`（由本机 `npm run publish` 抓取）。

**其他异构站点**：新建 `adapters/<cms>.js` 导出 `fetchIssue(paper, date, ctx)`，在 `adapters/index.js` 注册，`papers.json` 中 `adapter: "<cms>"`，并补 `test/fixtures` 契约测试。

## 实现说明（与操作指南的差异）

| 项 | 指南 | 实际实现 | 原因 |
| --- | --- | --- | --- |
| 前端形态 | hash 路由 SPA | 构建期预渲染多页静态站 | SEO 更好，无 JS 也可阅读 |
| PDF 渲染 | `pdftoppm`（poppler） | `pdfjs-dist` + `@napi-rs/canvas` | 本地与 CI 行为一致，无需系统依赖 |
| 测试 | vitest | `node --test` | 零原生依赖，Windows/CI 稳定 |
| 抓取 UA | Bot UA | 标准浏览器 UA | 河南商报对非浏览器 UA 返回 403 |
| hnsb 标题选择器 | `h1` | `#news_content h1` | 页面头部另有一个 `<h1>首页</h1>` |
| 空占位文章 | — | 自动跳过 | 官方偶发“无标题/空正文/无图”条目 |
| 新增适配器 | 仅 Founder | 新增 `adapters/amuc.js`（人民日报/经济日报/国际商报） | 同属 `pc/layout` 模板（`<!--enpcontent-->` 正文、`pic/*.jpg.2` 预览图去 `.2` 得大图） |
| 日期偏移 | 固定当日 | `config.dateOffsets`（如国际商报 `[1,0]`：提前出版的次日日期优先） | 国际商报会在当天提前上线次日日期版面 |
| 图片版文章 | — | 正文为空时从文章页 `pic/` 收集配图 | 广告/专题为图片版（无文字） |
| 版面链接过滤 | 仅 `node_` 前缀 | 仅接受 `第?NN版` 文本的 `node_XX.html` | 排除“下一版/上一版”按钮（其 href 指向 node_02，会顶替真实版面名） |
| 校验规则 | 正文 ≥ 20 字或配图 | 正文 ≥ 2 字或配图（标题必填） | 兼容“A03版”等转版提示与图片版文章 |
| 老版方正模板 | — | `founder.js` 支持 `./node_5.htm`、A1 版序号、引题 `founder-introtitle`；版面名只认 `第?NN版` 文本 | 南阳日报 `epaper.01ny.cn/http_rb` |
| API 型站点 | — | 新增 `adapters/stdaily.js`（POST JSON：`periodTime`→版面+大图、`editionId`→文章列表、`articleId`→正文 HTML） | 科技日报为 Vue SPA，无静态 HTML 可抓 |
| PDF 匹配 | 按页面内全部 PDF 选本版 | 先由版面名算 `pageNo` 再匹配 `/{pageNo}/…pdf` | 老模板节点页会列出全部版面 PDF |

## 声明

本站内容版权归原报社所有，仅作个人阅读与索引，不用于商业用途；仅保留最新一期，不存储 PDF。如权利人认为不妥，请通过 Issues 联系下架。
