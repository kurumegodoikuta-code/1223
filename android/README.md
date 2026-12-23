# S5 FieldSurvey — Android Native (最新Sokurimo UI + Bluetooth SPP/BLE / FTConnect)

Trimble S5（トリンブルS5）ロボティックトータルステーションを Android 端末から制御するための **Android Kotlin プロジェクト**一式です。

## 特徴

- **最新UIをそのまま搭載**: Vite/React で構築された最新 Sokurimo ベース UI（白基調・現場マップ/CAD・電子野帳・縦横断観測・測設レーダー・点検/対辺・写真メモリンク等）を `WebViewAssetLoader` 経由でオフライン動作させます（国土地理院タイル等のオンライン地図も利用可能）。
- **Bluetooth Classic SPP / BLE GATT 両対応**:
  - Android 12+ (`BLUETOOTH_CONNECT` / `BLUETOOTH_SCAN`) と Android 11以下 (`ACCESS_FINE_LOCATION`) の実行時権限チェックと設定誘導
  - ペアリング済み一覧 + 周囲デバイス（Classic & BLE）の同時スキャン
  - Trimble S5 / Bluetoothシリアルアダプタ向けの **4段階 RFCOMM フォールバック接続**（Secure SPP → Insecure SPP → SDP UUID → RFCOMM Ch.1〜3）および **BLE GATT UART** (NUS / ISSC / HM-10互換) に対応
- **ネイティブファイル保存・カメラ**: SIMA / CSV の Android 端末保存（SAF / 共有シート）と現場カメラ撮影

## 主な構成ファイル

- `app/src/main/java/com/fieldsurvey/s5/MainActivity.kt`: `WebViewAssetLoader` + `AndroidS5Bridge`（Bluetooth/FTConnect/ファイル保存/カメラ連携）
- `app/src/main/java/com/fieldsurvey/s5/transport/S5Transport.kt`: `BluetoothSppTransport`（マルチフォールバック SPP + スキャン）、`BleS5Transport`（GATT UART）
- `app/src/main/AndroidManifest.xml`: Bluetooth / Location / Camera / Internet 権限と `FileProvider`
- `.github/workflows/build-android-apk.yml`: 最新 Web UI を自動ビルドして APK に同梱する GitHub Actions ワークフロー

## 実機インストール手順（GitHub Actions・推奨）

1. このリポジトリを **GitHub** にプッシュします。
2. GitHub リポジトリの **Actions** タブ → **Build Android APK (No Android Studio)** → **Run workflow** を実行します（プッシュ時は自動実行）。
3. 完了後、**Artifacts** の `S5FieldSurvey-debug-apk` をダウンロード・展開し、`app-debug.apk` を Android 端末で開いてインストールします。
4. **上書き更新（アンインストール不要）**: `android/app/debug.keystore`（バイナリが省略される同期環境ではテキスト版の `android/app/debug.keystore.b64` から自動復元）による固定署名（SHA-256: `B4:48:54:40:3F:8D:9D:96:15:12:8D:C5:2A:BE:5E:F4:2D:0A:49:3F:E5:6E:48:43:AF:76:AA:94:C8:A8:27:35`）と時刻ベースの単調増加 `versionCode` により、2回目以降は端末の既存データを保持したまま上書きインストールできます（本対応より前の旧APKが端末に入っている場合のみ、署名鍵が異なるため初回1回だけ完全削除が必要です）。

### 削除後の再インストールでも失敗する場合のチェックポイント
- アンインストール時に「**アプリデータを残す**」にチェックが入っていると旧署名が残り失敗するため、チェックを外して削除してください。
- 端末に**仕事用プロファイル / 複数ユーザー / セキュリティフォルダ**がある場合、そちら側に旧版が残っていないか確認して削除してください。
- GitHub Actions の Artifact は **ZIP ファイルを完全に展開**してから `app-debug.apk` を開いてください（ZIP プレビュー内から直接開くと解析エラーになります）。
- インストール中に **Google Play プロテクト** が警告した場合は「詳細」→「インストールする」を選択してください。
- リポジトリを作り直す等で永続運用したい場合は、GitHub Secrets の `ANDROID_KEYSTORE_BASE64`（任意で `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`）に同じキーストアを設定してください。

## Android Studio でローカルビルドする場合

1. **Android Studio (Koala 2024.1.2 以降推奨)** で、リポジトリ全体ではなく **`android` フォルダ**（`settings.gradle.kts` がある階層）を開きます。
2. Android Studio の SDK Manager で **Android 15 (API 35)** と **JDK 17** が有効になっていることを確認し、Gradle Sync を実行します（`gradle/wrapper/gradle-wrapper.properties` により Gradle 8.9 が自動取得されます）。
3. Web UI を更新した場合は、プロジェクトルートで `npm install && npm run build` を実行し、`dist/` の中身を `android/app/src/main/assets/web/` にコピーしてから **Run** / **Build APK** を実行してください。
