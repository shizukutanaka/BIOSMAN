# BIOSMAN 機能地図（FEATURE-MAP）

作成日: 2026-12-13。対象は `index.html`（ブラウザ版本体）、`electron/main.js` / `electron/preload.js`（実行ファイル版の殻）、`tests/run-tests.js`（ロジックテスト）の現行内容です。

この地図の操作数は、特に「実測」と書いたもの以外はコード上の画面遷移・必須項目・既定値から数えた **設計上の値** です。このレーンにはブラウザ自動操作環境と Windows 実行ファイル版がないため、UI 操作数と USB 実走査は実機では未検証です。識別子は作成時に `index.html` / `electron/main.js` / `electron/preload.js` 内で実在確認しました。動的生成される要素だけは、生成式（例: `buildChecklist()` 内の `id="uCheck" + i` 相当）を確認しました。

## 1. 機能一覧

| 機能 | UI / CLI / API での到達方法 | 操作対象の識別子 | 備考 |
|---|---|---|---|
| ボード台帳の表示・集計・並び替え | ブラウザで `index.html` を開く。一覧は `#boardList`、並び替えは `#sortSel` | `render()`, `renderCard()`, `sortedBoards()`, `boardStatus()`, `#statTotal`, `#statUpdate`, `#statLatest`, `#statUnknown`, `#statUsbPend` | 状態は `update` / `latest` / `unknown` の 3 種。並び替えは「更新ありを先頭」「登録順」「マシン名順」。 |
| ボードの追加・編集 | ヘッダー `#btnAdd`、または空状態の `#btnAddFirst` → `#boardModal` | `openBoardForm()`, `submitBoardForm()`, `#boardForm`, `#fMachine`, `#fVendor`, `#fModel`, `#fRevision`, `#fCurVer`, `#fLatestVer` | 必須はマシン名とモデル名。ベンダー既定値は ASUS。 |
| ボードの削除 | ボードカードの「削除」ボタン（`data-act="del"`） | `#boardList` のクリックハンドラ、`findBoard()` | 確認後に削除。紐付く USB 記録は削除せず `boardId` を空にする。 |
| BIOS 状態判定と公式ページリンク | ボードカードに自動表示。公式ページはカードのリンク（`.official-link`） | `normVer()`, `tokenizeVer()`, `cmpVer()`, `VENDOR_LINKS`, `renderVendorLinks()`, `#fDlUrl` | 新旧比較は数字と文字を分ける自然順の近似。ボード個別 URL が無ければベンダーのダウンロードセンター。 |
| BIOS 更新の記録（安全チェックリスト付き） | ボードカードの「更新した」（`data-act="update"`）→ `#updateModal` | `buildChecklist()`, `openUpdate()`, `refreshUpdateConfirm()`, `confirmUpdate()`, `updateTargetAllowed()`, `#uChecklist`, `#uMethod`, `#uDate`, `#uNote`, `#btnUpdateConfirm` | チェック 7 項目を全て入れるまで確定不能。確定すると履歴へ追加し、現在バージョンを最新と知っているバージョンへ更新。対象版が現在版以下のときは更新記録を開かず・確定しない。 |
| 更新履歴の表示 | ボードカードの「履歴」（`data-act="history"`） | `openHistory`, `renderCard()` 内の `[data-history]` | 新しい履歴を上に表示。件数はボタン表示に出る。 |
| 復旧手段の記録・表示 | ボード追加・編集フォーム内の復旧手段欄 | `#fFlashback`, `#fDualBios`, `#fRecoveryNote`, `revDisp()`, `[data-recovery]` | Flashback 有無、デュアル BIOS 有無、復旧手順メモをボード単位で記録。 |
| PC 情報の貼り付け取り込み | ツールバー `#btnImportOpen`、または空状態の `#btnImportFirst` → `#importModal` | `parseCollected()`, `doParseImport()`, `openCollectedBoardForm()`, `#importMachine`, `#importText`, `#btnImportParse` | `KEY=VALUE` 形式の収集テキストを解析し、保存前確認用のボードフォームを開く。 |
| この PC の情報読み取り（実行ファイル版） | `#importModal` 内の `#btnCollectLocal` | `doCollectLocal()`, `collectLocal()`, `biosman:collectLocal`, `window.biosmanPC` | Windows だけ。`Win32_BaseBoard` / `Win32_BIOS` を読み、失敗時は貼り付け入力に残る。ブラウザ版ではボタンを隠す。 |
| 収集バッチの書き出し | ヘッダー `#btnCollector` | `collectorBatText()`, `downloadCollector()` | `biosman-collect.bat` をダウンロード。実行すると `biosman-info.txt` を作る。バッチは ASCII・CRLF で `pause` を含む。 |
| JSON 書き出し・読み込み | ヘッダー `#btnExport` / `#btnImportFileBtn`（隠し入力 `#fileImport`） | `exportJson()`, `importJsonFile()`, `sanitizeImportData()` | ファイル名は `biosman-data.json`。読み込みは既存台帳を置き換える。重複・欠損 ID は修復し、不正要素は落とす。 |
| USB メモリ台帳の追加・編集・削除 | USB 台帳の `#btnAddUsb` / `#btnAddUsbFirst`、カードの編集・削除（`data-uact`） | `openUsbForm()`, `submitUsbForm()`, `findUsb()`, `usbStatus()`, `#usbForm`, `#usbList` | 状態は `ready` / `stale` / `empty` / `unknown` / `none` / `orphan` の 6 種。記録済み最新版が現在版より古いボードに対しては、その版に合う USB も `ready` にしない。 |
| USB 準備ガイドと準備済み記録 | USB 台帳の `#btnGuideOpen`、またはボードカードのガイド（`data-act="guide"`）→ `#guideModal` | `openGuide()`, `renderGuide()`, `guideRuleFor()`, `guideFileNameFor()`, `guideRecord()`, `usbTargetRegression()`, `#gBoard`, `#guideBody`, `#btnGuideRecord` | MSI=`MSI.ROM`、GIGABYTE=`GIGABYTE.bin`、ASRock=`PSPBIOS.IMG`、ASUS は BIOSRenamer 名。ガイドから USB フォームへ事前入力できる。記録済み最新版が現在版より古い場合は準備記録へ進めない。 |
| USB 実走査・台帳照合（実行ファイル版） | PC 連携パネルの `#btnScanUsb` | `doScanUsb()`, `scanUSB()`, `SCAN_PS`, `matchScanFile()`, `flashVendorFor()`, `estimateVersion()`, `#scanList`, `#scanMeta` | Windows のリムーバブルドライブを読み取り専用で走査。台帳記録・候補ボード・未判定を表示し、スキャン結果から USB 記録を開ける。ブラウザ版では無効。 |
| SHA-256 による実ファイル照合 | USB フォーム `#usHash`、またはスキャン結果からの記録 | `normSha256()`, `hashStatusFor()`, `confirmHashMismatchRecording()`, `sha256File()`, `attachScanHashes()`, `#usHash` | 実行ファイル版の走査で実ファイルの SHA-256 を計算し、走査結果に実測値と `match` / `mismatch` / `unrecorded` / `unknown` を表示。`mismatch` のファイル、および記録済みハッシュを検証できなかった `unknown` のファイルは新版判定・通知の経路に乗せない。`mismatch` のファイルから台帳を更新しようとした場合は、台帳ハッシュが実ファイル値へ置き換わることを明示する確認で止まり、人手で承認した場合だけ進む。 |
| 新しい版数の確認（実行ファイル版） | PC 連携パネルの `#btnCheckVer` | `doCheckVersions()`, `asusApiUrl()`, `parseAsusBiosResponse()`, `extractVersionCandidates()`, `fetchText()`, `#candidateList`, `#checkMeta` | ASUS は公式 API をモデル名で確認し、失敗時は登録済み公式 URL へ fallback する。その他は登録済み公式 URL の本文から候補抽出。候補の記録は人手。一時的な取得失敗だけ上限 3 回・間隔つきで再試行する。 |
| 候補の「最新として記録」 | `#candidateList` 内のボタン（`data-cact="record"`） | `renderCandidates()`、`#candidateList` のクリックハンドラ | 候補を `latestVer` に記録し、公開日があれば `latestDate` に入れる。自動記録はしない。 |
| 新しい版数の通知（実行ファイル版） | USB 走査または版数確認の結果として自動表示 | `pcNotify()`, `renderNewVerBanner()`, `#newVerBanner`, `biosman:notify` | アプリ内バナーは推定値も表示。USB 走査由来の OS 通知は台帳記録済みの版数で確認できたものだけ。公式ページ/API の候補は候補検出時に通知される。 |
| 言語切り替え | ヘッダー `#langSel` | `I18N`, `t()`, `applyI18n()` | 日本語 `ja` / 英語 `en`。選択は台帳データと一緒に保存。 |
| ヘルプとベンダーリンク | 画面下部のヘルプ `#vendorLinks` | `renderVendorLinks()`, `VENDOR_LINKS` | ASUS / MSI / GIGABYTE / ASRock / Biostar の 5 リンク。`Other` は個別リンクなし。 |
| データ保存と破損時の退避 | 自動。ブラウザ版は `localStorage`、実行ファイル版は Electron の user-data 配下 | `loadState()`, `saveState()`, `STORAGE_KEY` | 保存キーは `biosman-v1`。破損・形式不正・修復発生時は元文字列を `biosman-v1.backup` へ best effort で退避。 |

