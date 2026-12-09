# Estimate Poker

チームで工数を見積もるプランニングポーカー。**Cloudflare Workers + D1 + Hono** で動作します。

- カード（1h〜3d・自由入力）を選んで一斉に公開、平均・中央値・最小・最大・分布を自動集計
- URLを共有するだけで参加（ゲストはニックネームのみ。ゲスト登録はセッションの共有URL＝招待URLからのみ）
- オーナーによる公開/非公開、工数確定、再投票、参加者の除外、全員に同期する共有タイマー
- メール/パスワード・パスキー・Googleログイン、ゲストからアカウントへのデータ引き継ぎ
- プロジェクトでセッションを整理、招待URL → 参加申請 → 承認でメンバー共有
- ダークモード / モバイル対応

## 技術スタック

| 役割 | 採用技術 |
| --- | --- |
| ランタイム | Cloudflare Workers（静的ファイルは Workers Static Assets） |
| フレームワーク | [Hono](https://hono.dev/) |
| 画面 | `hono/jsx` によるサーバーサイドレンダリング + 見積もりルームのみ `hono/jsx/dom` + `hono/jsx/signal`（シグナルによる状態管理）のクライアントアイランド |
| DB | Cloudflare D1（SQLite）+ [Drizzle ORM](https://orm.drizzle.team/)（スキーマ定義・クエリ・マイグレーション生成） |
| 認証 | 自前のCookieセッション（D1保存）、PBKDF2パスワードハッシュ、パスキー（WebAuthn / SimpleWebAuthn）、Google OAuth 2.0 |
| ビルド | wrangler（サーバー）/ esbuild（ブラウザ用JS） |
| テスト | Vitest + `@cloudflare/vitest-plugin`（Workersランタイム上でD1を使った結合テスト） |

## ローカル開発

```bash
npm install
```

```bash
npm run db:migrate:local
```

```bash
npm run dev
```

http://localhost:8787 で起動します。`src/` を編集するとクライアントJSも自動で再ビルドされます。

Googleログインを試す場合は `.dev.vars.example` を `.dev.vars` にコピーして値を設定してください（未設定ならボタンは表示されません）。

### よく使うコマンド

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | クライアントJSをビルドして `wrangler dev` を起動 |
| `npm test` | テスト実行（Workersランタイム + ローカルD1） |
| `npm run type-check` | 型チェック |
| `npm run build` | クライアントJSビルド + Workerのドライラン |
| `npm run deploy` | 本番D1にマイグレーション適用してからデプロイ（Workers Builds の Deploy command） |
| `npm run deploy:preview` | プレビュー用D1にマイグレーション適用してから `wrangler preview`（Non-production branch deploy command） |
| `npm run db:generate` | `src/db/schema.ts` の変更からマイグレーションSQLを生成（drizzle-kit） |
| `npm run db:migrate:local` / `db:migrate:remote` / `db:migrate:preview` | D1マイグレーション適用（ローカル / 本番 / プレビュー用DB） |

## デプロイ（Cloudflare Workers Builds）

GitHub 連携（Workers Builds）で `main` への push 時に自動デプロイします。ブラウザ用JSのビルドは `wrangler.jsonc` の `build.command` に設定してあり、`wrangler deploy` / `wrangler dev` の前に自動で実行されます。

### 設定項目

| 名前 | 種類 | 設定する場所 | 内容 |
| --- | --- | --- | --- |
| `DB` | D1 バインディング | `wrangler.jsonc` の `d1_databases` | 本番DB（`estimate-poker`） |
| `DB`（プレビュー） | D1 バインディング | `wrangler.jsonc` の `previews.d1_databases` と `env.preview` | PRプレビュー専用DB（`estimate-poker-preview`）。マイグレーション用に `env.preview` にも同じDBを定義 |
| `APP_URL` | 変数 | `wrangler.jsonc` の `vars` | 公開URL（招待URL・GoogleログインのリダイレクトURI・パスキーのRP IDに使用）。空ならリクエストURLから推測 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | シークレット | `wrangler secret put` またはダッシュボード | 任意。両方そろうとGoogleログインが有効 |

`wrangler.jsonc` の `vars` はデプロイのたびにダッシュボードの値を上書きするので、変数は `wrangler.jsonc` 側で管理してください。シークレットはデプロイで消えません。

### 初回セットアップ

1. 本番用とプレビュー用の D1 を作成し、出力された `database_id` を `wrangler.jsonc` に設定してコミット（設定済み）

   ```bash
   npx wrangler d1 create estimate-poker
   ```

   ```bash
   npx wrangler d1 create estimate-poker-preview
   ```

2. マイグレーションを適用（Deploy command でも毎回実行されるので省略可）

   ```bash
   npm run db:migrate:remote
   ```

   ```bash
   npm run db:migrate:preview
   ```

3. （任意）Google ログイン: リダイレクトURI `https://<APP_URLのドメイン>/auth/google/callback` を Google Cloud Console に登録し、シークレットを設定

   ```bash
   npx wrangler secret put GOOGLE_CLIENT_ID
   ```

   ```bash
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

4. Workers Builds の設定（ダッシュボード → 対象Worker → Settings → Build）

   | 項目 | 値 |
   | --- | --- |
   | Production branch | `main` |
   | Build command | （空のまま） |
   | Deploy command | `npm run deploy`（D1マイグレーション適用 → デプロイ） |
   | Non-production branch deploy command | `npm run deploy:preview`（プレビュー用DBにマイグレーション適用 → `wrangler preview`） |

   - Worker 名はダッシュボードと `wrangler.jsonc` の `name`（`estimate-poker`）を一致させてください。一致しないとビルドが失敗します。
   - ビルド用APIトークンに D1 の編集権限がないとマイグレーション適用で失敗します。その場合はトークンに「D1: Edit」を追加してください。

手元から直接デプロイする場合も `npm run deploy` で同じ処理を実行できます。

## Vercel について

旧版は Vercel にデプロイしていましたが、現在は Cloudflare Workers で動作します。`vercel.json` で Vercel の Git 連携デプロイを無効化しています。移行が完了したら Vercel ダッシュボードでプロジェクトの Git 連携解除または削除を行ってください。

## 旧版（Next.js + Supabase）からのデータ移行

スキーマは旧版とほぼ同じ構造で、カラム名は snake_case、日時は UNIX エポックミリ秒です。主な差分:

- `estimates.nickname` は廃止（`users.nickname` を参照）
- `estimation_sessions.owner_token` は廃止（オーナー判定はログインユーザーで行う）
- `estimation_sessions` に共有タイマー用の `timer_end_at` / `timer_duration` を追加
- NextAuth の `accounts` は `oauth_accounts`（`provider`, `provider_account_id`）に相当
- プロジェクトオーナーも `project_members` に `OWNER` として登録されている必要があります

旧版の bcrypt パスワードハッシュはそのまま移行でき、初回ログイン時に PBKDF2 へ自動で再ハッシュされます。

詳しい設計は [ARCHITECTURE.md](./ARCHITECTURE.md) を参照してください。
