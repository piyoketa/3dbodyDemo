# GitHub経由でNetlifyに公開する手順

このアプリをGitHubに保存し、Netlifyでビルド・配信します。公開後はスマホからHTTPSのURLを開いて利用できます。GitHub Pagesは使用しません。

## 1. 準備

- GitHubアカウントとNetlifyアカウントを用意します。
- PCにGitとNode.js 24系をインストールします。
- 以下のコマンドはPowerShellで、プロジェクトのルートから実行します。

```powershell
Set-Location E:\Projects\3dbodyDemo
node --version
npm --version
npm ci
npm run build
```

ビルドが成功すると`dist/`が生成されます。ローカルで完成版を確認する場合は`npm run preview`を実行し、表示されたURLをPCで開きます。終了はCtrl+Cです。

このアプリはVue・Vite・Three.jsによる静的サイトです。APIキー、データベース、常時稼働するNode.jsサーバーは不要です。通常の公開では`fetch:preview`や`prepare:atlas`の実行も不要です。

## 2. 公開対象ファイルを確認する

GitHubにはソースと配信に必要なモデルを登録します。次のファイル・ディレクトリを含めてください。

- `src/`、`index.html`、`public/`
- `package.json`、`package-lock.json`
- `vite.config.ts`、`tsconfig*.json`などのビルド設定
- `.gitignore`

特に以下が必要です。

| パス | 用途 |
| --- | --- |
| `public/atlas/catalog.json` | 部位カタログ |
| `public/models/preview-rsu/parts.json` | 軽量モデルの部位情報 |
| `public/models/preview-rsu/muscles.m.glb` | 筋肉モデル |
| `public/models/preview-rsu/skin.m.glb` | 皮膚モデル |
| `public/models/atlas/`内のOBJ | OBJモードと詳細表示 |

`node_modules/`、`dist/`、`data/raw/`は既存の`.gitignore`で除外されています。そのまま除外し、配信用OBJは除外しないでください。公開モデルは約223MBあるため、Gitのpushには時間がかかる場合があります。

## 3. GitHubへ登録する

GitHubの「New repository」でリポジトリを作成します。例：`3dbody-demo`。公開・非公開は任意です。既存プロジェクトを登録するので、README・.gitignore・ライセンスの自動生成は選択せず、空のリポジトリを作成します。

ローカルで現在の状態を確認します。

```powershell
git status
git remote -v
git branch --show-current
```

まだGit管理されていない場合だけ、`git init -b main`を実行します。既にGit管理されている場合は初期化不要です。

変更を確認してコミットします。

```powershell
git add .
git diff --cached --stat
git status
git commit -m "Prepare anatomy viewer for deployment"
```

コミット対象に必要なモデルが含まれ、不要なファイルが混ざっていないことを確認してください。変更がなければコミットは不要です。

`origin`が未登録の場合、次を実行します。`YOUR_ACCOUNT`とリポジトリ名を実際の値に置き換えてください。

```powershell
git remote add origin https://github.com/YOUR_ACCOUNT/3dbody-demo.git
```

既に`origin`がある場合は、登録先が意図したリポジトリか確認してそのまま使います。続いて現在のブランチを送信します。

```powershell
git push -u origin HEAD
```

GitHubでソースとモデルが表示されることを確認します。現在のブランチ名を控えてください。NetlifyのProduction branchに指定します。

## 4. NetlifyとGitHubを連携する

1. Netlifyにログインし、対象チームのProjects画面を開きます。
2. 「Add new project」→「Import an existing project」を選びます。
3. GitプロバイダーにGitHubを選びます。
4. GitHub側でNetlifyから対象リポジトリへのアクセスを許可します。
5. 作成したリポジトリを選択します。
6. 次のビルド設定を指定します。自動入力されていても値を確認してください。

