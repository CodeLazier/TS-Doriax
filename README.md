# create-doriax-tstl / TS-Doriax

中文 | [English](#english)

Doriax TypeScriptToLua（TSTL）开发环境脚手架，同时提供编辑器插件
`TS-Doriax`。

A Doriax TypeScriptToLua (TSTL) workspace scaffold with the `TS-Doriax`
editor extension.

- GitHub: <https://github.com/CodeLazier/TS-Doriax>
- Package: `create-doriax-tstl`
- License: MIT

---

## 中文说明

### 一键创建 TSTL 环境

直接从 GitHub 运行，不需要发布到 npm：

```powershell
npx --yes github:CodeLazier/TS-Doriax --project C:\path\to\MyGame
```

也可以：

```powershell
npm exec --yes --package=github:CodeLazier/TS-Doriax -- `
  create-doriax-tstl --project C:\path\to\MyGame
```

默认会自动：

- 检查或创建 Doriax 项目骨架
- 生成 `tstl` TSTL 工作区
- 生成 VS Code `tasks.json`、`launch.json`、`settings.json`
- 复制 `TS-Doriax` 编辑器插件
- 安装依赖
- 编译初始脚本

如果项目目录没有 `project.yaml`，会生成最小项目骨架。之后用 Doriax
编辑器打开一次即可生成默认场景。

### 生成内容

```text
MyGame/
  project.yaml
  plugins/
    TS-Doriax/
  scripts/
  tstl/
    package.json
    tsconfig.json
    src/
      Box.ts
      doriax_tstl.d.ts
      doriax_tstl.lua
    scripts/
      copy_module.mjs
      clean.mjs
    .vscode/
      tasks.json
      launch.json
      settings.json
      extensions.json
```

打开 VS Code 的 `tstl` 文件夹即可开发。

`TSTL: watch` 配置了：

```json
"runOn": "folderOpen"
```

VS Code 会询问是否允许自动任务，选择允许。

### 编辑器插件

插件安装后菜单位置：

```text
Plugins → TS-Doriax
```

插件窗口可配置：

- Project
- CLI command
- Doriax editor
- Package manager
- Source maps
- Install dependencies
- Build starter script

点击：

```text
Generate TSTL workspace
```

即可重新生成。

编辑器路径会优先从项目的 `.vscode/launch.json` 自动检测，也可以手动填写或点击
**Detect editor**。

### 参数

```text
--project <dir>       目标 Doriax 项目，必填
--editor <exe>        doriax-editor.exe 路径
--debug               开启 sourceMap / sourceMapTraceback
--open                完成后打开 VS Code
--no-install          只生成文件
--no-build            安装依赖但不首次构建
--no-editor-plugin    不安装 TS-Doriax 插件
--pm <npm|pnpm|yarn|bun>
--install-command <command>
--build-command <command>
```

### 包管理器

插件的 **Package manager** 只影响生成项目里的安装/构建命令：

| 管理器 | 安装 | 构建 |
|---|---|---|
| npm | `npm install` | `npm run build` |
| pnpm | `pnpm install` | `pnpm run build` |
| yarn | `yarn install` | `yarn run build` |
| bun | `bun install` | `bun run build` |

CLI 自身固定从 GitHub 获取：

```text
npx --yes github:CodeLazier/TS-Doriax
```

### 调试

默认关闭 source map：

```json
{
  "compilerOptions": {
    "sourceMap": false
  },
  "tstl": {
    "sourceMapTraceback": false
  }
}
```

使用 `--debug` 或勾选 **Source maps** 后才会生成 `.lua.map`。

Doriax 引擎侧 lldebugger 支持仍在准备中。不要在脚本构造函数中调用
`lldebugger.start()`；构造函数会在编辑器读取脚本属性时执行。未来调试启动应放在
`init()` 或宿主能力检查中。

### 要求

- Node.js 18+
- npm

客户使用不需要 Python。

Python 仅用于维护者从引擎源码重新生成声明：

```powershell
npm run sync-typings
```

工具链版本：

```text
TypeScript 6.0.2
TypeScriptToLua 1.37.5
```

### 从源码开发

```powershell
cd tstl
npm install
npm run build
npm run create-project -- --project C:\path\to\MyGame
```

### 生成独立 GitHub 仓库

```powershell
cd tstl
node scripts/make_github_repo.mjs `
  --out C:\work\TS-Doriax `
  --remote https://github.com/CodeLazier/TS-Doriax.git
```

更完整的 GitHub 安装说明见 [GITHUB_RELEASE.md](https://github.com/CodeLazier/TS-Doriax/blob/main/GITHUB_RELEASE.md)。

### 脚本写法

```ts
import { RegisterEngineEvent, Scene, type LuaScript } from "./doriax_tstl";

class BoxScript implements LuaScript {
    scene!: Scene;
    entity!: number;

    speed = 10;
    isActive = true;

    init() {
        RegisterEngineEvent(this, "onUpdate");
    }

    onUpdate() {
        if (!this.isActive) return;
    }
}

export = new BoxScript();
```

使用 `implements LuaScript`，不要使用 `extends LuaScript`。

---

## English

### Create a TSTL workspace

Run directly from GitHub; no npm package publication is required:

```powershell
npx --yes github:CodeLazier/TS-Doriax --project C:\path\to\MyGame
```

Or:

```powershell
npm exec --yes --package=github:CodeLazier/TS-Doriax -- `
  create-doriax-tstl --project C:\path\to\MyGame
```

The command creates or checks a Doriax project, writes the `tstl` workspace,
generates VS Code task/launch/settings files, installs the `TS-Doriax` editor
plugin, installs dependencies and builds the starter script.

If the target has no `project.yaml`, a minimal Doriax project skeleton is
created. Open it once in the Doriax editor to generate the default scene.

### Generated layout

```text
MyGame/
  project.yaml
  plugins/
    TS-Doriax/
  scripts/
  tstl/
    package.json
    tsconfig.json
    src/
      Box.ts
      doriax_tstl.d.ts
      doriax_tstl.lua
    scripts/
      copy_module.mjs
      clean.mjs
    .vscode/
      tasks.json
      launch.json
      settings.json
      extensions.json
```

Open the `tstl` folder in VS Code.

`TSTL: watch` uses:

```json
"runOn": "folderOpen"
```

VS Code asks once whether to allow automatic tasks; choose Allow.

### Editor plugin

Menu:

```text
Plugins → TS-Doriax
```

The window configures:

- Project
- CLI command
- Doriax editor
- Package manager
- Source maps
- Install dependencies
- Build starter script

Press **Generate TSTL workspace** to regenerate.

The editor path is detected from the project `.vscode/launch.json`; you can
also set it manually or press **Detect editor**. Doriax's editor-extension API
does not currently expose the running executable path directly.

### Options

```text
--project <dir>       target Doriax project (required)
--editor <exe>        doriax-editor.exe for launch.json
--debug               enable sourceMap / sourceMapTraceback
--open                open VS Code after setup
--no-install          create files only
--no-build            install but skip the starter build
--no-editor-plugin    skip the TS-Doriax editor plugin
--pm <npm|pnpm|yarn|bun>
--install-command <command>
--build-command <command>
```

### Package managers

The plugin **Package manager** selector controls the generated workspace:

| Manager | Install | Build |
|---|---|---|
| npm | `npm install` | `npm run build` |
| pnpm | `pnpm install` | `pnpm run build` |
| yarn | `yarn install` | `yarn run build` |
| bun | `bun install` | `bun run build` |

The bootstrap command is independent:

```text
npx --yes github:CodeLazier/TS-Doriax
```

### Debug preparation

Source maps are off by default:

```json
{
  "compilerOptions": {
    "sourceMap": false
  },
  "tstl": {
    "sourceMapTraceback": false
  }
}
```

Use `--debug` or check **Source maps** to generate `.lua.map` files.

Doriax engine-side lldebugger support is still pending. Do not call
`lldebugger.start()` in a script constructor; constructors run while the editor
reads script properties. Start debugging from `init()` or a host capability
check.

### Requirements

- Node.js 18+
- npm

Python is not required to use the scaffold.

Python is only used by maintainers to regenerate declarations:

```powershell
npm run sync-typings
```

Toolchain versions:

```text
TypeScript 6.0.2
TypeScriptToLua 1.37.5
```

### Development

```powershell
cd tstl
npm install
npm run build
npm run create-project -- --project C:\path\to\MyGame
```

### Standalone GitHub repository

```powershell
cd tstl
node scripts/make_github_repo.mjs `
  --out C:\work\TS-Doriax `
  --remote https://github.com/CodeLazier/TS-Doriax.git
```

See [GITHUB_RELEASE.md](https://github.com/CodeLazier/TS-Doriax/blob/main/GITHUB_RELEASE.md) for the full workflow.

### Script shape

```ts
import { RegisterEngineEvent, Scene, type LuaScript } from "./doriax_tstl";

class BoxScript implements LuaScript {
    scene!: Scene;
    entity!: number;

    speed = 10;
    isActive = true;

    init() {
        RegisterEngineEvent(this, "onUpdate");
    }

    onUpdate() {
        if (!this.isActive) return;
    }
}

export = new BoxScript();
```

Use `implements LuaScript`, never `extends LuaScript`.

---

## License

MIT. See [LICENSE](LICENSE).
