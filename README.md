# 今报 · DailyPaper

> 每日数字报 · 与官方同步 —— 把各报官方电子版整理成干净、快速、移动端友好的在线读报站。

- 线上站点：<https://asunnyboy861.github.io/daily-paper/>
- 当前接入（6 份）：人民日报（`rmrb`）、郑州日报（`zzrb`）、河南商报（`hnsb`）、大河报（`dhb`）、经济日报（`jjrb`）、国际商报（`gjsb`）
  - 方正电子报系：郑州日报、河南商报、大河报（`adapters/founder.js`）
  - 人民网 amucsite freePaper 系：人民日报、经济日报、国际商报（`adapters/amuc.js`）
- 架构说明与复刻规范：[TR-20261228在线看报纸操作指南.MD](./TR-20261228在线看报纸操作指南.MD)

## 特性

- **每日自动同步**：GitHub Actions 每天北京时间 06:00 / 08:00 / 10:00 / 12:00 抓取官方当日页面，校验日期标记与结构后原子替换。
- **只存最新、不累积 PDF**：不存储 PDF（只保留官方 PDF 直链）；每次同步整体替换 `data/latest/<id>/`；`data` 分支用孤儿单提交 force-push，历史恒为 1 个 commit。
- **与官方一致**：内容 100% 实时取自官方；每篇文章有“官方原文”、每版有“官方 PDF”；官方未出刊/休刊/抓取失败时保留上一期并明确标注状态。
- **可扩展**：`papers.json` 注册表 + 适配器端口；方正电子报系报纸只改 JSON，异构站点只加一个 adapter 文件。
- **SEO 友好**：构建期预渲染全部页面（首页/报纸页/文章页/关于/404），含 title/description/keywords、canonical、Open Graph、JSON-LD（WebSite / CollectionPage / NewsArticle / BreadcrumbList / FAQPage）、`sitemap.xml`、`robots.txt`、RSS `feed.xml`、`manifest.webmanifest`。
- **阅读体验**：版面图灯箱缩放/拖动、正文字号调节、深浅色主题、阅读进度条、移动端适配。

## 目录结构

```text
.
├─ .github/workflows/sync.yml   # 定时同步 → 校验 → 推送 data 分支 → 构建 → 部署 Pages
├─ adapters/
│  ├─ founder.js                # 方正电子报通用适配器（zzrb / hnsb / dhb 共用）
│  ├─ amuc.js                   # amucsite freePaper 通用适配器（rmrb / jjrb / gjsb 共用）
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

因此同步分两条路径：

1. **GitHub Actions（每天 06:00/08:00/10:00/12:00 北京时间）**：恢复 `data` 分支最新一期 → 云端补抓郑州日报（`CLOUD_MODE=true`，只抓 `cloudFetch: true` 的报纸）→ 校验 → 孤儿单提交推送 `data` 分支 → 构建 → 部署 Pages。河南商报沿用 `data` 分支最新一期，并按当天重算状态（未更新则显示“今日尚未更新”）。
2. **国内本机（Windows 计划任务 `DailyPaperSync`，每 2 小时）**：运行 `scripts/publish-task.cmd` → `scripts/publish.js` 抓取两报（含河南商报）→ 校验 → 数据有变化时推送 `data` 分支并 `gh workflow run sync.yml` 立即部署。

> 本机需保持开机联网才能更新河南商报；本机关机期间站点保留上一期并如实标注“今日尚未更新”，不会伪造新刊。Actions 端仍可独立更新郑州日报。

计划任务注册 / 删除（管理员或当前用户均可）：

```bat
schtasks /Create /F /SC HOURLY /MO 2 /TN "DailyPaperSync" /TR "\"<项目绝对路径>\scripts\publish-task.cmd\""
schtasks /Delete /TN "DailyPaperSync" /F
```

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

## 声明

本站内容版权归原报社所有，仅作个人阅读与索引，不用于商业用途；仅保留最新一期，不存储 PDF。如权利人认为不妥，请通过 Issues 联系下架。