## 2. 核の流れ

操作数の数え方: ページを開く、ボタンを押す、1 入力欄へ入力する、選択肢を変える、をそれぞれ 1 操作と数える。既定値のまま使う選択肢（例: ベンダー ASUS、更新方法 USB BIOS Flashback、更新日=当日）は操作に数えない。必須でない空欄は入力しない。

### 2.1 最初の成功: ブラウザ版で最初のボードを台帳に出す

**設計上の値: 5 操作**（実機未検証）

| # | 操作 | 識別子 |
|---:|---|---|
| 1 | `index.html` をブラウザで開く | `index.html` |
| 2 | 「＋ 最初のボードを登録」または「＋ ボードを追加」を押す | `#btnAddFirst` または `#btnAdd` |
| 3 | マシン名を入力する | `#fMachine` |
| 4 | モデル名を入力する | `#fModel` |
| 5 | 保存を押す | `#btnBoardSave` |

結果: `#boardList` にカードが出る。ベンダーは既定の ASUS、バージョン未入力なら状態は `unknown`。ASUS 以外に変える場合は `#fVendor` の変更で +1 操作。

### 2.2 状態判定まで: 現在版と最新既知版を持つボードを登録する

**設計上の値: 7 操作**（実機未検証）

| # | 操作 | 識別子 |
|---:|---|---|
| 1 | `index.html` をブラウザで開く | `index.html` |
| 2 | 追加ボタンを押す | `#btnAddFirst` または `#btnAdd` |
| 3 | マシン名を入力する | `#fMachine` |
| 4 | モデル名を入力する | `#fModel` |
| 5 | 現在の BIOS バージョンを入力する | `#fCurVer` |
| 6 | 最新と知っているバージョンを入力する | `#fLatestVer` |
| 7 | 保存を押す | `#btnBoardSave` |

