# Estimate Poker

チームで工数を見積もるプランニングポーカー。**Cloudflare Workers + D1 + Hono** で動作します。

- カード（1h〜3d・自由入力）を選んで一斉に公開、平均・中央値・最小・最大・分布を自動集計
- URLを共有するだけで参加（ゲストはニックネームのみ）
- オーナーによる公開/非公開、工数確定、再投票、参加者の除外、全員に同期する共有タイマー
- メール/パスワード・Googleログイン、ゲストからアカウントへのデータ引き継ぎ
- プロジェクトでセッションを整理、招待URL → 参加申請 → 承認でメンバー共有
- ダークモード / モバイル対応

## 技術スタック

| 役割 | 採用技術 |
| --- | --- |
| ランタイム | Cloudflare Workers（静的ファイルは Workers Static Assets） |
| フレームワーク | [Hono](https://hono.dev/) |
| 画面 | `hono/jsx` によるサーバーサイドレンダリング + 見積もりルームのみ `hono/jsx/dom`（React互換のhooks）のクライアントアイランド |
| DB | Cloudflare D1（SQLite）+ [Drizzle ORM](https://orm.drizzle.team/)（スキーマ定義・クエリ・マイグレーション生成） |
| 認証 | 自前のCookieセッション（D1保存）、PBKDF2パスワードハッシュ、Google OAuth 2.0 |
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

http://localhost:8787 で起動します。クライアントJSを編集しながら開発する場合は、別ターミナルで `npm run dev:client` を動かすと自動で再ビルドされます。

Googleログインを試す場合は `.dev.vars.example` を `.dev.vars` にコピーして値を設定してください（未設定ならボタンは表示されません）。

### よく使うコマンド

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | クライアントJSをビルドして `wrangler dev` を起動 |
| `npm test` | テスト実行（Workersランタイム + ローカルD1） |
| `npm run type-check` | 型チェック |
| `npm run build` | クライアントJSビルド + Workerのドライラン |
| `npm run db:generate` | `src/db/schema.ts` の変更からマイグレーションSQLを生成（drizzle-kit） |
| `npm run db:migrate:local` / `db:migrate:remote` | D1マイグレーション適用（wrangler） |

## デプロイ

1. D1データベースを作成し、出力された `database_id` を `wrangler.jsonc` に設定

   ```bash
   npx wrangler d1 create estimate-poker
   ```

2. マイグレーションを本番D1に適用

   ```bash
   npm run db:migrate:remote
   ```

3. （任意）Googleログイン用のシークレットを設定

   ```bash
   npx wrangler secret put GOOGLE_CLIENT_ID
   ```

   ```bash
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```

   Google Cloud Console の承認済みリダイレクトURIには `https://<your-domain>/auth/google/callback` を登録します。独自ドメインを使う場合は `wrangler.jsonc` の `vars.APP_URL` に公開URLを設定してください。

4. デプロイ

   ```bash
   npm run deploy
   ```

GitHub Actions（`.github/workflows/deploy.yml`）を使う場合は、リポジトリの Secrets に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を設定すると、`main` へのマージでマイグレーション適用とデプロイが自動で行われます。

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
