# 安装 dsh-multi-root

这个包既可以按**本地目录**安装，也可以按 **`.tgz` 压缩包**安装。DSH 的“添加插件”输入框本身支持本地路径，但它不是一个文件夹选择器：请把绝对路径**直接粘贴到“包名或地址”输入框**。

## 方式 A：Host 能直接看到这个目录（最快）

如果 Desktop / Web 的 DSH Host 就在这个环境里（也就是 `/workspace` 对它可见）：

1. 打开 **插件（Plugins）→ 添加插件（Add plugin）**
2. 在 **“包名或地址”** 输入框里填入：

   ```text
   /workspace/workspace-multi-root
   ```

3. 点 **安装（Install）**
4. 按提示重启/刷新；在 **插件** 页确认 `dsh-multi-root` 已启用

> 不要用系统的“选择文件夹”对话框去找它；这个输入框接受“本地目录路径”。
> 安装对话框的说明原文就是：“输入插件的包名、GitHub 仓库地址或本地目录路径。”

## 方式 B：Desktop 在另一台机器上

把 [`dist/local-dsh-multi-root-1.0.3.tgz`](dist/local-dsh-multi-root-1.0.3.tgz) 下载到 Desktop 所在的机器，然后：

1. 打开 **插件 → 添加插件**
2. 在“包名或地址”中填入这个 `.tgz` 的**绝对路径**，例如：

   ```text
   /Users/you/Downloads/local-dsh-multi-root-1.0.3.tgz
   ```

   Windows 示例：

   ```text
   C:\Users\you\Downloads\local-dsh-multi-root-1.0.3.tgz
   ```

3. 点 **安装**，按提示重启/刷新

也可以把 `.tgz` 解压后，填解压出来的目录的绝对路径（目录里要有 `package.json` 和 `cordis.patch.yml`）。

## 方式 C：命令行（可选）

如果机器上有 `dsh` 命令：

```sh
dsh plugin --profile desktop add /absolute/path/to/local-dsh-multi-root-1.0.3.tgz
```

Desktop 的 profile 名通常是 `desktop`；以你实际安装的 profile 为准。没有 `dsh` 命令时用方式 A/B。

## 版本要求

本包声明：

```json
"engines": { "dsh": ">=0.2.2-rc.5 <0.3.0" }
```

如果 Desktop 显示 **incompatible version / 不兼容版本**，说明它的 DSH 版本不在这个范围内。把 Desktop 的版本号告诉我，我可以调整 `engines.dsh` 并重新打包。

## 安装后

- 在任意会话的输入框左侧会出现**文件夹 chip**；点开即可添加/移除目录。
- 也可以打开 **设置（Settings）→ 工作区文件夹（Workspace folders）** 管理所有工作区。
- 附加目录会授权给运行中的会话；Agent 需要在新的一步里才会看到更新后的根目录列表。
- **浏览附加目录**：右侧边栏新增 **“工作区文件夹”** 标签页。可以从 **Files 页头的文件夹图标**、文件夹 chip 弹窗里的 **“浏览文件夹”**，或右侧边栏引导页打开。
- 内置 **Files** 侧栏和 `@` 文件选择器仍只显示主目录；浏览全部根目录请用上面的标签页。

## 排查

- 输入路径后提示 “not a package / not a bundle”：确认路径指向 `package.json` 所在目录，或指向 `.tgz`。
- 提示“本地路径必须是绝对路径”：`/workspace/...` 或 `C:\...`，不要用 `./`、`~`。
- 安装成功但 chip 不出现：确认插件行已启用，然后刷新页面/重启 Desktop。
- 错误码与日志会显示在安装对话框里；把提示原文发给我即可继续排查。
## 如果之前装过旧版

- **1.0.0** 的浏览器端用自定义 HTTP 路由，Desktop 外壳不经过该路由，会看到
  “无法加载工作区：HTTP 400”。
- **1.0.1** 已改用 DSH 自带的 `/api` Typert Remote 通道，Web 和 Desktop 走同一条传输。
- **1.0.2** 新增右侧边栏的 **“工作区文件夹”** 标签页，可浏览所有根目录。
- **1.0.3** 修复该标签页的两个问题：附加目录无法展开；打开文件时第一份在分栏、
  之后跑到目录所在栏。现在所有文件统一在同一个预览栏打开。图标也改为蓝色线条。

升级步骤：

1. 在 **插件** 页卸载旧的 `dsh-multi-root`（如果界面没有更新入口）。
2. 按上面的方式 A 或 B 安装 **1.0.3**。
3. 重启 Desktop（或按提示重启）；再刷新页面。
4. 打开 **设置 → 工作区文件夹**，确认不再报 HTTP 400。
5. 打开 **Files** 页，点页头新增的文件夹图标；或从输入框文件夹 chip 的
   **“浏览文件夹”** 打开 **“工作区文件夹”** 标签页。

> 版本号必须不同，否则插件管理器可能把新包装成“已安装”。本包的
> `package.json` 已是 `1.0.3`，压缩包名也随之为
> `local-dsh-multi-root-1.0.3.tgz`。