結果: `cmpVer()` で現在版が最新既知版より古ければ `update`、同じか新しければ `latest`、最新既知版が空なら `unknown`。判定に使った両方の版数はカードに表示される。

### 2.3 更新記録まで: 登録済みボードの更新を履歴に残す

前提: ボードに現在版より新しい `latestVer` が記録済み。**設計上の値: 9 操作**（実機未検証）

| # | 操作 | 識別子 |
|---:|---|---|
| 1 | ボードカードの「更新した」を押す | `data-act="update"` |
| 2-8 | 安全チェックリスト 7 項目に全てチェックする | `uCheck0` — `uCheck6`（`buildChecklist()` が `id="uCheck" + i` 相当で生成） |
| 9 | 「更新を記録する」を押す | `#btnUpdateConfirm` |

`#uMethod` は既定で `USB BIOS Flashback`、`#uDate` は当日が入る。方法または日付を変える場合はそれぞれ +1 操作。確定後は `history` に 1 件追加され、`curVer` が `latestVer` へ更新される。

### 2.4 USB 準備記録まで: ガイドから USB 台帳を作る

前提: ボードに現在版より古くない `latestVer` が記録済み。**設計上の値: 5 操作**（実機未検証）

| # | 操作 | 識別子 |
|---:|---|---|
| 1 | ボードカードのガイドを開く | `data-act="guide"` |
| 2 | 「この内容で USB を準備したとして記録する」を押す | `#btnGuideRecord` |
| 3 | USB 名を入力する | `#usName` |
| 4 | FAT32 済みへ変更する | `#usFat32` |
| 5 | 保存を押す | `#usbForm` / `submitUsbForm()` |

