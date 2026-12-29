# 今报 · DailyPaper

> 每日数字报 · 与官方同步 —— 把各报官方电子版整理成干净、快速、移动端友好的在线读报站。

- 线上站点：<https://asunnyboy861.github.io/daily-paper/>
- 当前接入（17 份，按「国家报纸在前、地方报纸在后」排序）：
  - 全国：人民日报（`rmrb`）、人民日报海外版（`rmrbhwb`）、光明日报（`gmrb`）、经济日报（`jjrb`）、科技日报（`kjrb`）、国际商报（`gjsb`）、上海证券报（`cnstock`）、中国医药报（`cnpharm`）、文摘报（`wzb`）、消费日报（`xfrb`）
  - 地方：新京报（`bjnews`，北京）、广州日报（`gzdaily`，广州）、深圳商报（`szsb`，深圳）、郑州日报（`zzrb`）、河南商报（`hnsb`）、大河报（`dhb`）、南阳日报（`nyrb`）
  - 方正电子报系：郑州日报、河南商报、大河报、南阳日报、广州日报、上海证券报（`adapters/founder.js`）
  - 人民网/光明网 amucsite freePaper 系：人民日报、人民日报海外版、经济日报、国际商报、光明日报、文摘报、深圳商报（`adapters/amuc.js`）
  - API/JSON 型：科技日报（`adapters/stdaily.js`）、新京报（`adapters/bjnews.js`）
  - 专用适配器：消费日报（`adapters/xfrb.js`）、中国医药报（`adapters/cnpharm.js`）
  - 说明：`dzb.whb.cn` 已下线、`wxb.whb.cn`（文学报）停刊并冻结于 2024-12-26、`gjjrb`（国际金融报）为微信登录付费阅读，均无法自动抓取正文。
- 架构说明与复刻规范：[TR-20261228在线看报纸操作指南.MD](./TR-20261228在线看报纸操作指南.MD)

## 特性

- **每日自动同步**：GitHub Actions 每天北京时间 06:07 / 08:07 / 10:07 / 12:07 抓取官方当日页面，校验日期标记与结构后原子替换。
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
│  ├─ founder.js                # 方正电子报通用适配器（zzrb / hnsb / dhb / nyrb / gzdaily 共用）
│  ├─ amuc.js                   # amucsite freePaper 通用适配器（rmrb / jjrb / gjsb / gmrb / wzb / szsb 共用）
│  ├─ stdaily.js                # 科技日报 API 适配器（periodTime / editionId / articleId）
│  ├─ bjnews.js                 # 新京报适配器（data.json + 文章页）
│  ├─ xfrb.js                   # 消费日报适配器（版面目录 + PDF 渲染）
│  ├─ cnpharm.js                # 中国医药报适配器（area[url] 热区 + PDF 渲染）
│  └─ index.js                  # 适配器注册表
├─ scripts/
│  ├─ sync.js                   # 同步主流程（CLI：--paper --date --force --dry-run）
│  ├─ validate.js               # 数据契约与质量门禁（V1–V8）
│  ├─ build.js                  # 静态站点生成（含 SEO 资产）
│  ├─ serve.js                  # 本地预览服务器
│  └─ lib/{http,image,text,date,store}.js
├─ site/assets/{styles.css,app.js,icon.svg}
├─ tencent/scf/index.js         # 腾讯云 SCF 国内抓取代理（部署包 dp-cn-fetch.zip）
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
| `epaper.01ny.cn/http_rb`（南阳日报） | 403（WAF 拦截海外 IP） | `cloudFetch: false`，经腾讯云 SCF 国内出口代理抓取 / 官方直连 |
| `epaper.gmw.cn/gmrb`、`/wzb`（光明日报、文摘报） | 200（版面/文章/图片均可直连） | `cloudFetch: true`，云端直接抓取 |
| `epaper.bjnews.com.cn`、`epfile.bjnews.com.cn`（新京报） | 200（data.json / 文章 / CDN 版面图均可直连） | `cloudFetch: true`，云端直接抓取 |
| `gzdaily.dayoo.com`（广州日报） | 200（版面/文章/官方大图均可直连） | `cloudFetch: true`，云端直接抓取 |
| `dzb.xfrb.com.cn`（消费日报） | 200（版面/文章/PDF 均可直连） | `cloudFetch: true`，云端直接抓取（PDF 渲染版面图） |
| `szsb.sznews.com`（深圳商报） | 567（WAF 拦截海外 IP） | `cloudFetch: false`，经腾讯云 SCF 国内出口代理抓取 |
| `paper.people.com.cn/rmrbhwb`（人民日报海外版） | 200（版面/图片/PDF 均可直连） | `cloudFetch: true`，云端直接抓取 |
| `bk.cnpharm.com`（中国医药报） | 200（版面/文章/PDF 均可直连） | `cloudFetch: true`，云端直接抓取（PDF 渲染版面图） |
| `paper.cnstock.com`、`oss.cnstock.com`（上海证券报） | 海外连接超时 | `cloudFetch: false`，经腾讯云 SCF 代理抓取（仅收录新闻版面，排除「信息披露」版块） |

