# 知遇 A2 · 蓝灰＋杏桃及首屏追光

2026-12-02 交付版。试用首屏沿连线追光，抵达「拾句」时扩散一圈并弹出 8 颗粒子。页边和底部的方格每 6.4 秒轮亮。反馈页和看板采用 9 秒背景动效。系统开启「减少动态效果」时，三页显示静态装饰。

## 本地启动

需要 Python 3.10 或更新版本。运行只依赖 Python 标准库。

- Windows 双击 **启动蓝白三页预览.cmd**。也可在本目录运行 `py -3 preview.py --port 0 --open`。
- macOS 或 Linux 运行 `python3 preview.py --port 0 --open`。
- `--port 0` 自动选择空闲端口。浏览器会打开试用首屏，终端也会打印地址。用同一地址打开 `/preview/feedback` 和 `/preview/dashboard`。按 Ctrl+C 停止服务。

首次普通启动生成一张合成试用卡和两条带「【演示】」标记的反馈。体验时先打开「拾句」，查找候选原话并记下行号，再返回填写反馈。提交后可在开发者看板核对回执原文、状态和计数。同一个浏览器会话针对同一版本只保留一份反馈。自测数据保存在解包目录的 `local-data/`。

## 录屏与复验

[Chrome 首屏录屏](screenshots/方案A-首屏追光.mp4) · [本地验收记录](verification.json)

在隔离临时库复验时，运行 `python preview.py --qa --port 4192`。自动复验需要 Node.js 18+ 与 Playwright。安装方式为 `npm install --no-save --no-package-lock playwright` 和 `npx playwright install chromium`。也可通过 `ZHIYU_PLAYWRIGHT` 和 `ZHIYU_CHROME` 使用现有安装。

在另一终端运行 `node verify-preview.cjs http://127.0.0.1:4192`。输出写到 `qa-output/`。若 4192 已占用，两条命令使用同一空闲端口即可。每次复验前请重新启动临时库。

应用接口基于提交 `ae0355c9e25365ed112e497b14fcdc32c7af0fd4`。仓库交付目录沿用 `交付/A2-蓝白三页/`。
