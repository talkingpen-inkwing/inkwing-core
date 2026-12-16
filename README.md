# Inkwing Core

Core 提供 SN95302/SN95303（S9KE）教学站、指令参考、示例和回归测试。教学站与命令行示例使用 `@inkwing/compiler@0.1.1` 编译，并用 `@inkwing/engine@0.1.0` 执行。两者的 npm 版本和完整性校验值记录在锁文件中。

## 在线 Learn

[打开 SN95303 / TypeScript 学习站](https://talkingpen-inkwing.github.io/inkwing-core/)。站点由本仓的 GitHub Actions 自动构建并发布，使用隔离 CPU/WASM 教学版，不加载原厂 ROM 或板级固件。

Core 的教学实验在隔离的 S9KE CPU VM 上运行，使用课程源码、指令样例和合成输入。

## 代码分块

| 部分 | 位置 | 内容与边界 |
|---|---|---|
| 指令规格与证据 | `docs/board-test/s9ke-instruction-reference.md`、`docs/board-test/` | 编码、CPU 状态、当前 VM 支持范围及实板证据；未知项保持显式，不从相似芯片推断。 |
| 编译器与编码器 | `@inkwing/compiler`、`@inkwing/engine/compiler/encoder.js` | 编译器处理受限 TypeScript、IR、链接和源码映射，指令编码由 Engine 提供。 |
| CPU VM | `@inkwing/engine/vm/s9ke/` | 引擎包提供 C 真源、stock WASM、身份清单和 JS 夹具；它模拟 CPU 子集，不是整机 VM。 |
| 编译器参考求值器 | `@inkwing/compiler/reference` | 直接求值受限 TypeScript，与编译后的 VM 结果对照。 |
| TypeScript 教学站 | `learn/`、`scripts/build-learn.mjs` | 浏览器中的指令介绍、编译练习和 CPU 实验；调用本仓编译器和隔离 CPU VM，是教学应用，不是另一套 VM。构建产物写入 `build/learn/`。 |
| 样例与回归 | `examples/`、`tests/` | 编译、指令语义、CPU 夹具和课程站的可复现样例/检查。 |

课程站调用 Compiler 生成 S9KE 程序，再用 Engine 执行并核对结果。

原解释器支持的指令和硬件证据范围见[指令参考](docs/board-test/s9ke-instruction-reference.md)；当前不把未验证指令推广为其他芯片的行为。

[S9KE 与 TypeScript 课程站](learn/README.md) 将指令规格、TS 子集、可编辑课程和隔离 CPU 实验放到同一个浏览器入口。页面没有板级固件或 ROM 运行时。

[固定轮数内核示例](examples/advanced/README.md) 演示从目标 TS 显式导入函数，用同一运算比较硬件循环与分支循环的指令数。

Node ≥ 22.18：

```sh
npm ci
npm run check
npm test
npm run compile -- examples/c1/control.ts --out build/control --run
```

最后一条用隔离 PRAM 夹具执行编译结果，与源码解释器对照，预期两者都返回 42。这个例子使用隔离的 PRAM 运行环境。S9KE C 真源、stock WASM 和身份清单来自 `@inkwing/engine`；`npm run build:wasm` 将包内固件资产暂存到被 Git 忽略的 `build/firmware/`。`npm run build:learn` 将两个 npm 包的浏览器模块放到 `build/learn/vendor/@inkwing/`，并生成静态教学站。

## 许可与免责声明

本仓原创内容使用 [MIT License](LICENSE)。协议范围、参考资料、非厂商关联与硬件使用风险见[免责声明](DISCLAIMER.md)。已知外部技术参考及版权边界见[第三方来源说明](THIRD_PARTY_NOTICES.md)；第三方资料或代码仍受其各自许可约束，不因本仓许可证而改变。