ガイド経由では `#usBoard`・`#usVer`・`#usDate` が事前入力され、ベンダーに定形ファイル名がある場合は `#usFile` も事前入力される。FAT32 を変更しない場合は 4 操作だが、状態は「いいえ／未確認」のまま残る。

### 2.5 実行ファイル版の USB 実走査・新版数確認

**未検証**。`#btnScanUsb` と `#btnCheckVer` はコード上は存在するが、USB 実走査と同 PC 読み取りは Windows 実行ファイル版でしか成立しない。このレーンの Linux 環境では Electron 実機と USB 実媒体がないため、実操作数は測っていない。

## 3. 上限と定数

| 項目 | 値 | 根拠となる識別子 | 備考 |
|---|---:|---|---|
| ボードのマシン名 | 80 文字 | `#fMachine` `maxlength="80"` | HTML 入力上限。 |
| ボードのモデル名 | 120 文字 | `#fModel` `maxlength="120"` | HTML 入力上限。 |
| 基板リビジョン | 40 文字 | `#fRevision` `maxlength="40"` | HTML 入力上限。 |
| 現在・最新の BIOS バージョン | 各 40 文字 | `#fCurVer`, `#fLatestVer` | HTML 入力上限。 |
| 公式ダウンロード URL | 500 文字 | `#fDlUrl` `maxlength="500"` | HTML 入力上限。 |
| 復旧手順メモ・ボードメモ | 各 1000 文字 | `#fRecoveryNote`, `#fMemo` | HTML 入力上限。 |
| 更新結果メモ | 500 文字 | `#uNote` `maxlength="500"` | HTML 入力上限。 |
| 取り込み時マシン名 | 80 文字 | `#importMachine` `maxlength="80"` | HTML 入力上限。 |
| USB 名 | 80 文字 | `#usName` `maxlength="80"` | HTML 入力上限。 |
| USB 容量表記 | 20 文字 | `#usCapacity` `maxlength="20"` | HTML 入力上限。 |
| USB 内ファイル名 | 120 文字 | `#usFile` `maxlength="120"` | HTML 入力上限。 |
| USB 内 BIOS バージョン | 40 文字 | `#usVer` `maxlength="40"` | HTML 入力上限。 |
| USB の SHA-256 入力欄 | 128 文字 | `#usHash` `maxlength="128"` | 空白とコロンを除いた正規形は 64 桁 16 進。 |
| USB メモ | 1000 文字 | `#usMemo` `maxlength="1000"` | HTML 入力上限。 |
| スキャン行の版数入力 | 40 文字 | `data-ver-for` を持つ `input.ver-input` | 動的生成。 |
| SHA-256 の有効形式 | 64 桁 16 進 | `normSha256()` | 空白・コロン除去後に小文字化。不正入力は空扱い。フォームでは `hashInvalid` を出して保存しない。 |
| 更新前チェック項目 | 7 件 | `I18N` の `checks`, `uCheck0` — `uCheck6`（動的生成） | 全チェックまで `#btnUpdateConfirm` は disabled。 |
| ベンダー選択肢 | 6 件 | `#fVendor` | ASUS / MSI / GIGABYTE / ASRock / Biostar / Other。 |
| ベンダー公式リンク | 5 件 | `VENDOR_LINKS` | Other の既定リンクは無い。 |
| 更新方法の選択肢 | 6 件 | `#uMethod` | USB BIOS Flashback / EZ Flash / M-Flash / Q-Flash / Instant Flash / Other。 |
| ボード状態 | 3 種 | `boardStatus()` | `update` / `latest` / `unknown`。 |
| USB 状態 | 6 種 | `usbStatus()` | `ready` / `stale` / `empty` / `unknown` / `none` / `orphan`。 |
| 保存キー | `biosman-v1` | `STORAGE_KEY` | 破損時退避キーは `biosman-v1.backup`。 |
| JSON 書き出し形式 | `version: 1` | `exportJson()` | ファイル名 `biosman-data.json`。 |
| ボード・USB・履歴の件数上限 | アプリ側の明示上限なし | `state.boards`, `state.usbs`, `history` | 実効上限はブラウザ / Electron の storage 容量に依存。具体値は未確認。 |
| USB 走査対象ドライブ | リムーバブルドライブのみ | `Win32_LogicalDisk -Filter "DriveType=2"` | Windows のみ。 |
| USB 走査の深さ | ルート + 第 1 子フォルダ | `SCAN_PS` | それより深い場所は見ない。 |
| USB 走査の既知拡張子 | 9 種 | `SCAN_PS` の `$exts` | `.cap` `.rom` `.bin` `.efi` `.fd` `.bio` `.hdr` `.wph` `.img`。このほか拡張子・ベース名の規則で BIOS らしさを判定。 |
| USB 走査コマンド上限 | 30,000 ms / 8 MiB | `scanUSB()` の `timeout`, `maxBuffer` | PowerShell 実行の上限。 |
| 版情報取得の再試行 | 最大 3 回 / 600 ms 起点の指数間隔 | `FETCH_MAX_ATTEMPTS`, `FETCH_RETRY_BASE_MS` | 408・429・5xx・ネットワーク失敗のみ。404 など恒久失敗とアドレス拒否は再試行しない。 |
| SHA-256 計算のファイル上限 | 512 MiB（536,870,912 bytes） | `SCAN_HASH_MAX_BYTES` | スキャンで報告された `size` がこの値を超える場合はハッシュ `null` でスキップ。 |
| 同 PC 読み取り上限 | 10,000 ms / 64 KiB | `collectLocal()` の `timeout`, `maxBuffer` | `Win32_BaseBoard` / `Win32_BIOS` が各 1 件で必須値が無い場合は失敗。 |
| 公式ページ取得の本文上限 | 4 MiB（4,194,304 bytes） | `fetchText()` の `MAX_BYTES` | 超過分は切り捨て。 |
| 公式ページ取得の時間上限 | 25,000 ms | `fetchText()` の `setTimeout` | 各リクエスト。 |
| リダイレクト | 5 回まで遷移 | `fetchText()` の `redirects >= 5` | 6 件目のリダイレクト応答で `too-many-redirects`。各ホップでアドレス検査。 |
| 取得プロトコル | `http:` / `https:` のみ | `fetchText()` | それ以外は `unsupported-protocol`。loopback・私用・リンクローカル等は `blocked-address`。 |
| ASUS API | `https://www.asus.com/support/api/product.asmx/GetPDBIOS` | `ASUS_API_BASE`, `asusApiUrl()` | パラメータは `website=global`, URL エンコードした `model`, `sitelang=en`。自動取得は ASUS のみ。 |
| ページ抽出候補の長さ | 16 文字まで | `extractVersionCandidates()` | 数字を含まない候補は捨てる。基準版が無い場合は最大 6 件に絞る。 |
| Electron 初期ウィンドウ | 1180 x 820、最小 360 x 560 | `createWindow()` | `electron/main.js`。 |
| PC 連携 API | 4 関数 | `window.biosmanPC` | `collectLocal`（Windows のみ公開）、`scanUSB`, `fetchText`, `notify`。 |

