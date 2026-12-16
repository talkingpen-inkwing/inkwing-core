# S9KE 当前 VM 指令参考

本文面向需要读 S9KE 反汇编、编写隔离夹具或判断 VM 能否执行某段代码的读者。
它描述的是 `@inkwing/engine/vm/s9ke/native/s9ke.c` 实际接受的编码，不把同名 CPU、
旧研究核心或外部反汇编器的猜测当成当前行为。

> **范围**：本文描述 Core 中的软件 VM 当前实现的 S9KE 指令子集，不是芯片完整
> 编程手册或周期精确模型。VM 支持不代表已验证所有硅片行为、时序、中断或外设。

## 1. 快速判定

| 类别 | 当前默认 VM | 可选研究模式 | 受限指令片段 |
|---|---|---|---|
| 标量运算、逻辑、位操作、装载、访存、栈、跳转/调用 | 支持；下文列出精确形式 | — | 只接受 profile 0/1/2 的子集 |
| `Do0/Do1`、`Loop0/Loop1` | 支持已实测的有界生命周期；未覆盖控制流会停止 | — | profile 2；危险生命周期仅 profile 5 的两个固定序列 |
| MAC / MacE / EMAC | 全部 `S9_UNSUPPORTED` | `S9_ALLOW_DSP` 启用较宽的普通 MAC 软件模型；MacE/双取数另有已测配置守卫 | profile 3/4 的固定 opcode 集合，不代表 VM 全部接受范围 |
| 未说明的 shift type 0、Jcc 条件 15、ICE、DisSPSW、未知 `FCxx` | 严格停止 | 无通用放宽 | 不接受 |

当前核心不是周期精确 SoC。程序地址和 PC 都以 **16-bit word** 为单位；文件偏移才是
byte。寄存器编号为 `X0, X1, R0, R1, Y0, Y1, MR0, MR1`。主要状态位位于 SSF
（System Status Flag，见 SONiX SN95302FG/SN95303FG Programming Guide v1.00 §3.3.2）：

| 位 | 名称 | 含义 |
|---:|---|---|
| 0 | ZF | 结果为 0 |
| 1 | NF | 结果 bit15 |
| 2 | CF | 进位；减法中为“无借位” |
| 3 | AV | 16-bit 算术/已测逻辑溢出位 |
| 4 | MV | MAC 累加器溢出 |
| 5 | IV | 索引更新越过 16-bit 边界 |

## 2. 控制流

| 编码 | 指令/变体 | 当前 VM 语义 | 通用片段 |
|---|---|---|---|
| `0xxx..7xxx` | `Call addr15` | 压入一字返回低地址；默认跳到 bank 0 的低 32K word。`S9_SHORT_CALL_BANK` 才保留当前 bank；bank 规则仍有文档歧义 | 否 |
| `8ddd` | `Jmp rel12` | 相对下一条指令，12-bit 有符号 word 位移 `-2048..2047` | 否 |
| `9cdd` | `Jcc rel8` | 相对下一条指令，8-bit 有符号 word 位移；条件见下表 | 否 |
| `FDhh aaaa` | `Callff addr24` | 两字指令；依次压入返回低字、返回高字，再跳 24-bit word 地址 | profile 2 仅 `FD00`、槽内前向 helper |
| `FEhh aaaa` | `Jmpff addr24` | 两字绝对跳转，不压栈 | 否 |
| `FF40` | `RET` | 先 `SP--` 取一字低地址；保留当前 PC bank | 否 |
| `FF41` | `RETI` | 弹出高字、低字并恢复 24-bit PC，再置 `IO[0x20].bit15` | 否 |
| `FF42` | `RETFF` | 弹出高字、低字并恢复 24-bit PC | profile 2 |
| `FFFF` | `NOP` | 不改寄存器和标志 | profile 0..4；profile 5 固定序列内 |

### 2.1 条件码

