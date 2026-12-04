# 知遇 A2 · 读者链路定稿

2026-12-03 本地实装定稿。试用首屏保留追光与 6.4 秒亮格。「拾句」可按候选行号定位原稿并标亮。提交反馈后显示白色回执及实际归档版本，光点沿短连线抵达归档卡。

## 本地启动

需要 Python 3.10 或更新版本。运行只依赖 Python 标准库。

- Windows 双击 **启动蓝白三页预览.cmd**，也可运行 `py -3 preview.py --port 0 --open`。
- macOS 或 Linux 运行 `python3 preview.py --port 0 --open`。
- `--port 0` 会分配空闲端口。终端会打印浏览器入口。用同一地址加 `/preview/dashboard` 打开看板。按 Ctrl+C 停止服务。

首次普通启动生成合成试用卡和两条带「【演示】」标记的反馈。按「打开拾句试用」进入工具，查找候选原话并点击候选行号，等原稿行亮起。用工具页的「返回试用卡填写反馈」填写并提交，核对回执版本号，再在看板按该版本查看反馈原文。同一浏览器会话针对同一版本只保留一份反馈。普通自测数据保存在本目录的 `local-data/`。

## 录屏与复验

[试用首屏录屏](screenshots/方案A-首屏追光.mp4) · [拾句手机实拍](screenshots/拾句-手机.png) · [新版回执手机实拍](screenshots/新版回执-手机.png) · [归档实录](screenshots/回执归档-浏览器实录.mp4) · [定稿验收记录](verification.json)

自动复验需要 Node.js 18+ 和 Playwright。可用 `npm install --no-save --no-package-lock playwright` 和 `npx playwright install chromium`，也可通过 `ZHIYU_PLAYWRIGHT` 和 `ZHIYU_CHROME` 使用现有安装。

在隔离临时库复验时，一个终端运行 `python preview.py --qa --port 4192`，另一个终端运行 `node verify-preview.cjs http://127.0.0.1:4192`。输出写到 `qa-output/`。若端口已占用，两条命令改用同一空闲端口。每次复验前重新启动临时库。

应用接口基于提交 `ae0355c9e25365ed112e497b14fcdc32c7af0fd4`。仓库交付目录沿用 `交付/A2-蓝白三页/`。静态「知遇」字标轮廓来自 ZCOOL KuaiLe，随包附上游 [SIL OFL 1.1 与版权声明](licenses/ZCOOL-KuaiLe-OFL.txt)。