## 4. 確かめ方

### 4.1 ファイル追加を固定するテストが無いこと

作成前に `tests/` を次の観点で grep した: `FEATURE-MAP`, `readdir`, `readdirSync`, `existsSync`, `statSync`, `README.md`, `LICENSE`, `.github`, `git ls-files`, `file list`, `ファイル一覧`。一致なし。`tests/run-tests.js` は `index.html`、`electron/main.js`、`tests/fixtures/` を読むが、リポジトリ内のファイル一覧や `FEATURE-MAP.md` の不在を不変条件にはしていない。

### 4.2 ロジックテスト全走

```
node tests/run-tests.js
```

このブランチ作成時の実測結果は `176 pass / 0 fail / 0 skipped-absent`（終了コード 0）。テストは版数比較、ASUS API 応答解析、USB スキャン拡張子、SHA-256、最低版ガード、CIM プロパティ同期、保存破損時の退避、JSON 読み込み修復、同 PC 読み取り、fetch ガードと再試行を vm サンドボックスで検査する。

### 4.3 識別子の再確認

例:

```
rg -n 'id="btnAdd"|id="boardForm"|function submitBoardForm|function cmpVer|var STORAGE_KEY' index.html
rg -n 'SCAN_HASH_MAX_BYTES|function scanUSB|function fetchText|biosman:scanUSB' electron/main.js electron/preload.js
```