名称采用仓库固定 dissector 的后缀；真正执行条件以 `s9ke.c::condition()` 为准。

| `c` | 名称 | 默认条件 | 备注 |
|---:|---|---|---|
| 0 | `Jeq` | `ZF` | |
| 1 | `Jne` | `!ZF` | |
| 2 | `Jgt` | `!NF && !ZF` | 开启 feature 16 时先令 `NF := NF XOR AV` |
| 3 | `Jge` | `!NF` | 同上 |
| 4 | `Jlt` | `NF XOR AV` | 默认 VM 按此规则执行 |
| 5 | `Jle` | `NF \|\| ZF` | feature 16 下使用 `NF XOR AV` 后的 NF |
| 6 | `Jav` | `AV` | |
| 7 | `Jnav` | `!AV` | |
| 8 | `Jac` | `CF` | |
| 9 | `Jnac` | `!CF` | |
| 10 | `Jmr0s` | `MR0.bit15` | 实现读取通用寄存器槽 `r[6]` |
| 11 | `Jmr0ns` | `!MR0.bit15` | |
| 12 | `Jmv` | `MV` | |
| 13 | `Jnmv` | `!MV` | |
| 14 | `Jixv` | `IV` | |
| 15 | `Jirr`/保留 | — | `S9_UNSUPPORTED` |

除 `Jlt` 外，feature 16 的有符号条件规则仍是实验配置，不能视为默认语义。

## 3. 装载、移动和存储器访问

| 解码条件/编码 | 指令族 | 当前 VM 语义 | 通用片段 |
|---|---|---|---|
| `(w & E000) == A000` | 直接 DM 读写 | `bit12=0`：`DM[addr] <- reg`；`bit12=1`：`reg <- DM[addr]`。有效地址为 `((IO[0x0d]&0xfe)<<8) \| ((w&0x0800)>>3) \| imm8` | profile 1 只许 `0x0d00..0x0d07` |
| `C0rr/D0rr/D8rr` 家族 | 立即数装载 | `C000` 高字节替换、保留低字节；`D000` 低字节替换、保留高字节；`D800` 清高字节并装低 8-bit。VM 目的可为六个标量寄存器或 `Ix0/Ix1` | profile 0 只许 `X0..Y1`；ASM 为 `MOVH/MOVL/MOV` |
| `E...`，`lo.bit7=0, lo[1:0]=0` | 间接 DM 读写 | `Ix0/Ix1/Iy0/Iy1`，modifier 0..3；读写后更新索引并设置/清除 IV。DM 的 modifier 2 在当前 VM 是字面 `+1` | profile 1 只许 modifier 0..2，且两种候选步进解释都不得走出 8-word 保留窗 |
| `E...`，`(lo & C3)==41` | ROM/PROGRAM 间接读 | 只读；bank 分别来自 `IO[0x0e], [0x0f], [0x1a], [0x1b]`。当前实现只在 `Iy0` 16-bit 越界时同步调整 bank | 否 |
| `E...`，`lo.bit7=1` | I/O 读写 | `hi.bit2=0`：`IO[imm7] <- X0/X1/R0/R1`；`hi.bit2=1`：反向读取 | 否 |
| `F8xx, lo[1:0]=00` | 寄存器 `MOV` | 八个通用寄存器之间复制，不改 flags | profile 0 |
| `F8xx, (lo & 1e)==02` | `PUSH/POP reg` | push 先写 `RAM[SP]` 再 `SP++`；pop 先 `SP--` 再读 | 否 |
| `FC80..FCBF` / `FCC0..FCFF` | `PUSH/POP IO[0..63]` | 同一真实 RAM 栈；pop PCL/PCH 可能触发 PC 转移，活动循环会先做边界检查 | 否 |

直接 DM、间接 DM、PROGRAM 和 I/O 是不同地址空间。实现为容纳 MMIO 分配了 64K-word
RAM backing，并不表示物理芯片有 64K-word WRAM。

