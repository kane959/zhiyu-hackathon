# 知遇 A2 蓝白三页演示

2026-12-01 交付版。包含「拾句」试用首屏、返回反馈和开发者看板，采用统一的蓝白状态配色。首次启动生成一张合成试用卡和两条标记为「【演示】」的反馈。自测输入保存在同目录的 `local-data/`。

## 本地启动

需要 Python 3.10 或更新版本。应用运行只依赖 Python 标准库。

- Windows 双击 **启动蓝白三页预览.cmd**。也可以在当前目录运行 `py -3 preview.py --open`。
- macOS 或 Linux 在当前目录运行 `python3 preview.py --open`。
- 默认地址为 [试用首屏](http://127.0.0.1:4191/preview)、[返回反馈](http://127.0.0.1:4191/preview/feedback) 和 [开发者看板](http://127.0.0.1:4191/preview/dashboard)。如果已运行另一个本地副本，可用 `--port 4195` 指定其他端口，再按相同路径打开。按 Ctrl+C 停止服务。

打开拾句，点「查找候选原话」，找到行号后返回。选「做完了」时写下找到的行号，选「卡住了」时补上卡在哪一步。提交后打开看板核对回执原文、状态和计数。一张卡的同一浏览器会话只保存一份反馈，换一个无痕会话可以体验另一条路径。

## 截图与复验

[试用首屏](screenshots/01-试用首屏.png) · [返回反馈](screenshots/02-返回反馈.png) · [开发者看板](screenshots/03-开发者看板.png) · [蓝白状态对照](screenshots/蓝白状态对照.png)

[浏览器验收结果](verification.json)覆盖两条反馈路径、必填、模拟断线后的草稿恢复、重复提交、版本筛选和六种宽度。截图与结果来自临时合成库。独立演示基于仓库提交 `ae0355c9e25365ed112e497b14fcdc32c7af0fd4` 的 A2 接口。包内保留原项目的授权声明。

可选自动复验需要 Node.js 18+ 与 Playwright。在本目录运行 `npm install --no-save --no-package-lock playwright` 和 `npx playwright install chromium`。也可用环境变量 `ZHIYU_PLAYWRIGHT` 和 `ZHIYU_CHROME` 指定已安装的位置。用一个终端执行 `python preview.py --qa --port 4192`，再用另一个终端执行 `node verify-preview.cjs`。QA 输出写到 `qa-output/`。每次复验请重启一次临时库。

## 队友提交

1. 把 ZIP 解压到 [团队仓库](https://github.com/kane959/zhiyu-hackathon) 根目录，得到 `交付/A2-蓝白三页/`。
2. 从最新 `main` 新建独立分支，建议命名 `codex/a2-blue-white-preview`。
3. 试跑后提交 `交付/A2-蓝白三页/`，推送该分支并开草稿 PR。PR 可附上本目录的验收结果。`local-data/` 与 `qa-output/` 由目录内的 Git 忽略规则处理。
