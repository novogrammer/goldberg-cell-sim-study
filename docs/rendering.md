# 描画構成メモ

このドキュメントは、現在の描画実装の前提を短く共有するためのものです。将来の方針や相談メモではなく、現時点の実装事実だけを記載します。

## 概要

- 描画は Three.js の `WebGPURenderer` を前提にしています。
- メインの 3D 実装は [src/render/simulationScene.ts](../src/render/simulationScene.ts) にあります。
- `app` からは [src/render/createSimulationView.ts](../src/render/createSimulationView.ts) の `SimulationView` として扱います。
- HUD や mode 切り替えなどの DOM UI は `ui` 層で扱い、描画ロジックとは分離しています。

## 照明と影

- [simulationScene.ts](../src/render/simulationScene.ts) では、太陽を表す暖色の平行光（強度 3.9）と、間接光を近似する弱い白色の環境光（強度 0.35）を使います。太陽の位置はワールド座標に固定し、日照の計算と同じ [SUN_POSITION](../src/sim/goldberg.ts) を参照します。環境光は惑星全体に均一に当てます。
- 太陽光だけが影を作ります。影の範囲は惑星全体に固定し、2,048 × 2,048 のシャドウマップと PCF で影の縁をぼかします。地形・木・雑草が影を落とし、これらに加えて水面も影を受けます。
- 水面では浅瀬の色が見えるように影の効果を 55% に抑えます。雑草は根元を暗く、先端を明るくしています。

## 大気散乱

- [atmosphere.ts](../src/render/atmosphere.ts) では、大気の外半径を地表の基準半径の 1.35 倍とし、高度に応じて密度を指数関数的に下げます。
- TSL で視線上の 16 点から太陽方向にそれぞれ 3 点を調べ、光の減衰と惑星による遮光を考慮して、レイリー散乱とミー散乱を単一散乱で近似します。大気への入射光は白色とし、方向は地表の太陽光と共通です。
- 背景は `scene.backgroundNode` で大気の奥まで、地表や植生は `scene.fogNode` で描画対象までの散乱を計算します。地平線ほど長く大気を通るため、遠くの地形が青く霞みます。

## 雲と雨脚

- [Clouds.ts](../src/render/Clouds.ts) は各セルの `cloudCover` を基準半径の 1.13 倍の位置に反映します。セルの内接半径に応じて密度を周囲に広げ、隣接セルの寄与を滑らかに重ねます。雲量が多いほど雲が厚く、濃くなります。薄雲が湖を覆い隠さないように、雲量が少ない場所ではノイズによる切れ間を広げます。
- 雲量または降雨量が変わると、96³ の 3D テクスチャを更新します。R に雲の密度、G に雨脚の強さを格納します。細部のノイズは初回に 240³ で生成し、ステップごとに風の累積回転角に合わせて参照位置を動かします。Pause と Paint で停止し、Randomize で初期位置に戻ります。
- 雲層の手前と奥でそれぞれ視線に沿って 24 点を調べ、太陽方向の密度から雲の陰影と地表に落ちる影を求めます。
- `rainfall` が 0.004 以下なら雨脚を表示せず、0.004〜0.017 の間で強さを二次曲線に沿って増やし、以降は一定にします。シミュレーションの降雨量には影響しません。
- 雲の描画時に、雲層の中心から地表の基準半径までの視線を表裏それぞれ 20 点でサンプリングします。各点の真上の雲の濃淡と雨脚の強さから惑星中心へ向かう青灰色の筋を描き、日照に応じて明るさを変えます。個々の雨粒は描きません。
- カメラが近づくと雲と雨脚を透過させます。影は残り、セルの選択判定に雲は含めません。

## 地表と水面

[PlanetSurface](../src/render/PlanetSurface.ts) は地形と水面をそれぞれ 1 枚のメッシュとして生成します。各五角形・六角形を中心から扇状に分割し、各三角形をさらに 2 回細分化します。`frequency=10` では各メッシュが 48,002 頂点、96,000 三角形です。シミュレーションは 1,002 セルのままです。

- セル中心の高さは標高から決めます。共有頂点は周囲 3 セルの高さを補間し、共有辺の中点には両側の高さを反映します。隣接する高地は尾根でつながります。
- セルの輪郭は常時、面取りの形と陰影で表現します。地形と水面の共有辺をセルの平均内接半径の 8% だけ内側に下げ、辺の頂点色を少し暗くします。セル中心の標高や水深、シミュレーションの状態は変わりません。
- 水面の基準半径は 1.12 です。陸と水場の共有辺を水面に合わせ、浅瀬から深みまでを湖底との高低差で色分けします。
- [地表色](../src/render/cellVisualAppearance.ts) に植生、水分、肥沃度、標高、地質を反映します。通常のステップでは地表の頂点色を更新し、標高が変わったときに位置、法線、水面の色を更新します。
- [地表材質](../src/render/surfaceCellMaterial.ts) は土地の色ムラ、水面の明暗と法線を TSL で表現します。roughness は土地が 0.66、水面が 0.15 です。[TSL の実装メモ](tsl-surface-shading-notes.md) も参照してください。

