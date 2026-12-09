# CLAUDE.md - AI Assistant Guide for Estimate Poker

プランニングポーカー（工数見積もり）Webアプリ。**Cloudflare Workers + D1 + Drizzle ORM + Hono（hono/jsx）** 構成。
2026-12 に Next.js + Supabase 版から全面的に再構築しました。`docs/` と `specs/` 配下の資料は旧版（Next.js）時代のもので、要件の参考としてのみ使ってください。

設計の詳細は [ARCHITECTURE.md](./ARCHITECTURE.md)、セットアップとデプロイは [README.md](./README.md) を参照。

## コマンド

```bash
npm run dev              # wrangler dev（http://localhost:8787）。クライアントJSは build.command で自動ビルド
npm run db:generate      # schema.ts からマイグレーションSQLを生成（drizzle-kit）
npm run db:migrate:local # ローカルD1にマイグレーション適用（初回必須）
npm test                 # Vitest（Workersランタイム + D1 の結合テスト含む）
npm run type-check       # tsc --noEmit
npm run build            # Workerドライラン（クライアントJSビルド込み）
npm run deploy           # 本番D1マイグレーション適用 → デプロイ（Workers Builds の Deploy command）
npm run deploy:preview   # プレビュー用D1マイグレーション適用 → wrangler preview（非本番ブランチ）
```

変更後は `npm run type-check` と `npm test` を必ず通すこと。

## 構成の要点

- `src/routes/*` … Hono ルート。ページは `hono/jsx` で SSR し、更新はフォーム POST → `setFlash` → リダイレクト（PRG）。
- `src/routes/api.ts` … 見積もりルーム用 JSON API。すべて最新の `RoomState`（`src/shared/room.ts`）を返す。
- `src/client/room.tsx` … 見積もりルームのクライアントアイランド。`/** @jsxImportSource hono/jsx/dom */` を付ける。状態管理は hooks ではなく `hono/jsx/signal` のシグナル（`signal` / `computed` / `effect`）を使い、ルーム全体の状態とAPI呼び出し・ポーリングは `src/client/roomStore.ts` に集約する。コンポーネント内の `signal()` / `computed()` は条件分岐やループの中で呼ばない（呼び出し順を固定）。`scripts/build-client.mjs`（esbuild）で `public/static/room.js` に出力。`wrangler.jsonc` の `build.command` で deploy/dev 前に自動実行される（生成物はコミットしない）。
- `src/db/schema.ts` … Drizzle のテーブル定義（TS は camelCase、DB は snake_case）。`src/db/*.ts` のリポジトリ関数にクエリを集約し、ルートからは `c.var.db`（`withDb` ミドルウェアが生成）を渡す。日時は UNIX エポックミリ秒の number、ID は `newId()`（base64url 22文字）。複数の書き込みは `db.batch([...])` でまとめる（D1 は対話的トランザクション非対応）。
- `src/services/room.ts` … ルーム状態の組み立てと権限判定（`canControlSession`）。
- `src/lib/*`, `src/shared/*` … 純粋モジュール。クライアントからも import されるので、サーバー専用APIやD1を持ち込まない。
- スタイルは `public/static/app.css`（素のCSS + CSS変数、ダークモード対応）。Tailwind は使っていない。

## 規約

- パスキー（WebAuthn）は `src/routes/passkey.ts`（パスキーだけでの新規登録・既存アカウントへの追加・ログイン）。パスキーのみのユーザーは `password_hash` が null。チャレンジは `webauthn_challenges` で使い捨て、RP ID は `appOrigin(c)` のホスト名。
- 認証: `c.get('user')`（`CurrentUser | null`）。ガードは `requireUser`（ゲスト可。ゲストはセッション共有URLの `/estimate/:shareToken/join` でのみ作成される）と `requireAccount`（ゲスト不可、プロジェクト機能）。
- userId をクライアントから受け取らない。常に Cookie セッション由来のユーザーを使う。
- セッションの操作権限はサーバー側（`canControlSession`）で判定。公開前の他人の見積もり値は API で返さない。
- プロジェクトの非メンバーには 404 を返す（存在を隠す）。オーナー専用操作は `ownerOnly`。
- `callbackUrl` / `redirectTo` は必ず `safeRedirectPath` を通す。
- 入力検証は `src/lib/validation.ts` に集約（ニックネーム50文字、プロジェクト名100文字、説明500文字、セッション名100文字、パスワード8文字以上）。
- スキーマ変更は `src/db/schema.ts` を編集 → `npm run db:generate` → `npm run db:migrate:local`。生成済みのマイグレーションは編集しない。CI が生成漏れを検出する。
- UI文言は日本語。コミットメッセージは `feat:`, `fix:`, `refactor:`, `docs:` 形式。

## 環境変数 / バインディング

| 名前 | 種類 | 内容 |
| --- | --- | --- |
| `DB` | D1 binding | メインDB（プレビューでは `estimate-poker-preview`） |
| `ASSETS` | Assets binding | `public/` |
| `APP_URL` | var | 公開URL（OAuthリダイレクト・招待URL生成・パスキーのRP ID、空ならリクエストURLから推測） |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | secret | 任意。両方あるとGoogleログインが有効 |

ローカルのシークレットは `.dev.vars`（`.dev.vars.example` を参照、コミットしない）。

## デプロイ

Cloudflare Workers Builds（GitHub連携）で `main` から自動デプロイ。Deploy command は `npm run deploy`、非本番ブランチは `npm run deploy:preview`（Worker Previews、プレビュー専用D1 `estimate-poker-preview`）。`wrangler.jsonc` の `env.preview` はプレビュー用D1へのマイグレーション専用で、この環境で Worker をデプロイしない。本番向けの wrangler コマンドには `--env=''` を付ける。GitHub Actions はCI（型チェック・テスト・ビルド）のみでデプロイしない。

## 注意点

- npm の peer 依存解決バグを避けるため `.npmrc` に `legacy-peer-deps=true` を設定している。
- Workers の PBKDF2 は最大 100,000 回。これを超える値にしない。
- リアルタイム同期はポーリング（2秒）。WebSocket 化する場合は Durable Objects を使う想定（ARCHITECTURE.md 参照）。