| 項目 | 設定値 |
| --- | --- |
| Production branch | 手順3でpushしたブランチ。例：`main` |
| Base directory | 空欄（リポジトリのルート） |
| Package directory | 指定欄があれば空欄 |
| Build command | `npm run build` |
| Publish directory | `dist` |
| 環境変数 `NODE_VERSION` | `24` |

依存パッケージのインストールはNetlifyが行います。Publish directoryには`public`やリポジトリ全体を指定しません。

7. 公開ボタン（Publish / Deploy）を押します。
8. Deploys画面でビルドログを確認し、公開完了を待ちます。

設定を後から変更する場合は、Project configuration内のDeveloper settings → Continuous deploymentからBuild settingsや環境変数を確認します。画面名はNetlifyの更新により多少変わる場合があります。

## 5. スマホから閲覧する

公開された`https://サイト名.netlify.app/`をスマホで開きます。PCのローカルIPや開発サーバーは不要です。URLをメッセージやQRコードでスマホに渡すと便利です。

Netlifyの設定によっては初期状態でプロジェクトが非公開になります。ログインせず閲覧できるようにする場合は、アクセス設定を公開に変更し、スマホのプライベートブラウズでもURLを開けることを確認します。GitHubリポジトリの公開・非公開とは別の設定です。

検証はスマホ縦画面の1レイアウトで行い、スクリーンショットは不具合の記録など必要時だけ撮影します。

- 初期表示の軽量GLBで筋肉モデルが表示される。
- 指で回転、ピンチで拡大縮小、タップで部位選択できる。
- 操作パネルまでスクロールでき、ボタンを操作できる。
- OBJモードや詳細表示を選んでもモデルが読み込まれる。
- 再読み込みしても表示できる。

この手順書は公開方法を示すもので、スマホ実機での動作確認は公開後に行います。初期表示は軽量GLBですが、OBJモードは通信量と端末負荷が増えるため、初回検証はWi-Fiを推奨します。

## 6. 公開後の更新

変更後はローカルでビルドし、変更したファイルを指定してコミット・pushします。以下のパスは実際の変更ファイルに置き換えてください。

```powershell
npm run build
git add src/App.vue
git diff --cached --stat
git commit -m "Update anatomy viewer"
git push
```

Production branchへのpush後、Netlifyが自動でビルドし、成功した内容を同じURLに公開します。別ブランチで作業している場合はProduction branchへマージします。`dist/`をGitHubに登録する必要はありません。

## 7. 困ったとき

| 症状 | 確認・対処 |
| --- | --- |
| Netlifyにリポジトリが出ない | GitHub側のNetlifyアプリに対象リポジトリのアクセス権を追加する |
| ビルド失敗 | Deploysのログを開く。Node.js 24系、`package-lock.json`、ローカルの`npm ci`と`npm run build`を確認する |
| トップページが404 | Publish directoryが`dist`で、ビルド出力に`index.html`があるか確認する |
| モデルだけ表示されない | GitHubにGLB・OBJ・JSONがあるか確認する。Linuxではファイル名の大文字・小文字が区別される |
| JSONやモデルの取得で404 | 対応する`public/`内のファイルがコミット済みか確認する。全URLをHTMLへ転送する設定ではモデル不足を解消できない |
| スマホでログインを求められる | Netlifyのアクセス設定を確認し、一般公開する場合は公開に変更する |
| 更新が反映されない | 最新デプロイの成功とProduction branchを確認し、ブラウザを再読み込みする |
| 転送量・利用量が増える | NetlifyのUsage画面で確認する。特にOBJモードの利用状況を確認し、必要ならモデル配信先の分離を検討する |

## 公式ドキュメント

- [Netlify：Gitリポジトリから公開](https://docs.netlify.com/start/quickstarts/deploy-from-repository/)
- [Netlify：ビルド設定](https://docs.netlify.com/build/configure-builds/overview/)
- [Netlify：Node.jsと依存パッケージ](https://docs.netlify.com/build/configure-builds/manage-dependencies/)
- [Vite：静的サイトの公開](https://vite.dev/guide/static-deploy.html)
