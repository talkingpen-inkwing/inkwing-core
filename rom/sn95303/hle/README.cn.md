# SN95303 ROM HLE 模型

本目录是针对一个固定 SN95303 ROM profile 的**部分宿主模拟模型**。它不包含 ROM 字节、不执行 ROM 镜像，也不直接驱动芯片的电气外设。当前 profile 记录 ROM 身份哈希，`hardwareValidated` 为 `false`。

## 当前模拟范围

| 范围 | 源码 | 当前模型 | 宿主输入与边界 |
|---|---|---|---|
| 调用帧与分发 | `frame.ts`、`dispatcher.ts` | 读取 far-call 参数、写入已观察的原始结果、以 `RETFF` 返回；未知入口或未注册处理器会严格报错。 | 调用方必须提供 handler map；dispatcher 本身不实现表中的 ROM 函数。 |
| SD/FAT 文件服务 | `sd.mjs`、`sd-abi.ts`、`fat-directory.mjs`、`file-modes.mjs` | 部分卡初始化、扇区读写、FAT16 目录/文件操作和已观察的打开模式。 | 需要注入虚拟 SD/块设备和客体内存；它不是 SD 控制器，也不是完整文件系统规范。 |
| MP3 服务边界 | `audio.mjs`、`mpeg.mjs` | 部分 Start/Process/Status/Stop 行为、MPEG 帧查找、客体回调/块检查和独立输出校验。 | 需要存储层、块校验器和完整输出校验器；未实现原生 HFD/Huffman/PCM 解码或 DAC 时序。 |
| WAV 播放 | `wav.mjs` | 部分 WAV/IMA-ADPCM 播放状态和客体输出回调。 | 需要客体私有文件句柄及注入的初始化/停止回调；没有原生 DAC 或实时时序模型。 |
| 录音 | `recording.mjs`、`recording-ima.mjs` | 部分 ADC FIFO/ISR 桥、IMA-ADPCM 编码和 WAV 文件写出。 | 需要客体内存、文件操作和中断输入；不模拟硅片 ADC 精度及时序。 |
| 光学输入输出 | `optical.mjs` | 在已解码帧边界模拟部分 ROM helper、排队四个 word 的输入帧及可选兼容 peer 响应。 | 需要已初始化 GPIO 和逻辑 peer；不模拟线级信号或位时序。 |
| 延时 | `delay.mjs`、`service-delay.mjs` | 部分延时调用的指令行为和 watchdog 刷新计数。 | 指令数不等于墙钟时间或周期精确时序。 |

其余 helper 用于解析 FAT 目录项和文件名，不是独立 ROM 服务。

## 覆盖边界

`services.ts` 是精选的 34 个命名入口，不是完整 ROM 符号/API 清单。`sd-abi.ts` 另行记录 40 个存储相关入口描述；登记地址和参数字数**不代表已有 HLE**。原厂 ROM 中还有大量未列入这些表的内部函数和调用路径。

dispatcher 只调用调用方显式提供的 handler。例如 `inkwing-platform` 的 MMC-v2 服务 HLE 没有注册 `services.ts` 中的所有入口；其 handler map 未注册 `audio.dacIsr`、`file.error`、`file.seek` 和 `optical.read64`。其他运行路径可能通过独立 hook 实现部分行为，因此覆盖情况必须注明具体 runtime/profile。

某个 HLE 调用通过，只表示在注入条件下该调用模型返回了预期结果；不能据此声称完整 MMC 固件兼容、任意 ROM 兼容、原生 codec 输出、芯片时序或实物行为通过。未支持的调用必须明确暴露并 fail closed。

## 与教学站的关系

当前 `learn/` 使用编译器、源码参考求值器和隔离 S9KE CPU 夹具，不加载本 HLE 层。若增加 ROM 调用课程，需要新增并明确标注的 mock/HLE 夹具，不能让读者误以为正在运行原厂 ROM。