## 4. AU1 / AU2 算术

八种运算共用以下操作码字段：

| AU | 常用名 | 结果 |
|---:|---|---|
| 0 | `INC` | `x + 1` |
| 1 | `DEC` | `x - 1` |
| 2 | `ADD` | `x + y` |
| 3 | `ADC` | `x + y + CF` |
| 4 | `SUB` | `x - y` |
| 5 | `SBC` | `x - y + CF - 1` |
| 6 | `RSUB` | `y - x` |
| 7 | `RSBC` | `y - x + CF - 1` |

- **AU1**：`E800..EFFF`，结果写任意通用寄存器；`x` 可为任意通用寄存器，
  `y` 只能是 `Y0/Y1/R0/R1`。
- **AU2-to-memory**：`C800..CFFF` 且 `lo.bit7=0`，结果不写寄存器，而是经
  `Ix0/Ix1` 写 DM，并按编码 modifier 做并行索引更新。
- 两者都更新 Z/N/C/AV。减法 CF=1 表示没有借位。若发生有符号溢出且
  `MMR(IO[0x17]).bit14=1`，结果饱和为 `0x7fff` 或 `0x8000`。

通用片段 profile 0 的机器字解码接受 AU1 全八种。普通汇编文本只提供
`INC/DEC/ADD/ADC/SUB/SBC`；精确 TypeScript `s9ke(...)` 另提供命名 intrinsic
`rsub(dst,x,y)` 与 `rsbc(dst,x,y)`。AU2-to-memory 不在片段 allowlist。

## 5. 逻辑与位操作

编码均位于 `C800..CFFF` 且 `lo.bit7=1`。

| `lo` 子类 | 指令 | 结果/flags | 通用片段 |
|---|---|---|---|
| `bit2=0, LU=0` | `AND dst,x,y` | 按位与；Z/N 按结果，CF=0，AV=0 | profile 0 |
| `bit2=0, LU=1` | `OR dst,x,y` | 按位或；AV 仅在 `x.bit15=1 && y.bit15=0` 时置位 | profile 0 |
| `bit2=0, LU=2` | `XOR dst,x,y` | 按位异或；AV 同 OR，**不是结果符号位** | profile 0 |
| `bit2=0, LU=3` | `NOT dst,x` | 逐位取反；Z/N 按结果，CF=AV=0 | profile 0 |
| `bit2=1, LU2=0` | `BCLR R0/R1,y,bit` | 清位 | profile 0 |
| `bit2=1, LU2=1` | `BSET R0/R1,y,bit` | 置位；仅 bit15 从 0 置 1 时 AV=1 | profile 0 |
| `bit2=1, LU2=2` | `BTOG R0/R1,y,bit` | 翻转位 | profile 0 |
| `bit2=1, LU2=3` | `BTST R0/R1,y,bit` | 目的得到 `y & mask`，不是布尔 0/1 | profile 0 |

逻辑 `x` 只可为 `X0/X1/R0/R1`，`y` 只可为 `Y0/Y1/R0/R1`；位操作目的只可
为 `R0/R1`。当前 VM 中 OR/XOR 的 AV 规则依赖操作数顺序，不能简化为
“AV 等于结果 bit15”。

## 6. 移位

| 编码 | 变体 | 计数 | 通用片段 |
|---|---|---|---|
| `FAxx/FBxx` | 立即 `SL/SRA/SRL`，目的 `R0/R1`，源为任意通用寄存器 | `lo[2:0]+1`，即 1..8 | profile 0 |
| `E...`，`(lo & C7)==42` | `SL.Idx/SRA.Idx/SRL.Idx` | `IO[0x3e]`，VM 将大于 15 的值钳为 16 | 否 |

type 0（外部 dissector 标作“shift-left sign extension”）没有合格语义，当前严格停止。
`SL` 左移，`SRA` 算术右移，`SRL` 逻辑右移；结果写 Z/N，最后移出位写 CF，
扩展字写 `ShV2=IO[0x3f]`。

