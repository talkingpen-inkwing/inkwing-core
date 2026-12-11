# S9KE 与 TypeScript 课程站

在线课程：[SN95303 / TypeScript Learn](https://talkingpen-inkwing.github.io/inkwing-core/)。

本目录是 Core 的浏览器教学应用，包含指令说明、受限 TypeScript 课程和可运行的 CPU 实验。课程使用本仓库的 TypeScript 编译器和隔离 S9KE CPU VM；不调用 `rom/sn95303/hle`，不运行板级设备 VM，也不加载原厂 ROM 或固件。

在仓库根目录运行：

```sh
npm ci
npm run build:learn
python3 -m http.server 8766 --bind 127.0.0.1 --directory build/learn
```

打开 <http://127.0.0.1:8766/>。`build:learn` 先从 `vm/s9ke/native/` 构建 WASM，再将课程站生成到 `build/learn/`。生成物位于被 Git 忽略的 `build/`，不会提交到源码仓库。

课程和指令演示面向 Core 当前实现的 S9KE 子集，不代表芯片完整指令集或周期精确硬件行为。各指令的编码和 VM 支持边界见 [`docs/board-test/s9ke-instruction-reference.md`](../docs/board-test/s9ke-instruction-reference.md)。
