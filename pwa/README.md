# WheelSimu 7.0.2.21 · iPhone 主屏幕网页版

本页面直接复用 7.0.2.21 微信小游戏的 `Game`、`Session`、`Steering`、`Settings`、`Protocol` 和原图。`web-adapter.js` 仅把画布、触摸、传感器、存储和 TCP 套接字转换为浏览器接口。进入驾驶页面会请求 iPhone 运动传感器权限。

**首次发布设置：** 仓库所有者进入 GitHub 的 `Settings → Pages → Build and deployment → Source`，选择 **GitHub Actions**。随后进入 `Actions → Publish WheelSimu PWA`，对最新版本运行工作流。未启用 Pages 前，下述网址会显示 404。

## 在 iPhone 上打开

1. 用 Safari 打开 `https://howell1618.github.io/WheelSimu/`。
2. 点分享 → 添加到主屏幕 → 从主屏幕启动。横屏使用，网页控制区禁止浏览器的双指缩放和滚动。
3. iOS 不允许普通网页强制锁定横屏；Safari 地址栏只有从主屏幕启动时才会消失。系统状态栏和安全区域仍由 iOS 管理。

## 连接现有 Windows 服务端

GitHub Pages 使用 HTTPS，浏览器不能直接调用原来的 UDP/TCP 5050/5051。桥接程序把浏览器 WebSocket 数据原样送到电脑本机的 WheelSimuServer TCP 5050，并把回执原样送回。没有云端账户或常驻服务器；以下 Cloudflare 临时隧道每次启动会生成新地址。

1. 在 Windows 打开原来的 WheelSimuServer，并启用 **TCP 5050**。确认桌面模拟器及 vJoy 正常工作。
2. 安装 [Node.js 18+](https://nodejs.org/) 和 [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)。在 PowerShell 中进入此仓库 `pwa/bridge` 目录，运行 `node server.js`。保留该窗口。程序显示本次 Token。
3. 在另一个 PowerShell 窗口运行 `cloudflared tunnel --url http://127.0.0.1:8765`，保留窗口。它会显示类似 `https://example.trycloudflare.com` 的临时地址。
4. 在 iPhone 的 WheelSimu 首页点击 **网页连接**，粘贴 `wss://example.trycloudflare.com/?token=第一窗口显示的Token` 并保存。进入原来的驾驶页面，允许运动传感器，然后点连接。网页会自动选择原有的 TCP 模式与本机桥接目标。

只有知道 Token 且来自 `https://howell1618.github.io` 的连接可以进入桥接程序；电脑端目标限制在 `127.0.0.1:5050`。请保管 Token。数据会经过 Cloudflare 的临时隧道，控制延迟取决于网络；这是可用性方案，尚未做 iPhone 真机延迟与力反馈测试。iOS Safari 对网页振动的支持有限。

## 本地运行与检查

在 `pwa` 目录运行 `python -m http.server 8000`，浏览器打开 `http://localhost:8000/` 可查看界面。本机 localhost 可以用于浏览器测试；iPhone 传感器需 HTTPS。桥接器可以通过环境变量 `BRIDGE_PORT`、`WHEELSIMU_TCP_PORT`、`BRIDGE_TOKEN`、`BRIDGE_ORIGIN` 配置。
