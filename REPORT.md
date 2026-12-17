# REPORT — BIOSMAN SSRF ガードの SRv6 / 特殊用途 IPv6 点検（第68波）

## 状態と対象

- 状態: 完了（実装・検証・コミット・push 済み）
- 対象: `shizukutanaka/BIOSMAN`、worktree `/home/hatch/workspace/tmp-work/biosman-srv6-work`
- ブランチ: `lane/biosman-srv6-guard`
- 基点: `d3ec373`（PR #14 取り込み後）
- 変更コミット:
  - `82f25f0` `patrol: add regressions for non-global IPv6 guard gaps`
  - `a9ccb69` `patrol: block SRv6 and dummy IPv6 prefixes`

## 結論

- 申し送りどおり、pristine 実装では `ipBlocked('5f00::1') === false` であり、`5f00::/16`（SRv6 SIDs、RFC 9602、IANA Globally Reachable=False）は SSRF ガードを素通りしていた。
- IANA IPv6 Special-Purpose Address Registry の同型範囲をあわせて probe したところ、`100:0:0:1::/64`（Dummy IPv6 Prefix、RFC 9780、Globally Reachable=False）も pristine 実装を素通りしていた。
- この 2 範囲だけを、既存実装と同じく IPv6 を 8 個の 16bit group に展開した後の範囲判定でブロックするよう是正した。
- 修正後は両範囲の先頭・代表値・終端・大文字/展開形/ゾーン付き表記がブロックされ、隣接範囲と通常のグローバル IPv6 アドレスは従来どおりブロックされない。
- テスト総数は 184 件から 190 件へ増え、減っていない。

## pristine 実測方法

- 方法: `git show HEAD:electron/main.js`（基点時点の production コード）から `function ipBlocked` をそのまま抽出し、Node.js `vm` で評価して IP literal を直接入力した。
- 表の意味:
  - `pristine=true`: 基点実装でブロック済み
  - `pristine=false`: 基点実装でブロックされず素通り
  - `fixed=true/false`: 修正後の同じ実測
- IANA レジストリは `iana-ipv6-special-registry-1.csv` を 2026-12-18 に取得して照合した。

## pristine / fixed 実測表

| 対象 | probe 入力 | pristine | fixed |
|---|---|---:|---:|
| `::1/128` Loopback | `::1` | true | true |
| `::/128` Unspecified | `::` | true | true |
| `::ffff:0:0/96` mapped public embedded IPv4 | `::ffff:8.8.8.8` | false | false |
| `::ffff:0:0/96` mapped private embedded IPv4 | `::ffff:10.0.0.1` | true | true |
| `64:ff9b::/96` NAT64 public embedded IPv4 | `64:ff9b::808:808` | false | false |
| `64:ff9b::/96` NAT64 private embedded IPv4 | `64:ff9b::a00:1` | true | true |
| `64:ff9b:1::/48` local-use public embedded IPv4 | `64:ff9b:1::808:808` | false | false |
| `64:ff9b:1::/48` local-use private embedded IPv4 | `64:ff9b:1::a9fe:a9fe` | true | true |
| `100::/64` Discard-Only | `100::1` | true | true |
| `100:0:0:1::/64` Dummy IPv6 Prefix | `100:0:0:1::1` | **false** | **true** |
| `100:0:0:1::/64` Dummy end | `100:0:0:1:ffff:ffff:ffff:ffff` | **false** | **true** |
| dummy の直上隣接 | `100:0:0:2::` | false | false |
| `2001::/32` TEREDO | `2001::1` | true | true |
| `2001:1::1/128` PCP anycast | `2001:1::1` | true | true |
| `2001:1::2/128` TURN anycast | `2001:1::2` | true | true |
| `2001:1::3/128` DNS-SD anycast | `2001:1::3` | true | true |
| anycast 3 件の直上隣接 | `2001:1::4` | false | false |
| `2001:2::/48` Benchmarking | `2001:2::1` | true | true |
| `2001:3::/32` AMT | `2001:3::1` | true | true |
| `2001:4:112::/48` AS112-v6 | `2001:4:112::1` | true | true |
| `2001:10::/28` deprecated ORCHID | `2001:10::1` | true | true |
| `2001:20::/28` ORCHIDv2 | `2001:20::1` | true | true |
| `2001:30::/28` DET | `2001:30::1` | true | true |
| `2001:db8::/32` Documentation | `2001:db8::1` | true | true |
| `2002::/16` 6to4 public embedded IPv4 | `2002:808:808::` | false | false |
| `2002::/16` 6to4 private embedded IPv4 | `2002:a00:1::` | true | true |
| `2620:4f:8000::/48` Direct Delegation AS112 | `2620:4f:8000::1` | false | false |
| `3fff::/20` Documentation | `3fff::1` | true | true |
| `5f00::/16` SRv6 start | `5f00::` | **false** | **true** |
| `5f00::/16` SRv6 sample | `5f00::1` | **false** | **true** |
| `5f00::/16` SRv6 end | `5f00:ffff:ffff:ffff:ffff:ffff:ffff:ffff` | **false** | **true** |
| `5f00::/16` uppercase | `5F00::1` | **false** | **true** |
| `5f00::/16` expanded | `5f00:0000:0000:0000:0000:0000:0000:0001` | **false** | **true** |
| SRv6 の直前隣接 | `5eff:ffff:ffff:ffff:ffff:ffff:ffff:ffff` | false | false |
| SRv6 の直上隣接 | `5f01::` | false | false |
| `fc00::/7` Unique-Local | `fd00::1` | true | true |
| `fe80::/10` Link-Local | `fe80::1` | true | true |
| `ff00::/8` Multicast | `ff02::1` | true | true |
| 通常のグローバル IPv6 | `2001:4860:4860::8888` | false | false |
| 通常のグローバル IPv6 | `2606:4700:4700::1111` | false | false |

