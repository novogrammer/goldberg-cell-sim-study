# TSL Surface Shading Notes

[surfaceCellMaterial.ts](../src/render/surfaceCellMaterial.ts) の現行実装と、土地の法線を試作した際の注意点をまとめます。

## 現在の実装

- **土地** — ワールド座標をもとに、広域と細部のノイズを混ぜて色ムラを作ります。地形の起伏は CPU 側で標高から生成します。`normalNode` は上書きせず、roughness は 0.66 で固定します。
- **水面** — 惑星のローカル座標と `time` から 3 つの正弦波を合成し、法線計算用の波高を求めます。明暗には別の 2 つの正弦波を使います。水深に応じて波の勾配と明暗を同じ倍率で調整します。roughness は 0.30、metalness は 0 です。
- **水面の法線** — `normalLocal` から接線と従法線を作り、各方向に ±0.02 離れた位置の波高から中心差分で勾配を求めます。そこから求めたローカル空間の法線を `transformNormalToView` でビュー空間に変換して `normalNode` に設定します。
- **空の反射** — ビュー空間の波の法線と `positionViewDirection` の内積で Schlick 近似（正面反射率 0.02）を計算します。太陽高度はワールド空間で惑星中心から水面へ向かう方向と太陽方向の内積から求めます。近似した空の色に反射率、日照と面取りの明度を掛け、`emissiveNode` で直射光とは別に加算します。

## 土地の法線を試作したときの注意点

以下は土地の色ムラから法線も生成する試作の記録です。複雑さと保守コストを考慮し、現行の土地には採用していません。

- `material.normalNode` を組み立てる時に `normalWorld` や `normalView` をそのまま参照しない。
- `normalWorld` / `normalView` は最終的に `material.normalNode` を読む経路に入るため、自己参照になりうる。
- 自己参照が入ると、`heightScale = 0` のように見えても見た目の法線が壊れることがある。

安全な基準法線としては次を使う。

- `normalViewGeometry`
- `normalWorldGeometry`

これらは「元の geometry + instance transform」由来の法線として扱いやすい。

### InstancedMesh と法線

- 今回の `InstancedMesh` は `Matrix4.compose(position, rotation, scale)` で素直に回している。
- `visible` 時の scale は `1, 1, 1` で、非一様スケールは使っていない。
- この条件では、法線の破綻原因は `InstancedMesh` 自体より `normalNode` 側を先に疑うべき。

### procedural height から法線を作る方針

- `land` は色ムラ用ノイズと同じ `positionWorld` ベースのノイズを height としても使える。
- ただし height 値そのものではなく、height の勾配から法線を作る必要がある。
- 勾配は `positionWorld +/- tangent * delta` と `positionWorld +/- bitangent * delta` の再サンプルで取る。
- tangent / bitangent は `normalWorldGeometry` を基準に world space で組み立てる。

実装方針:

1. `baseWorldNormal = normalWorldGeometry.normalize()`
2. `baseWorldNormal` から tangent / bitangent を作る
3. world space でノイズを再サンプルして slope を求める
4. `vec3(-dH/dT, -dH/dB, 1)` を local height normal として正規化する
5. tangent / bitangent / base normal で world normal に戻す
6. 最後に弱めに blend する

### 強さ調整の指針

- まず `heightScale` を小さくする
- 次に `mix(baseWorldNormal, perturbedWorldNormal, blend)` の `blend` を小さくする
- `sampleOffset` は勾配の見え方を変える。大きいほど広い起伏、小さいほど細かい起伏になる

土地の試作時に使った設定例です。

- `sampleOffset = 0.035`
- `heightScale = 0.05`
- `blend = 0.35`

### 見た目の切り分け手順

1. `material.normalNode = normalViewGeometry` に戻して基準状態を確認する
2. それで正常なら、法線摂動の問題だと判断する
3. そこから自己参照しない法線経路で少しずつ戻す