UI の要素 id は `index.html`、デスクトップ橋渡しの IPC 名は `electron/main.js` / `electron/preload.js` で確認する。表に書いた識別子は作成時に実在確認済みだが、将来変更した場合は地図も同じ変更で更新する。

### 4.4 操作数の再測定

1. `index.html` をブラウザで開く。
2. ブラウザの開発者ツールで `#btnAddFirst` / `#btnAdd` / `#fMachine` / `#fModel` / `#btnBoardSave` が見えることを確認する。
3. 2.1–2.4 の表どおりに操作し、ページを開く・クリック・入力欄への入力・選択変更を 1 操作として数え直す。
4. 更新記録は動的生成される `uCheck0` — `uCheck6` の 7 個を全て入れないと `#btnUpdateConfirm` が有効にならないことを確認する。

このレーンでは実ブラウザ計測をしていないため、2.1–2.4 は設計上の値である。

### 4.5 実行ファイル版の確認

Windows 上で README の開発用起動手順どおり `index.html` を `electron/` にコピーし、`npx electron .` で起動する。確認対象は `#btnScanUsb`、`#btnCheckVer`、`#btnCollectLocal`、OS 通知、USB 実媒体の走査、SHA-256 照合。Linux ブラウザ環境ではこれらは実機未検証。

## 5. 未確認・未検証の項目

- ブラウザ実機での操作数（2.1–2.4 はコードからの設計上の値）。
- Windows 実行ファイル版の起動、`#btnScanUsb` の USB 実走査、`#btnCollectLocal` の同 PC 読み取り、OS 通知。
- 実際の `localStorage` / Electron user-data に入る最大件数・最大容量（アプリ側の明示上限は見つからない）。
- ベンダー公式ページの現行レイアウトに対する `extractVersionCandidates()` の実効抽出率（テストは代表的な HTML 断片のみ）。
- ASUS 公式 API の現在の応答（テストは `tests/fixtures/asus-b650ef.json` の切り詰めた実応答を使用）。
