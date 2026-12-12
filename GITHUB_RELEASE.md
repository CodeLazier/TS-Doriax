# Install from GitHub without npm

`create-doriax-tstl` can be installed directly from a standalone GitHub
repository. No npm registry publication is required.

## 1. Generate the standalone repository

From the monorepo:

```powershell
cd C:\path\to\doriax\tstl
node scripts/make_github_repo.mjs `
  --out C:\work\create-doriax-tstl `
  --remote https://github.com/CodeLazier/TS-Doriax.git
```

The output directory contains the package at its root:

```text
create-doriax-tstl/
  package.json
  package-lock.json
  README.md
  LICENSE
  scripts/create_project.mjs
  scripts/copy_module.mjs
  scripts/clean.mjs
  scripts/sync_project.mjs
  scripts/sync_typings.mjs
  src/doriax_tstl.d.ts
  src/doriax_tstl.lua
```

The editor plugin is a separate repository:

```text
https://github.com/CodeLazier/TS-Doriax-Editro-Plugin
```

Install the plugin first; the package does not install it:

```powershell
git clone https://github.com/CodeLazier/TS-Doriax-Editro-Plugin.git `
  <project>/plugins/TS-Doriax
```

## 2. Create the GitHub repository

Create an empty repository named:

```text
create-doriax-tstl
```

under your account. Do not add a README, license or `.gitignore`; the export
already has them.

## 3. Push

```powershell
cd C:\work\create-doriax-tstl
git push -u origin main
```

The export script already runs `git init`, creates `main`, makes the initial
commit and adds `origin`. If your git identity is not configured, configure it
first:

```powershell
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

## 4. Use from the plugin

The `TS-Doriax` plugin default CLI is:

```text
npx --yes github:CodeLazier/TS-Doriax
```

Select **Plugins → TS-Doriax**, press **Generate TSTL workspace**, and the
latest default branch is fetched directly from GitHub.

The equivalent command line is:

```powershell
npx --yes github:CodeLazier/TS-Doriax --project C:\path\to\MyGame
```

or:

```powershell
npm exec --yes --package=github:CodeLazier/TS-Doriax -- `
  create-doriax-tstl --project C:\path\to\MyGame
```

## 5. Update

`github:CodeLazier/TS-Doriax` reads the default branch. Push a new
commit to update what users get:

```powershell
# in the monorepo, after changes
cd C:\path\to\doriax\tstl
node scripts/make_github_repo.mjs `
  --out C:\work\create-doriax-tstl `
  --force --no-git
cd C:\work\create-doriax-tstl
git add -A
git commit -m "Update TSTL scaffold"
git push
```

For reproducible installs, use a tag or commit:

```text
github:CodeLazier/TS-Doriax#v0.3.2
```

## Optional: GitHub Release tarball

A release asset works too:

```powershell
cd C:\work\create-doriax-tstl
npm pack
gh release create v0.3.2 `
  .\create-doriax-tstl-0.3.2.tgz `
  --title "create-doriax-tstl 0.3.2"
```

Install:

```powershell
npm exec --yes --package=https://github.com/CodeLazier/TS-Doriax/releases/download/v0.3.2/create-doriax-tstl-0.3.2.tgz -- `
  create-doriax-tstl --project C:\path\to\MyGame
```

## GitHub Packages

GitHub Packages is npm-compatible, but public installs still require a GitHub
token and a scoped package name. Prefer the standalone repository or Releases
for an anonymous one-command scaffold.

## npm registry later

If npm publishing becomes available, the same package can be published with:

```powershell
npm publish --access public
```
