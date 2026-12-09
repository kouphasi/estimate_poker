# アーキテクチャ

## 全体像

```
Browser ──▶ Cloudflare Workers
              ├─ Static Assets (public/)        … CSS, favicon, ビルド済みクライアントJS
              └─ Hono アプリ (src/index.tsx)
                   ├─ ミドルウェア: secureHeaders → csrf → loadUser → loadFlash
                   ├─ ページ (hono/jsx SSR, フォーム + PRG)
                   └─ JSON API (/api/*, 見積もりルーム用)
                          │
                          ▼
                 Drizzle ORM → D1 (SQLite)
```

- ページはサーバーで HTML を生成し、更新系は通常の `<form method="post">` → リダイレクト（PRG）で処理します。JavaScript が無効でも主要機能は動きます。
- インタラクティブな見積もりルーム（`/estimate/:shareToken`）だけは、`hono/jsx/dom` で書いたクライアントアイランド（`src/client/room.tsx`）が描画します。状態は `hono/jsx/signal` のシグナルで持ち（`src/client/roomStore.ts`）、`.value` を読んだコンポーネントだけが再描画されます。タイマー表示のように頻繁に変わる値はシグナルを属性・子要素に直接渡し、該当のテキスト／属性だけを更新します。初期状態はサーバーが `<script type="application/json">` に埋め込み、以降は 2 秒間隔（タブ非表示時は 10 秒）のポーリングで同期します。

## ディレクトリ構成

```
src/
├── index.tsx            # エントリ。ミドルウェア・ルート登録・エラーハンドリング・cron
├── env.ts               # Bindings / コンテキスト変数の型
├── routes/              # プレゼンテーション層（Hono のルート）
│   ├── home.tsx         # ランディング、マイページ
│   ├── auth.tsx         # ログイン、登録、ログアウト、Google OAuth、ニックネーム設定
│   ├── passkey.ts       # パスキー（WebAuthn）の登録・ログイン・削除
│   ├── sessions.tsx     # セッション一覧・作成・削除
│   ├── estimate.tsx     # 見積もりルーム（SSRの枠 + 参加フォーム）
│   ├── projects.tsx     # プロジェクト、メンバー、招待、参加申請
│   └── api.ts           # 見積もりルーム用 JSON API
├── services/room.ts     # ルーム状態の組み立て、権限判定（ドメインロジック）
├── db/                  # データアクセス層（Drizzle）
│   ├── schema.ts        # テーブル定義（マイグレーションの元）
│   ├── client.ts        # drizzle(D1) の生成。リクエストごとに c.var.db へ
│   └── users.ts ほか    # リポジトリ関数（クエリはここに集約）
├── middleware/auth.ts   # Cookie セッション、フラッシュメッセージ、認可ガード
├── lib/                 # 純粋関数（見積もり統計、バリデーション、暗号、描画ヘルパー）
├── shared/room.ts       # サーバー/クライアント共通の型
├── views/               # 共通レイアウトとUIコンポーネント（hono/jsx）
└── client/              # ブラウザ用（esbuild で public/static/ にバンドル）
    ├── room.tsx         # 見積もりルーム（hono/jsx/dom）
    ├── roomStore.ts     # 見積もりルームの状態（hono/jsx/signal）とAPI呼び出し・ポーリング
    ├── app.ts           # 確認ダイアログ・コピーなどの小さな拡張
    └── passkey.ts       # パスキーのログイン（ボタン/オートフィル）と登録
migrations/              # drizzle-kit が生成する D1 マイグレーション（meta/ はスナップショット）
test/                    # Vitest（Workers ランタイム上で実行）
```

依存の向き: `routes → services → db (Drizzle) → (D1)`、`lib` と `shared` はどこからでも使える純粋モジュールで、`src/client` からも import されます（サーバー専用コードを import しないこと）。

## 認証・認可

