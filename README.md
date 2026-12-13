# Goldberg多面体セルシミュレーション

Goldberg多面体上でセルシミュレーションを行うブラウザ実装です。状態変化を検証するだけでなく、眺めていられるプログラムとして育てていくことを目標にしています。

正二十面体を細分化したメッシュの各頂点に、双対メッシュの 1 セルが対応します。ブラウザでは `frequency=10` の 1,002 セル（五角形 12 個、六角形 990 個）を使います。Three.js の `WebGPURenderer` でセルの標高から連続した地形と湖を描き、植生量に応じて木と雑草を表示します。

公開ページ:
https://novogrammer.github.io/goldberg-cell-sim-study/

## モデル概要

- 五角形セルは除外せず、通常セルと同じ配列に含めて扱います。
- 標高が 0.30 未満なら水場（`water`）、それ以外は土地（`land`）です。初期配置は水場 302 セル、土地 700 セルです。地形は自動では変わりません。
- 湖と陸から蒸発した水蒸気は、雲とともに東へ移動します。湿った空気では雲ができ、乾いた空気では雲が水蒸気に戻ります。雲量が閾値を超えると雨が降り、地表の水分が増えます。
- 各ステップで水分、植生、肥沃度を順に更新します。水場から周囲に水分が広がり、適度に湿った土地で植生が育ちます。乾燥や過湿は成長を妨げます。

## 操作

- **View** — ドラッグで回転、スクロールでズームします。セルをクリックすると、地形、水分、植生、隣接する水場の割合、肥沃度、標高、地質、雲量（Cloud Cover）、水蒸気量（Water Vapor）を確認できます。肥沃度は初期値とそこからの増減で表示します。
- **Auto Rotate** — 自動回転を切り替えます。起動時はオフです。
- **Pause / Play / Step** — 自動更新を停止・再開したり、1 ステップ進めたりできます。更新速度は毎秒 1〜24 ステップで、初期値は 6 です。
- **Paint** — 自動更新とカメラ操作が止まります。ブラシで `water` または `land` を選び、クリックやドラッグで塗り替えます。View に戻ると編集前の再生状態に戻ります。
- **Randomize** — **ペイントした地形と変化した肥沃度は初期状態に戻ります。** 土地の植生と水分を新しいシードで再設定し、雲量と水蒸気量は初期分布に戻します。

詳しくは [シミュレーションモデル](docs/simulation-model.md)、[描画構成](docs/rendering.md)、[ロードマップ](docs/roadmap.md) を参照してください。変更時の指針は [AGENTS.md](AGENTS.md) にあります。

## 構成メモ

- `app`: アプリ全体の進行役です。state を持ち、UI と 3D 表示を結線します。
- `sim`: メッシュの生成、環境の更新、更新タイミングの計算を扱います。
- `ui`: HUD と `viewport` などの DOM UI を扱います。`viewport` は 3D を表示するための UI 領域です。
- `editor`: セル状態の変更やペイント適用など、データ更新ロジックを扱います。
- `render`: Three.js による描画を扱います。`simulationScene` は 3D の中身、`createSimulationView` は app から見た薄い橋渡しです。

## セットアップ

[.node-version](.node-version) では Node.js 22 系を指定しています。

```bash
npm install
```

## 開発

```bash
npm run dev
```

Vite の開発サーバーが立ち上がります。

## テスト

- `npm run test:unit` — Vitest でメッシュの位相、環境の更新、編集、描画用データ、UI を検証します。
- `npm run test:e2e` — Playwright の Chromium で画面表示、カメラの回転とズーム、ペイント中のカメラ固定と標高の変化を確認します。初回は必要に応じて `npx playwright install chromium` を実行してください。
- `npm test` — 単体テストの後に E2E テストを実行します。

GitHub Actions では [Playwright Tests](.github/workflows/playwright.yml) を手動で実行します。

## ビルド

```bash
npm run build
```

## 現状の制約

- 現在のアプリ表示は `frequency=10` ですが、生成器自体は `createGoldbergMesh(frequency)` で可変です。
- 水場は固定セルで、まだ移動や拡散はしません。