**结论：海外云函数（GitHub Actions / Cloudflare Worker 含 Smart Placement / Supabase Edge Functions）出口均为美国/欧洲 IP，无法抓取被 WAF 按 IP 拦截或限流的站点（hnsb / dhb / nyrb / gjsb / szsb / cnstock）。** 最终方案 = 海外能抓的由 GitHub Actions 直连 + 海外抓不了的经**腾讯云 SCF 国内出口代理**抓取，**17 报全部云端自动更新，不依赖任何本机**：

1. **云端抓取（GitHub Actions，每天 06:07/08:07/10:07/12:07 北京时间）**：
   - `cloudFetch: true`（人民日报、光明日报、经济日报、科技日报、国际商报、文摘报、消费日报、新京报、广州日报、郑州日报）→ Actions 直接抓取（郑州日报配 `resolveIp` 强制真实 IP）；
   - 其余 4 报（河南商报、大河报、南阳日报、深圳商报）→ 经腾讯云 SCF 云函数 `dp-cn-fetch`（ap-guangzhou，国内出口）代理抓取；
   - 定时触发双保险：`sync.yml` 的 4 条独立 cron + 腾讯云 SCF 定时触发器 `dp-timer-06/08/10/12`（北京时间，函数内调 GitHub `workflow_dispatch`，令牌存 SCF 环境变量 `GH_TOKEN`）；配置脚本 `scripts/setup-scf.js`（workflow `setup-scf.yml`）；
   - 抓取后校验 → 推送 `data` 分支 → 构建 → 部署 Pages。首页等页面全部按北京时间（`Asia/Shanghai`）静态生成；`dist/version.json` + `dist/sw.js`（Service Worker）让每次访问都绕过 GitHub Pages 的 10 分钟 HTML 缓存，旧标签页发现新构建也会自动刷新。
   - 空间清理：`data` 分支每次孤儿单提交强推（仅最新一期，17 报约 80MB）；每次同步结束自动清理临时/下线目录；Pages artifact 保留 1 天且每次部署后只保留最新 1 个。
2. **腾讯云 SCF 抓取代理**（`tencent/scf/index.js`，Node.js 18，零依赖，仅允许 5 个源站域名）：
   - 调用方式：`scripts/lib/tencent.js` 用 TC3-HMAC-SHA256 签名调用 SCF `Invoke`，`ClientContext` 传原始 JSON `{url, as}`；函数返回 `{ok, status, contentType, body|bodyBase64}`；
   - `scripts/lib/http.js` 在 `CN_PROXY=true` 且 host 命中白名单时自动走 SCF，其余照旧直连；
   - 鉴权：专用子用户 `dp-sync`（仅附加 `QcloudSCFFullAccess` 策略），密钥存 GitHub Secrets `TENCENT_SECRET_ID` / `TENCENT_SECRET_KEY` / `TENCENT_REGION` / `TENCENT_FUNCTION`；一次性使用的主账号密钥已删除。
3. **官方原版直连页 `/live/<id>/`（全部 17 报）**：按日期规则构造官方入口、iframe 嵌入官方版面、各版官方大图/PDF 直链，作为实时兜底与官方核对入口。
4. **本机 `npm run publish`（可选，非必需）**：手动运行可提前抓取并推送，不运行也不影响每日更新。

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
| 老版方正模板 | — | `founder.js` 支持 `./node_5.htm`、A1 版序号、引题 `founder-introtitle`；版面名只认 `?NN版` 文本；南阳日报版面图用官方 `_brief.jpg`（1344×1968） | 南阳日报 `epaper.01ny.cn/http_rb` |
| 国内出口代理 | 仅官方直连 | 腾讯云 SCF `dp-cn-fetch` + `scripts/lib/tencent.js`（TC3 签名 Invoke，ClientContext 传原始 JSON）；`http.js` 对白名单 host 自动改走代理 | 海外 IP 被 WAF 拦截的 4 报需要中国大陆出口；SCF 单次返回上限约 6MB，故南阳日报不用 4MB+ PDF 渲染而用官方大图 |
| API 型站点 | — | 新增 `adapters/stdaily.js`（POST JSON：`periodTime`→版面+大图、`editionId`→文章列表、`articleId`→正文 HTML） | 科技日报为 Vue SPA，无静态 HTML 可抓 |
| PDF 匹配 | 按页面内全部 PDF 选本版 | 先由版面名算 `pageNo` 再匹配 `/{pageNo}/…pdf` | 老模板节点页会列出全部版面 PDF |

## 声明

本站内容版权归原报社所有，仅作个人阅读与索引，不用于商业用途；仅保留最新一期，不存储 PDF。如权利人认为不妥，请通过 Issues 联系下架。
