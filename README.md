# ZeroBG

Hugging Face Transformers.js を使用して画像/動画から背景を除去します。推論はすべてローカルで完結します。

## 特徴
- 複数のモデルを切り替え可能
- 複数画像の入出力に対応
- WebGPU対応
- `coi-serviceworker` による WASM マルチスレッド対応
- 外部CDNに依存しない自前GIFコーデックと、MP4動画に対応
- Matting処理による高精度化
- (実験的) Depthモデルによる深度推定結果を重ね合わせることで、一部のケースで精度向上

## BEN3の使い方
`Main Model` で `BEN3` を選び、`Device` で `WEBGPU` または `WASM` を選択します。
初回の処理時に[公式の公開版BEN3](https://huggingface.co/PramaLLC/BEN3)（ONNX、約432 MB）をダウンロードします。画像や動画はブラウザ内で処理します。

公開版では、各フレームについて3つの候補から評価スコアが最も高いマスクを使います。商用版のマスク融合機能は含まれません。

## デモ
[GitHub Pages](https://os-software-jp.github.io/ZeroBG/)
