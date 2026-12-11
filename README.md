# Inkwing Core

## 目的与目标

`inkwing-core` 是 SN95302/SN95303（S9KE）芯片级的原生核心仓库。目标是把指令语义、编码/编译、CPU 执行模型和证据边界维护在同一个可复现的源码基线上，并提供一个可交互的 TypeScript/S9KE 学习入口。教学站、编译器、CPU VM 和芯片 ROM 契约应围绕同一套指令定义协同演进。

## 在线 Learn

[打开 SN95303 / TypeScript 学习站](https://talkingpen-inkwing.github.io/inkwing-core/)。站点由本仓的 GitHub Actions 自动构建并发布，使用隔离 CPU/WASM 教学版，不加载原厂 ROM 或板级固件。

Core 的边界止于芯片和固定 ROM 接口：它不实现某一支点读笔的完整板级/产品行为，也不携带原厂 ROM、固件或点读包。MMC-v2 板型、固件构建和整机设备 VM 属于 `inkwing-platform`。不能把 Core 的 CPU VM 或 ROM HLE 称为完整 MMC 固件 VM。

## 代码分块

| 部分 | 位置 | 内容与边界 |
|---|---|---|
| 指令规格与证据 | `docs/board-test/s9ke-instruction-reference.md`、`docs/board-test/` | 编码、CPU 状态、当前 VM 支持范围及实板证据；未知项保持显式，不从相似芯片推断。 |
| 编译器与编码器 | `compiler/`、`scripts/s9c.mjs` | 受限 TypeScript 前端、IR、S9KE 编码、链接与源码映射；不是 CPU 执行器。 |
| CPU VM | `vm/s9ke/native/`、`vm/s9ke/` | C 是 CPU 语义真源，构建成 WASM 供隔离执行；JS 夹具负责装载编译函数、检查 ABI/栈和结果。它模拟 CPU 子集，不是整机 VM。 |
| 编译器参考求值器 | `compiler/reference.ts` | 直接求值受限 TS，用于和编译后的 VM 结果对照；它不是 S9KE CPU VM。 |
| SN95303 固定 ROM 契约/HLE | `rom/sn95303/` | ROM 身份、入口 ABI 和板无关服务行为的显式模型；不是 ROM 本体，也不等同于 CPU 指令执行或某板整机 HLE。 |
| TypeScript 教学站 | `learn/`、`scripts/build-learn.mjs` | 浏览器中的指令介绍、编译练习和 CPU 实验；调用本仓编译器和隔离 CPU VM，是教学应用，不是另一套 VM。构建产物写入 `build/learn/`。 |
| 样例与回归 | `examples/`、`tests/` | 编译、指令语义、CPU 夹具和课程站的可复现样例/检查。 |

各层关系可概括为：`learn → compiler → 编译后的 S9KE 程序 → CPU VM`；`rom/sn95303` 为编译器和板级运行时提供固定 ROM 接口契约。板级与产品级 VM 在 Core 之外。

原解释器支持的指令和硬件证据范围见[指令参考](docs/board-test/s9ke-instruction-reference.md)；当前不把未验证指令推广为其他芯片的行为。

`rom/sn95303/` 保存固定 ROM profile/接口目录和若干 HLE 行为模型，不包含 ROM 二进制。它是 Core 中额外保留的芯片/ROM 兼容层；第一阶段教学站不加载它，也不运行原厂固件。

[S9KE 与 TypeScript 课程站](learn/README.md) 将指令规格、TS 子集、可编辑课程和隔离 CPU 实验放到同一个浏览器入口。页面没有板级固件或 ROM 运行时。

[固定轮数内核示例](examples/advanced/README.md) 演示从目标 TS 显式导入函数，用同一运算比较硬件循环与分支循环的指令数。

Node ≥ 22.18：

```sh
npm ci
npm run check
npm test
npm run compile -- examples/c1/control.ts --out build/control --run
```

最后一条用隔离 PRAM 夹具执行编译结果，与源码解释器对照，预期两者都返回 42。它不验证芯片冷启动。板级冷启动在 `inkwing-platform` 验证。S9KE C VM 真源位于 `vm/s9ke/native/`；WASM 和身份清单由 `npm run build:wasm` 生成到被 Git 忽略的 `build/firmware/`。构建及课程站需要可链接 wasm32 的 Clang 和 Python 3；课程网站也由 `npm run build:learn` 输出到忽略的 `build/learn/`。

## 许可与免责声明

本仓原创内容使用 [MIT License](LICENSE)。协议范围、参考资料、非厂商关联与硬件使用风险见[免责声明](DISCLAIMER.md)。已知外部技术参考及版权边界见[第三方来源说明](THIRD_PARTY_NOTICES.md)；第三方资料或代码仍受其各自许可约束，不因本仓许可证而改变。
