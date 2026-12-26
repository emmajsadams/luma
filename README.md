# Luma

A cozy sci-fi home for tasks, notes, and calendar. Built with Next.js App Router, TypeScript, and pnpm.

## Run it

Use macOS, Node.js 22.13+ and pnpm 9.15.0.

```sh
pnpm install --frozen-lockfile
pnpm luma:setup     # creates the local database
pnpm luma:install   # builds the web app; runs both from login, with nightly backups
pnpm luma:share     # optional: reach it from your other devices over Tailscale
pnpm luma:token web laptop   # prints a link that signs a browser in
```

- Web app and Apple Calendar feed: [docs/web.md](docs/web.md)
- Claude Code, Codex and other AI clients over MCP: [docs/mcp.md](docs/mcp.md), tested by [`pnpm evals`](docs/evals.md)
- iPhone app: [docs/ios.md](docs/ios.md)

## Quality checks

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
LUMA_PORT=3310 pnpm luma:setup   # a throwaway database for browser tests; use a checkout you don't run Luma from
pnpm build
pnpm test:e2e
```

Playwright starts two production servers: port 3100 without a backend, and port 3101 against the throwaway one. Projects cover desktop Chromium and mobile Chromium with the iPhone 13 viewport and touch profile (not Safari). Each test signs in as its own new owner. Reports and screenshots go to the ignored `playwright-report/` and `test-results/` directories.

## Install metadata

`/manifest.webmanifest` declares standalone display, scope, theme colors, 192/512 PNG icons, and a maskable icon. An Apple touch icon is included. Regenerate icons with `node scripts/generate-icons.mjs`.

On HTTPS (or localhost), use your browser’s Install app/Add to Home Screen action if supported. Native install UI varies by browser and has not been automated. This foundation does **not** provide a service worker or offline caching, and makes no offline-availability promise.

## Toolchain notes

TypeScript 5.9 and ESLint 9 are pinned to the compatibility ranges of Next.js’s lint plugins. ESLint 9 currently emits an upstream end-of-support notice during installation; updating to ESLint 10 requires compatible upstream plugins. The lockfile records exact dependency resolution.