- **ログインセッション**: ランダムな 32 バイトのトークンを `ep_session` Cookie（HttpOnly, SameSite=Lax, HTTPS時Secure, 30日）に入れ、D1 の `auth_sessions` にはその SHA-256 のみを保存します。ログアウトで即時失効、期限切れは毎日の cron で削除。
- **ゲストは招待URLからのみ**: ゲストユーザーはセッションの共有URL（`POST /estimate/:shareToken/join`）からのみ作成されます。トップページからのゲスト登録はありません。
- **ゲストも全員サーバー側のユーザー**: ゲスト参加時にもユーザーとセッションを発行するため、クライアントが userId を送る必要はありません（旧版のなりすまし問題を解消）。
- **ゲスト → アカウント**: ゲストのまま登録するとユーザーをそのまま昇格。ゲストで既存アカウントにログイン（パスワード/Google）するとセッションのオーナー権と見積もりを統合します。
- **セッション操作の権限**: セッション作成者、またはセッションが属するプロジェクトのオーナー（`canControlSession`）。旧版の localStorage の ownerToken は廃止。
- **プロジェクト**: 閲覧・セッション作成はメンバー（OWNER/MEMBER）、編集・削除・招待・承認・メンバー削除はオーナーのみ。非メンバーには存在自体を隠して 404 を返します。
- **パスキー**: `@simplewebauthn/server` / `@simplewebauthn/browser` で WebAuthn を実装。新規登録画面の「パスキーで登録」だけでパスキーのみのアカウントを作成できるほか（ニックネーム・メールアドレスは任意。ニックネームが空なら登録後に `/setup-nickname` へ進む）（ゲストならそのまま昇格）、既存アカウントにはマイページから追加できます（ゲスト不可）。新規登録の作成予定ユーザーはチャレンジの `pending_user` に保存し、verify 成功時にユーザーとパスキーを `db.batch` で同時に作成します。ログインはユーザー名なし（discoverable credential、`userVerification: required`）。ログイン画面ではボタンに加えてメール欄のオートフィル（conditional UI）からも選べます。チャレンジは `webauthn_challenges` に5分の期限付きで保存し、verify 時に削除して使い捨てにします（期限切れは cron で削除）。RP ID は `APP_URL`（空ならリクエストURL）のホスト名なので、ドメインを変えると既存のパスキーは使えなくなります。Worker Previews で登録したパスキーはそのプレビューURLでしか使えません。パスキー以外のログイン手段がないユーザーは最後のパスキーを削除できません。
- **パスワード**: PBKDF2-SHA256（10万回, Workers の上限）。旧版の bcrypt ハッシュも検証でき、ログイン時に再ハッシュ。
- **CSRF**: `hono/csrf` で Origin を検証。JSON API は `Content-Type: application/json` 必須のためクロスサイトからは送れません。
- **未公開の見積もり値**: カード公開前はサーバーが他人の値を返しません（旧版はクライアント側で隠していただけ）。
- **オープンリダイレクト対策**: `callbackUrl` は `safeRedirectPath` で同一オリジンの相対パスのみ許可。

## データモデル

定義は `src/db/schema.ts`（生成されたSQLは `migrations/`）。TS 側は camelCase、DB 側は snake_case、日時は UNIX エポックミリ秒の number、フラグは boolean。主なテーブル:

| テーブル | 内容 |
| --- | --- |
| `users` | ユーザー（`is_guest`、`email`、`password_hash`） |
| `oauth_accounts` | Google アカウントとの連携 |
| `auth_sessions` | ログインセッション（トークンのハッシュ） |
| `passkeys` | パスキー（credential ID、COSE公開鍵、署名カウンタ） |
| `webauthn_challenges` | パスキーの登録・ログイン用チャレンジ（使い捨て、5分。新規登録時は作成予定ユーザーを `pending_user` に保持） |
| `projects` / `project_members` | プロジェクトとメンバー（オーナーも `OWNER` として登録） |
| `project_invites` / `join_requests` | 招待トークン（プロジェクトごとに1つ、再発行で旧URL無効）と参加申請 |
| `estimation_sessions` | 見積もりセッション。共有タイマー（`timer_end_at`, `timer_duration`）も保持 |
| `estimates` | 参加者と見積もり。`value = 0` は「参加済み・未提出」 |

外部キーは D1 で有効なので、プロジェクト削除でセッション・見積もりもカスケード削除されます。

## スキーマ変更の手順

1. `src/db/schema.ts` を編集
2. `npm run db:generate` で `migrations/000N_*.sql` と `migrations/meta/` を生成（生成されたSQLは必ず目視確認）
3. `npm run db:migrate:local` で適用し、`npm test` で確認
4. 本番は `npm run db:migrate:remote`（または deploy ワークフロー）

適用は wrangler の D1 マイグレーション（`d1_migrations` テーブルで管理）で行い、drizzle-kit は生成専用です。CI は `drizzle-kit generate` を実行して差分が出ないこと（＝生成忘れがないこと）を検査します。

## リアルタイム同期とタイマー

- ポーリング API `GET /api/sessions/:shareToken/state` は、参加者・公開状態・統計（公開後のみ）・タイマー・サーバー時刻を返します。更新系 API も同じ形の最新状態を返すので、操作した本人は即座に画面へ反映されます。
- タイマーは終了時刻を D1 に保存し、クライアントはサーバー時刻との差分で補正してカウントダウンします。旧版のプロセス内 Map と違い、Workers のどのインスタンスでも同じ状態になります。
- 将来 WebSocket 化する場合は、セッションごとの Durable Object にブロードキャストを持たせ、`/api/sessions/:shareToken/state` と同じ `RoomState` を push する形に置き換えられます。

## テスト

`npm test` は `@cloudflare/vitest-plugin` により workerd 上で実行され、`wrangler.jsonc` の D1 バインディングにマイグレーションを適用した状態で `app.request()` を呼びます。

- `test/estimate.test.ts`, `test/crypto.test.ts` … 純粋関数の単体テスト
- `test/session-flow.test.ts` … ゲスト参加 → 投票 → 公開 → 確定 → 再投票、権限、CSRF など
- `test/account-project.test.ts` … 登録/ログイン、ゲスト引き継ぎ、プロジェクト共有フロー
