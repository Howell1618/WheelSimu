# 盘魔 WheelSimu：Windows 下载与安装 / Windows setup

| 下载 / Download | 用途 / What it is |
| --- | --- |
| [盘魔 Windows 服务端 7.0.2.1 x64（ZIP）](https://raw.githubusercontent.com/Howell1618/WheelSimu/master/downloads/WheelSimuServer-7.0.2.1-net472-x64.zip) | 最新 x64 版（.NET Framework 4.7.2，vJoy 2.2.2.0） / Latest x64 build, including TCP, UDP, Bluetooth and WebRTC |
| [旧版 Windows 服务端 7.0.1.16 x64（ZIP）](https://raw.githubusercontent.com/Howell1618/WheelSimu/master/downloads/WheelSimuServer-7.0.1.16-net472-x64.zip) | 上一版本，保留用于回退 / Previous x64 version retained for rollback |
| [旧版 Windows 服务端 7.0.1.6（ZIP）](https://raw.githubusercontent.com/Howell1618/WheelSimu/master/downloads/WheelSimuServer-7.0.1.6-Windows.zip) | 历史版本，保留用于回退 / Previous version retained for rollback |
| [vJoy 2.2.2.0 安装包（EXE）](https://raw.githubusercontent.com/Howell1618/WheelSimu/master/downloads/vJoySetup_v2.2.2.0_Win10_Win11.exe) | Windows 10/11 虚拟手柄驱动；已安装 vJoy 2.2.2.0 则可跳过 / Virtual joystick driver; skip if vJoy 2.2.2.0 is already installed |

## PC 服务端的连接方式 / PC connection modes

7.0.2.1 是 Windows 服务端版本，提供 4 种可选连接模式：TCP、UDP、蓝牙和局域网 WebRTC。根据手机端选择对应的模式。

Windows companion 7.0.2.1 provides four selectable connection modes: TCP, UDP, Bluetooth and LAN WebRTC. Select the mode supported by your phone client.

**7.0.2.1 更新 / What's new:** 固定标题栏，实时输入数据仅在测试模式显示，初始化日志保留 vJoy 设备编号和失败提示。 / Stable window title; live input data appear only in test mode; vJoy device ID and write-failure logging remain available.

## 中文步骤

1. **安装并设置 vJoy。** 在 Windows 电脑运行 vJoy 安装包，若已装好 vJoy 2.2.2.0 则跳过安装。在开始菜单打开 **Configure vJoy**，启用一个设备（例如 Device 1），勾选 **X、Y、Z、Rx、Ry**，按钮数至少设为 **2**，点 **Apply**。不必为本应用关闭驱动签名或更改 Windows 安全设置。
2. **启动 Windows 服务端。** 关闭旧版，把新版 ZIP 完整解压到独立文件夹（不要覆盖旧版 DLL），保持 EXE 和 DLL 在同一目录，运行 `WheelSimu Server.exe`。选择刚启用的 vJoy 设备，再按手机端的连接方式选择对应模式。新版为 x64，要求 Windows 10/11 x64、.NET Framework 4.7.2 或更高版本及 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。不需要 .NET 10。
3. **安卓端 TCP / UDP 连接。** 确保手机和电脑在同一个可信局域网。在盘魔里搜索电脑并选择它；如果搜不到，手动输入电脑的局域网 IPv4 地址，并选择与电脑一致的 TCP 或 UDP（默认 TCP 5050、UDP 5051）。若 Windows 防火墙询问，只对专用网络放行。不要在路由器上把端口映射到公网。
4. **先测试，再开游戏。** 电脑按 Win+R，输入 `joy.cpl`，打开 vJoy 的属性并测试转向、踏板与按钮。在游戏控制设置里再绑定这些轴。轴对应：X 转向、Y 油门、Z 刹车、Rx 手刹、Ry 离合。

## English setup

1. **Install and configure vJoy.** Run the vJoy 2.2.2.0 installer if that version is not already installed. Open **Configure vJoy**, enable a device such as Device 1, select **X, Y, Z, Rx, Ry**, set at least **2 buttons**, and apply.
2. **Start the Windows companion.** Close the previous server and extract the entire new ZIP into a separate folder; do not overwrite older DLLs. Run `WheelSimu Server.exe`, select the vJoy device, and choose the corresponding connection mode. The new x64 build requires Windows 10/11 x64, .NET Framework 4.7.2 or later, and [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). .NET 10 is not required.
3. **Connect your Android phone via TCP / UDP.** Put both devices on the same trusted local network. Select the PC in WheelSimu, or enter its LAN IPv4 address manually and match the PC's TCP/UDP mode (defaults: TCP 5050, UDP 5051). Allow access on private networks only.
4. **Test before opening a game.** Run `joy.cpl` and test the vJoy device. Then map the controls in your game. X = steering, Y = throttle, Z = brake, Rx = handbrake, Ry = clutch.

## iPhone / iOS Safari 网页版 / Web controller

iPhone Safari 网页版通过局域网 WebRTC 连接 Windows 服务端，以下是安装与配对流程。

1. 在 Safari 打开 [盘魔网页版](https://wangcanhao-cmd.github.io/OpenAI-Pub/wheelsimu/)，分享 → 添加到主屏幕；如有「作为网页 App 打开」请开启。然后从主屏幕图标打开。
2. 手机和电脑接入同一可信局域网，PC 选择 WIFI → WebRTC → 打开配对面板，手机进入 WebRTC 配对扫码。
3. 网页自动检查 HTTPS；若成功则无需安装证书。失败且提示下载时，核对两端 16 位核对码，仅确认自有电脑证书。下载后 8 分钟内在设置的已下载描述文件中安装，之后在通用 → 关于本机 → 证书信任设置中开启对应证书的完全信任。返回盘魔重试。若不愿信任证书，请使用备用手动配对。
4. 手机显示已配对后，电脑点开始，手机进入 PLAY 并点 Connect，先验证 vJoy 输入。查看 [iPhone 完整流程](https://wangcanhao-cmd.github.io/OpenAI-Pub/wheelsimu/intro/#ios)；不要分享配对二维码或绕过不可信证书警告。

The iPhone Safari web app connects to the Windows companion via LAN WebRTC. Follow these installation and pairing steps.

1. Open [WheelSimu Web](https://wangcanhao-cmd.github.io/OpenAI-Pub/wheelsimu/) in Safari, use Share → Add to Home Screen, enable Open as Web App if shown, and launch the Home Screen icon.
2. On the same trusted LAN, choose WIFI → WebRTC on the PC and display its pairing QR code. Scan it inside WebRTC pairing on the phone.
3. If HTTPS succeeds, skip certificate setup. If prompted after a failure, verify the 16-character code on both devices, then download, install the verified own-PC profile within eight minutes, and enable full trust in Settings → General → About → Certificate Trust Settings. Return to WheelSimu and retry or use manual pairing if you prefer not to trust the certificate.
4. After Paired appears, click Start on the PC, enter PLAY and Connect on the phone, and test vJoy. See the [full iPhone installation and pairing instructions](https://wangcanhao-cmd.github.io/OpenAI-Pub/wheelsimu/intro/#ios-en). Keep QR codes private and do not bypass certificate warnings.

### 来源与校验 / Sources and checksums

- 7.0.2.1 x64: project build (2026-12-26 UTC). ZIP integrity, executable file version, x64 EXE and native vJoy/WebView2 DLL architecture checked. Native vJoyInterface.dll matches the previous verified SDK file; actual Windows hardware behavior and force feedback have not yet been independently tested. / 已核对压缩包完整性、版本号及 x64 架构；实际设备、驱动输出及力反馈仍待实机验证。
- 7.0.1.16 x64: project release build (2026-12-26 UTC), with official vJoy 2.2.2.0 x64 interface and its x64 .NET wrapper. The ZIP, PE architecture, and byte-for-byte match of the native vJoyInterface.dll to the official SDK were checked; actual vJoy driver output and force feedback remain to be validated on Windows hardware. / 已核对压缩包完整性和 x64 架构；实际驱动输出及力反馈仍待实机验证。
- 7.0.1.6: original binaries from the original build (Actions run 47063867664; archived provenance).
- vJoy: unchanged copy of the installer from the [BrunnerInnovation v2.2.2.0 release](https://github.com/BrunnerInnovation/vJoy/releases/tag/v2.2.2.0). The publisher describes the installer and driver as signed. [vJoy license](./LICENSE-vJoy.txt).
- [SHA-256 checksums for all downloads](./SHA256SUMS.txt). On Windows, use `Get-FileHash <filename> -Algorithm SHA256` in PowerShell. The downloads have been checked for byte integrity.
