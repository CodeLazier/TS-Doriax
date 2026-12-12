# create-doriax-tstl / TS-Doriax

中文 | [English](#english)

Doriax TypeScriptToLua（TSTL）开发环境脚手架。编辑器插件位于独立仓库
`TS-Doriax-Editro-Plugin`。

A Doriax TypeScriptToLua (TSTL) workspace scaffold. The editor extension lives
in the separate `TS-Doriax-Editro-Plugin` repository.

- TSTL package: <https://github.com/CodeLazier/TS-Doriax>
- Editor plugin: <https://github.com/CodeLazier/TS-Doriax-Editro-Plugin>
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
- 从独立插件仓库克隆 `TS-Doriax` 编辑器插件
- 安装依赖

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

插件仓库：

```text
https://github.com/CodeLazier/TS-Doriax-Editro-Plugin
```

脚手架默认从该仓库克隆到：

```text
<project>/plugins/TS-Doriax
```

也可以手动：

```powershell
git clone https://github.com/CodeLazier/TS-Doriax-Editro-Plugin.git `
  <project>/plugins/TS-Doriax
```

插件安装后菜单位置：

```text
Plugins → TS-Doriax
```

插件窗口可配置：

- Project
- CLI command
- Doriax editor
- Use scripts Lua directory（默认勾选）
- Lua directory（默认 `scripts`）
- Package manager
- Source maps
- Install dependencies
- Build after install（默认关闭）

默认勾选 **Use scripts Lua directory** 时，插件通过编辑器动作
`set_project_asset_dirs` 把项目 Lua directory 设为 `scripts`，目录不存在时自动创建，
TSTL 输出也写入该目录。

取消勾选时，TSTL 输出写入项目根目录，插件不修改引擎的 Lua directory。如果当前
Lua directory 不是 `.`，窗口会显示警告文字。

点击：

```text
Generate TSTL workspace
```

即可重新生成。完成后 Output 窗口会显示醒目的：

```text
TS-Doriax: TSTL environment created successfully
```

编辑器路径会优先从项目的 `.vscode/launch.json` 自动检测，也可以手动填写或点击
**Detect editor**。

### 参数

```text
--project <dir>       目标 Doriax 项目，必填
--lua-dir <dir>       Lua 输出目录，默认 scripts；用 . 输出到项目根目录
--editor <exe>        doriax-editor.exe 路径
--debug               开启 sourceMap / sourceMapTraceback
--open                完成后打开 VS Code
--no-install          只生成文件
--build               安装后执行一次构建（默认关闭）
--no-editor-plugin    不安装 TS-Doriax 插件
--plugin-repo <url>   编辑器插件仓库地址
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

### 从 Doriax 引擎生成最新声明

声明文件必须从 **Doriax 引擎源码仓库**生成，不是从 `TS-Doriax`
插件包生成。

需要：

```text
Doriax 引擎源码
  engine/core/script/binding/
  engine/core/
  generate_api_suggestions.py
  generate_tstl_declarations.py
  tstl/
```

步骤：

```powershell
# 1. 进入引擎仓库里的 tstl 目录
cd C:\path\to\doriax\tstl

# 2. 安装 Node 依赖
npm install

# 3. 重新生成声明
npm run sync-typings
```

`npm run sync-typings` 会：

```text
generate_api_suggestions.py
  engine/core/script/binding
  -> .generated/header/engine_api_suggestions.h
  -> .generated/overlay/lua-api/doriax.lua

generate_tstl_declarations.py
  -> tstl/src/doriax_tstl.d.ts
  -> tstl/src/doriax_tstl.lua
```

生成后检查：

```powershell
git diff -- tstl/src/doriax_tstl.d.ts tstl/src/doriax_tstl.lua
npm run build
```

说明：

- Python 3 只在重新生成声明时需要。
- 如果 `python` 不在 PATH：

```powershell
$env:PYTHON = "C:\path\to\python.exe"
npm run sync-typings
```

- `doriax_tstl.d.ts` 和 `doriax_tstl.lua` 是生成文件，不要手工修改。
- 独立 `TS-Doriax` 仓库不包含 Python 生成器。更新声明时，应在引擎源码中生成，然后把这两个文件复制到独立仓库并提交。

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

class MyScript implements LuaScript {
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

export = new MyScript();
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
generates VS Code task/launch/settings files, clones the `TS-Doriax` editor
plugin from its separate repository and installs dependencies.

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

Repository:

```text
https://github.com/CodeLazier/TS-Doriax-Editro-Plugin
```

The scaffold clones it into:

```text
<project>/plugins/TS-Doriax
```

Manual install:

```powershell
git clone https://github.com/CodeLazier/TS-Doriax-Editro-Plugin.git `
  <project>/plugins/TS-Doriax
```

Menu:

```text
Plugins → TS-Doriax
```

The window configures:

- Project
- CLI command
- Doriax editor
- Use scripts Lua directory (checked by default)
- Lua directory (default `scripts`)
- Package manager
- Source maps
- Install dependencies
- Build after install (off by default)

With **Use scripts Lua directory** checked, the plugin calls the editor action
`set_project_asset_dirs` to set the project Lua directory to `scripts`, creates
the directory when missing, and writes generated Lua there.

With it unchecked, generated Lua goes to the project root and the engine Lua
directory is left unchanged. If the current Lua directory is not `.`, the
window shows a warning.

Press **Generate TSTL workspace** to regenerate. When it finishes, the Output
window shows a prominent:

```text
TS-Doriax: TSTL environment created successfully
```

The editor path is detected from the project `.vscode/launch.json`; you can
also set it manually or press **Detect editor**. Doriax's editor-extension API
does not currently expose the running executable path directly.

### Options

```text
--project <dir>       target Doriax project (required)
--lua-dir <dir>       Lua output directory, default scripts; use . for project root
--editor <exe>        doriax-editor.exe for launch.json
--debug               enable sourceMap / sourceMapTraceback
--open                open VS Code after setup
--no-install          create files only
--build               build once after install (off by default)
--no-editor-plugin    skip the TS-Doriax editor plugin
--plugin-repo <url>   editor plugin repository URL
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

### Regenerate declarations from the Doriax engine

Declarations are generated from the **Doriax engine source repository**, not
from the `TS-Doriax` plugin package.

Required engine checkout contents:

```text
Doriax engine source
  engine/core/script/binding/
  engine/core/
  generate_api_suggestions.py
  generate_tstl_declarations.py
  tstl/
```

Steps:

```powershell
# 1. Enter the tstl directory in the engine checkout
cd C:\path\to\doriax\tstl

# 2. Install Node dependencies
npm install

# 3. Regenerate declarations
npm run sync-typings
```

`npm run sync-typings` runs:

```text
generate_api_suggestions.py
  engine/core/script/binding
  -> .generated/header/engine_api_suggestions.h
  -> .generated/overlay/lua-api/doriax.lua

generate_tstl_declarations.py
  -> tstl/src/doriax_tstl.d.ts
  -> tstl/src/doriax_tstl.lua
```

Inspect the result:

```powershell
git diff -- tstl/src/doriax_tstl.d.ts tstl/src/doriax_tstl.lua
npm run build
```

Notes:

- Python 3 is only needed for regeneration.
- If `python` is not on `PATH`:

```powershell
$env:PYTHON = "C:\path\to\python.exe"
npm run sync-typings
```

- Do not edit `doriax_tstl.d.ts` or `doriax_tstl.lua` manually.
- The standalone `TS-Doriax` repository does not contain the Python
  generators. Regenerate in the engine checkout, then copy both declaration
  files into the standalone repository and commit them.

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

class MyScript implements LuaScript {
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

export = new MyScript();
```

Use `implements LuaScript`, never `extends LuaScript`.

---

## License

MIT. See [LICENSE](LICENSE).