必须保留的细节：

- 立即 `SL 1` 和 `SL 8` 在当前实现中不根据有符号范围合成 AV。
- 其他立即左移宽度及所有索引左移按当前软件模型计算 AV；这不构成硅片行为保证。
- 索引计数 0 保留输入值、保留原 CF、清 ShV2，并按输入重算 Z/N；这属于 VM 实现，
  不是已声明的完整硅片结论。

## 7. Do/Loop 硬件循环

| 编码 | 指令 | 当前行为 | 通用片段 |
|---|---|---|---|
| `FC00..FC3F` | `Do0 imm6` | 打开槽 0，通常装载 `imm6+1` 次 | profile 2 只许 imm 0..7 |
| `FC40..FC7F` | `Do1 imm6` | 打开槽 1，通常装载 `imm6+1` 次 | profile 2 只许 imm 0..7 |
| `FFFC` | `Loop0` | 结束/重复槽 0 | profile 2 |
| `FFFE` | `Loop1` | 结束/重复槽 1 | profile 2 |

当前 VM 的循环状态是解释器保护结构，不是声称发现了芯片内部寄存器。实现覆盖计数、
嵌套、平衡调用帧、相邻 Do0 替换、返回后重新设槽，以及同槽立即 rearm：

- 一个槽刚由 `Loop` 成功结束，**下一条指令立即**对同槽执行 `Do`，会沿用上一轮
  装入的计数，而不是采用新指令字段。
- 中间隔一条或两条 NOP 时，VM 会正常装入新计数。

无配对 Loop、错误槽、已结束槽再次 Loop、未捕获的活动 Do1 替换、活动循环中的宿主
IRQ/任意 PC 改写、未限定跨 bank 转移、在挂起循环的 callee 内开/关槽等仍会
`S9_UNSUPPORTED`。这类停止是有意的证据边界。

## 8. MAC、MacE 与 EMAC（研究模式）

`F000..F7FF` 默认全部停止。只有显式设置 `S9_ALLOW_DSP`（feature bit 2）才进入
以下软件模型；它使用有符号 16×16 乘积和 `MR2:MR1:MR0` 40-bit 累加器。
普通 MAC 路径比受限片段 profile 更宽，必须与带 MacE 的严格守卫路径分开描述。

| 当前路径 | 语义 | VM 限制 |
|---|---|---|
| 普通 MAC，`MMR.bit13=0`，mode 0/1/2 | 替换 MR / MR 加乘积 / MR 减乘积；按 opcode 选择 X/Y lane；`op.bit7` 还可做单路并行 fetch/postmodify | 软件模型接受的 lane 和索引组合较宽，不能据此推断芯片行为 |
| 普通 MAC，`MMR.bit13=0`，mode 4/5/6 | 上述三种，但乘积乘 2（fractional 形式） | 仍受当前 VM 模型定义约束 |
| MacE，`MMR==0x2000`，`F000,F001,F100,F200` | 严格守卫的标量子集 | 仅接受表中编码 |
| 线性双取数，`MMR==0x2000`，`F080,F580` | 固定低 WRAM 地址对、X/Y 单位步进 | VM 只放行 `Ix2=0x0d20..0x0d21`、`Iy2=Ix2+4`、步长均 1 |

MAC 更新 MV；MMR.bit15 开启 32-bit 饱和。普通 `op.bit7` 并行取数按编码更新一个
X/Y 寄存器和索引，但这部分是既有 VM 模型，不等于所有组合已有实板验证。
MacE 路径中的 mode 3/7、环形地址、任意双 lane、非单位/负步长、其他 MMR、外设源
和捕获窗外地址会在改变 DSP 状态前停止。MR2 读回按 8-bit 有符号值扩展。

“研究模式能继续执行”不代表涵盖其他媒体解码或外设行为。

