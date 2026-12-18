# Holly Jolly Quiz Night 🎄

Supabase + Vercel で公開するリアルタイム・クイズ大会サイトです。

## 機能
- 司会者がルームを作成し、6文字の参加コードを発行
- 参加者はスマホ/PCからニックネームで参加
- 四択問題・筆記問題を混在して登録
- 問題画像・選択肢画像のアップロード
- 四択は自動採点、筆記は正解候補による自動採点＋司会者の手動加点
- 回答・ランキングを約1.5秒間隔で自動同期（秘密情報を公開テーブルに出さないRPC方式）
- クリスマスカラーのレスポンシブUI

## 1. Supabaseを準備
1. https://supabase.com/ でプロジェクトを作成
2. Dashboard → SQL Editor → New query を開く
3. `supabase/schema.sql` の内容をすべて貼り付けて Run
4. Project Settings → API から Project URL と anon/public key をコピー
5. Storage に `quiz-images` バケットが作成されていることを確認

> 注意：このスターターは Supabase の匿名公開クライアント＋RPCトークン認証を使います。ホスト/参加者トークンは秘密情報として扱い、URLやスクリーンショットに載せないでください。大会終了後に不要なルームを削除する運用を推奨します。商用・大規模利用では、レート制限、ルーム期限切れ処理、モデレーション、画像アップロードの追加制限、サーバー側の厳密な認可を追加してください。

## 2. ローカルで起動
Node.js 20.9以上を用意します。

```bash
npm install
cp .env.example .env.local
```

`.env.local` を編集：

```env
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
```

起動：

```bash
npm run dev
```

ブラウザで http://localhost:3000 を開きます。

## 3. Vercelに公開
1. このフォルダを GitHub の新規リポジトリに push
2. https://vercel.com/ で GitHub リポジトリを Import
3. Framework Preset は Next.js のまま
4. Environment Variables に次の2つを登録
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
5. Deploy を押す
6. 発行された `https://....vercel.app` を共有

## 4. 使い方
- 司会者：ルーム作成 → 問題を登録 → 参加者にコードを共有 → 大会スタート
- 参加者：コードとニックネームを入力 → 回答
- 司会者：筆記問題は回答を確認して加点 → 次の問題へ

## セキュリティ・運用メモ
- Supabase の `service_role` key は絶対にブラウザ/Vercelの `NEXT_PUBLIC_` 変数に設定しないでください。
- この構成では秘密のホスト/プレイヤートークンを使ってRPCを認証します。ホスト画面を共有PCで使う場合は終了後にブラウザデータを消してください。
- 参加コードは推測される可能性があるため、個人情報・機密情報を問題やニックネームに含めないでください。
- 画像は公開URLで配信されます。アップロードできるのは画像ファイルのみ、上限5MBです。
- SQLを再実行する場合、Realtime publicationへの同一テーブル追加でエラーになる環境があります。その場合は該当する `alter publication ... add table ...` 行をスキップしてください（Realtime設定画面から有効化できます）。
- 画面は約1.5秒間隔で自動同期します。厳密なミリ秒単位の即時配信ではありません。現在は回答時間の厳密なカウントダウン/時間切れ自動締切ではなく、問題切替まで回答可能です。必要なら次段階でサーバー時刻による締切を追加できます。