追加の表記ゆれ probe（`pristine -> fixed`）:

| probe 入力 | pristine | fixed |
|---|---:|---:|
| `5f00::1%eth0` | false | true |
| `5F00:0000:0000:0000:0000:0000:0000:0001%zone` | false | true |
| `100:0:0:1::1%eth0` | false | true |

## 修正内容

### production コード

`electron/main.js` の `ipBlocked` に、既存の特殊用途範囲と同じ group 展開後判定として次の 2 条件を追加した。

1. `100:0:0:1::/64`: 先頭 4 group が `0100:0000:0000:0001` の場合にブロック
2. `5f00::/16`: 先頭 16bit（第 1 group）が `0x5f00` の場合にブロック

どちらも `/16`・`/64` の厳密な範囲判定であり、隣接範囲を巻き込まない。IPv6 入力は既存実装どおり小文字化・`::` 展開・IPv4 埋め込み変換・ゾーン除去を通るため、短縮形、完全形、大文字、ゾーン付き表記にも同じ判定が効く。

### 回帰テスト

`tests/run-tests.js` に 6 件追加した。

- ブロック確認 4 件:
  - `100:0:0:1::`
  - `100:0:0:1:ffff:ffff:ffff:ffff`
  - `5f00::`
  - `5f00:ffff:ffff:ffff:ffff:ffff:ffff:ffff`
- 隣接範囲を過剰ブロックしない確認 2 件:
  - `100:0:0:2::`
  - `5f01::`

## 検証結果

実際に実行したコマンドと結果:

1. 基点そのまま: `node tests/run-tests.js`
   - `184 pass / 0 fail / 0 skipped-absent`
2. 追加した回帰テストを pristine production コードへ適用した負の確認
   - pristine の `electron/main.js` を `/tmp` の検証用コピーに置き、今回追加済みの `tests/run-tests.js` を実行
   - `186 pass / 4 fail / 0 skipped-absent`
   - 失敗した 4 件は、追加した `100:0:0:1::/64` と `5f00::/16` のブロック確認そのものだった。隣接範囲の 2 件は pristine でも期待どおり通過した。
3. 修正後: `node tests/run-tests.js`
   - `190 pass / 0 fail / 0 skipped-absent`
4. 構文確認:
   - `node --check electron/main.js` 成功
   - `node --check tests/run-tests.js` 成功

テスト件数は 184 -> 190 で、減少していない。assertion の削除、skip、mock による失敗隠蔽はしていない。

## 到達可能範囲の判定が変わっていないこと

修正後 probe で次が変わっていないことを確認した。

- 通常のグローバル IPv6（`2001:4860:4860::8888`、`2606:4700:4700::1111`）は false のまま
- SRv6 の直前 `5eff:...` と直上 `5f01::` は false のまま
- Dummy IPv6 Prefix の直上 `100:0:0:2::` は false のまま
- `2001:1::4` は false のまま
- IPv4-mapped / NAT64 / 6to4 の public embedded IPv4 は false のまま、private embedded IPv4 は true のまま
- `2620:4f:8000::/48`（IANA 上 Globally Reachable=True）は false のまま

## 選ばなかった案と理由

1. **`5f00::/16` を広い nibble 単位や近似範囲で雑にブロックする案**
   - 却下。`5f01::/16` 以下の隣接範囲や将来割当てを巻き込み、到達可能範囲の判定を変える恐れがあるため。`/16` は第 1 group がちょうど `0x5f00` の範囲だけである。
2. **`100::/64` と `100:0:0:1::/64` をまとめてもっと広くブロックする案**
   - 却下。両者は連続した別 `/64` だが、`100:0:0:2::/64` 以降まで巻き込まないよう、既存作法どおり厳密な先頭 4 group を見る形にした。
3. **IANA の親エントリ `2001::/23` を一括ブロックする案**
   - 却下。配下には Globally Reachable=True の service/identifier 系エントリや既存の個別判断があり、一括ブロックは到達可能範囲を新たに遮断し得るため。