## 9. 通用片段 profile 速查

`@inkwing/compiler/isa-fragment` 是受限机器码片段的 allowlist，不是完整 S9KE 汇编器。
片段最长 32 words；一个普通片段的全部指令必须属于同一 profile。TypeScript 有两条
明确分开的入口：

- 普通 `u16` 表达式/单函数仍只编译到 profile 0；参数映射 X0/X1/Y0/Y1，返回 R0。
- 精确 `s9ke(namedInstruction(...), ...)` 通过 `@inkwing/compiler/isa-intrinsics` 直接生成
  命名指令字，然后仍经过与 ASM/words 完全相同的 decode、profile 0..5 allowlist 和
  生命周期校验。操作数只能是命名寄存器/索引/modifier 或 `u16` literal；它不是任意
  TypeScript 求值。profile 5 仍须显式选择，且只接受两个固定序列。

| profile | 接受内容 | 额外限制 |
|---:|---|---|
| 0 | 标量立即数、AU1（含精确 TS 的 `rsub/rsbc`）、AND/OR/XOR/NOT、位操作、寄存器 MOV、立即移位、NOP | 普通 `u16` TS 只走此 profile；普通 TS shift literal 0..15，>8 拆成两条；精确 `s9ke(...)` 同样受 profile 0 allowlist |
| 1 | 直接 DM `0x0d00..0x0d07`、间接 DM modifier 0..2、NOP | 指针在两种历史 modifier-2 解释下都不能走出保留 8-word 窗；精确 TS 名称为 `load/store/loadIndexed/storeIndexed` |
| 2 | 槽内前向 `CALLFF/RETFF`、Do0/Do1 imm 0..7、Loop0/Loop1、NOP | 只许一个 helper；目标必须紧跟 caller 的 RETFF；循环必须正确嵌套闭合；精确 TS 使用对应小写名称 |
| 3 | `F000,F100,F200,F400,F500,F600`、NOP | 普通 MAC 固定上传集合，不代表普通 VM MAC 模型只接受这六种 |
| 4 | `F000,F001,F100,F200,F080,F580`、NOP | MacE/线性 EMAC 上传集合；宿主最多允许 4 条 fetch，但当前 VM 的双取数地址守卫只覆盖两个连续地址对，host 接受不保证 VM 可完成 |
| 5 | 两个硬编码 lifecycle 序列 | 精确 TS 也必须显式 profile 5；不能提交任意序列 |

profile allowlist **不包含**：短 Call、相对 JMP/Jcc、Jmpff、RET/RETI、I/O、
PROGRAM 间接读、AU2-to-memory、寄存器/IO 栈、ShIdx，以及任意未列出的 MAC/EMAC。
这些指令即使 VM 支持，也不能通过通用片段上传器。

## 10. 源码索引

| 要核对的内容 | 当前来源 |
|---|---|
| 解码优先级和全部执行分支 | `@inkwing/engine/vm/s9ke/native/s9ke.c:333-417` |
| flags、JLT、shift | `@inkwing/engine/vm/s9ke/native/s9ke.c:178-225` |
| MAC/MacE/EMAC 守卫 | `@inkwing/engine/vm/s9ke/native/s9ke.c:226-255` |
| Do/Loop 生命周期和严格停止 | `@inkwing/engine/vm/s9ke/native/s9-v62-loop.inc:1-107` |
| 精确 TypeScript 指令名/操作数 | `@inkwing/compiler/isa-intrinsics` |
| 通用片段汇编/解码/profile | `@inkwing/compiler/isa-fragment` |
| CPU VM 回归入口 | `tests/compiler-semantics.test.mjs`、`tests/round16.test.mjs` |

MMIO、DMA、USB 和板级设备行为不属于本指令参考范围。若实现和本文不一致，以当前
`s9ke.c`、loop include 和对应测试为准，并同时更新本文；不要只改生成的 WASM。