## 植生オブジェクト

- 植生は木と雑草の 2 系統です。
- どちらも `InstancedMesh` を使い、種類ごとに 1 つの geometry を共有します。インスタンス用のバッファは全セルの最大表示数ぶん確保します。
- 木は `ConeGeometry`、雑草は `BoxGeometry` をベースにしています。
- tree / weed の各 `InstancedMesh` は、表示する植生だけを packed instance として保持します。
- instance matrix、instance color、`weedPhase` は動的更新用の buffer として扱います。
- 土地では植生量が 0.22 以上になると木を最大 5 本表示します。
- 雑草は土地の植生量が 0.01 以上で表示され、1 セルあたり最大 36 本です。水場では木も雑草も表示しません。
- セルの縁が見えるように、木と雑草の配置距離を基準レイアウトの 1.18 倍に抑えています。
- 五角形セルでは植生の配置と大きさに 0.9 倍の補正をかけます。
- 植生は所属セルの地表三角形へ投影し、惑星中心から外向きに配置します。接地点の半径はセルと配置番号ごとに保存し、標高が変わったセルとその隣接セルで再計算します。
- 各 instance の位置、傾き、scale、色はセルごとに更新されます。
- mesh、geometry、material、同期、破棄は `VegetationInstances` が所有します。
- weed は TSL の `time` と固定の `weedPhase` instanced attribute を使い、根元を固定したまま個体ごとに位相をずらして頂点を揺らします。
- weed geometry は生成時にY方向へ移動して根元を原点、先端をY=1とし、傾斜とTSL変位の基準を根元に揃えます。
- `weedPhase` は `cell.id` とセル内の weed index から決めるため、packed instance の slot が変わっても同じ weed の位相は変わりません。
- 揺れは GPU の頂点変位で行うため、揺れのために CPU 側で毎フレーム instance matrix を更新する必要はありません。

関連コード:

- [src/render/cellVegetationAppearance.ts](../src/render/cellVegetationAppearance.ts)
- [src/render/vegetationMaterial.ts](../src/render/vegetationMaterial.ts)
- [src/render/VegetationInstances.ts](../src/render/VegetationInstances.ts)

## 一時停止中の描画

[アプリの描画ループ](../src/app.ts) は Pause 中や Paint 中も動きます。セルの自動更新が止まっていても、TSL の `time` を使う水面の波と雑草の揺れは続きます。

## 選択表示とピッキング

地形と水面に対して raycast し、手前の三角形の `faceIndex` から元のセル ID を得ます。両メッシュの三角形の並びは同一です。湖岸と選択位置がずれないよう、水面の波は頂点位置を動かさずに表現します。

[SurfaceSelectionOverlay](../src/render/SurfaceSelectionOverlay.ts) は地表または水面の少し上に、セルの境界に沿った閉じた折れ線を描きます。選択中のセルでは hover の線を隠します。

## Test Hook

[AppController](../src/app.ts) は起動時に `window.__goldbergTestState` を設定し、破棄時に削除します。カメラの位置取得・回転・ズームのほか、描画領域内の操作可能な座標の取得、ペイントモードやブラシの切り替え、連続ペイント、選択セルや地形の取得ができます。

[Playwright のテスト](../tests/app.spec.ts) では、閲覧時の回転・ズームにこのフックを使います。ペイント時は canvas にポインターイベントを送り、ドラッグ前後でカメラ位置が変わらないことを確認します。

## WebGPU 依存

- renderer は `three/webgpu` から import しています。
- Inspector addon は通常時のみ有効化し、`navigator.webdriver` 環境では無効にしています。
- これは E2E 実行時の不安定化を避けるためです。

## 現在の draw call 構成の概略

- 背景: 大気を含めて 1 draw call
- 雲と雨脚: 雲層の球の裏面と表面で 2 draw call
- 地表: land / water の 2 draw call
- 植生: 木 / 雑草の 2 draw call
- overlay: hover / selected の 2 draw call
- 太陽光のシャドウマップ用に、地形・木・雑草を追加で描画します。

つまり、セル数が増えても draw call 数をセル数に比例させない構成を優先しています。