4. **`2620:4f:8000::/48` など Globally Reachable=True の範囲をこのレーンで新たにブロックする案**
   - 却下。レーン前提「到達可能な範囲を新たにブロックする変更はしない」に反するため。probe 結果は報告に留めた。
5. **`64:ff9b:1::/48` の public embedded IPv4 をこのレーンで遮断する案**
   - 却下。IANA 上は Globally Reachable=False だが、既存実装は埋め込まれた IPv4 の性質を見て public embedded IPv4 を許可しており、それを明示する回帰テストが既に存在する。これは翻訳機構の到達可能性に関する製品判断なので、推測で変更しなかった。
6. **新しい IP 解析依存を入れる案**
   - 却下。依存定義はレーンの正の範囲外であり、既存の group 展開で今回の 2 範囲は厳密に表現できたため。

## 暗黙の不変条件

- `fetchText` は引き続き `http:` / `https:` のみを対象とする。
- 初回 URL と各 redirect hop で宛先検査する構造は変えていない。
- ホスト名解決結果の全アドレスを検査する構造は変えていない。
- 通常の public IPv4 / IPv6 宛ての取得を広げたり狭めたりしていない。
- IPv4-mapped / NAT64 / 6to4 について、埋め込み IPv4 を見る既存 semantics は変えていない。
- `64:ff9b:1::/48` の public embedded IPv4 を許可する既存テストの意味を変えていない。
- 今回の追加判定は IPv6 の厳密な special-purpose prefix だけであり、隣接範囲を blanket block しない。
- README、version、依存定義、CI 定義、UI、BIOS 取得の他経路には触れていない。

## 自己レビュー

- 境界計算を再確認した。`5f00::/16` の終端は `5fff:...` ではなく `5f00:ffff:ffff:ffff:ffff:ffff:ffff:ffff` であり、実装は第 1 group の完全一致になっている。
- `100:0:0:1::/64` の終端 probe は 8 group の正しい IPv6 表記 `100:0:0:1:ffff:ffff:ffff:ffff` で確認した。
- 両修正とも group 展開後に判定するため、大文字、完全形、短縮形、ゾーン付き表記で差が出ないことを probe で確認した。
- 既存コードでは IPv6 link-local / ULA / multicast の一部が group 判定ではなく後段の文字列判定に依存しているが、今回追加した 2 範囲は group 判定なのでその既存作法差の影響を受けない。
- `FEATURE-MAP.md` には `176 pass` という既存の記述があるが、これは今回の基点時点ですでに実測 184 pass とずれていた。レーンの正の変更範囲に `FEATURE-MAP.md` が含まれなかったため更新していない。今回の最終実測は 190 pass である。

## 未検証 / 残っている制限

- Electron を実機起動した統合確認、Windows 実機での確認、実ネットワークへの発信確認はしていない。検証は Node.js `vm` ベースの既存テストハーネスと `ipBlocked` 直接 probe である。
- DNS rebinding そのものや実際の名前解決挙動は、既存ハーネスの stub 範囲を超えて検証していない。
- IANA レジストリの将来変更は今回の静的判定だけでは追従しない。

## ループへの還元

### 分類

- 分類: 特殊用途アドレスレジストリ追従漏れ / denylist 列挙の drift。
- PR #14 で埋め込み IPv4 の正規化漏れを直した後、IPv6 leaf prefix 側の未カバー範囲が残っていたもの。今回は実測で確認できた非到達 leaf prefix だけを修正した。

### 再発点検

- IANA IPv6 Special-Purpose Address Registry の現行行を代表値 probe と照合した。
- 既にブロック済みの範囲、embedded IPv4 によって判断する翻訳範囲、Globally Reachable=True で製品判断が必要な範囲は修正対象から分けた。
- 今回修正した 2 件以外に、「Globally Reachable=False で、既存の製品判断と矛盾せず、厳密に追加できる未カバー leaf prefix」は確認できなかった。

### 次の種

1. IANA 特殊用途レジストリと `ipBlocked` の差分を定期的に probe する小さな自動点検を作る。ただしレジストリ行を機械的に全面ブロックするのではなく、embedded IPv4・Globally Reachable・既存製品判断を分類して扱う。
2. `64:ff9b:1::/48` の public embedded IPv4 を許可し続けるかを製品判断として見直す。IANA 上は Globally Reachable=False だが、既存テストが許可を明示しているため、このレーンでは変更しなかった。
3. `2620:4f:8000::/48`（Direct Delegation AS112、Globally Reachable=True）のように Web server ではないが到達可能な service address を block 対象に含めるかは、到達可能範囲を遮断する製品判断として別途扱う。

## git 状態

- production / test の変更は 2 コミットとしてブランチに積み、push できた。
- 本レポートと `LANE-CHECKPOINT.md` をレーン成果物として追加した。
- PR は作成しない。main へ直接 push しない。
