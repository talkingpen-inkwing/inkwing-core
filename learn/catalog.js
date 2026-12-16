export const families = [
  ['move', '装载与寄存器传送', 'MOV / MOVH / MOVL', '装入常数、保留另一半字节、在寄存器之间复制。', '字面量和局部变量会用到装载；TS 不命名物理寄存器。', '3', 'imm-byte-lanes'],
  ['alu', '算术与状态位', 'AU1 / AU2 · ADD / ADC / SUB / SBC', '16 位加减、反向减法、进位、借位及饱和；AU2 可直接写 DM。', 'u32 加减需要处理两个 16 位字；普通 TS 无法直接读写 SSF 或开启饱和。', '4', 'add-carry-into-high-word'],
  ['bits', '逻辑与位操作', 'AND / OR / XOR / NOT · BSET / BCLR / BTOG / BTST', '操作整字或单个 bit；BTST 返回掩码，未命中返回零。', '用 & | ^ ~ 和位掩码表达同类结果；专用 opcode 和 AV 必须单独观察。', '5', 'bit-test-7-hit'],
  ['shift', '移位', 'SL / SRA / SRL · 立即与索引计数', '对照左移、补符号右移和补零右移，观察移出位。', 'TS 的 >> 对无符号值补零；只接受字面量计数。', '6', 'shift-right-sign-vs-zero-fill'],
  ['memory', '数据与程序存储', 'DM · IX/IY · PROGRAM · I/O', '直接或间接 DM 寻址；索引可在访问后更新。PROGRAM 和 I/O 各有地址空间。', '变量由编译器分配；不开放任意地址、I/O 或板级 API。', '3', 'dm-ix0-m1-then-m2'],
  ['branch', '比较、跳转与分支', 'Jcc / JMP / JMPFF', '按状态位决定下一条指令；区分相对位移与绝对地址。', 'if、&&、|| 和 while 由编译器生成分支；TS 无符号比较不是直接照搬有符号 JLT。', '2', 'cpu-branch'],
  ['call', '调用、栈与返回', 'CALL / CALLFF · PUSH / POP · RET / RETFF / RETI', '短调用和远调用保存不同的返回信息；RETI 还有中断状态副作用。', '普通函数走编译器 ABI；短调用、单独操作 SP 和中断返回用 CPU 实验。', '2', 'callff-callee-then-caller'],
  ['loop', '硬件循环', 'DO0 / LOOP0 · DO1 / LOOP1', '两个槽位按硬件规则重复；相邻重启的计数规则有实板归档。', 'while 用比较与分支，不自动生成 Do/Loop。', '7', 'do0-short-after-long-adjacent'],
  ['dsp', '乘累加与并行取数', 'MAC / MacE / EMAC', '有符号乘积进 40 位累加器；部分编码同时取数和更新索引。', '普通 TS 无乘法或 MAC；独立实验明确启用研究配置。', '8', 'emac-linear-old-multiply-then-fetch'],
  ['strict', '空操作与严格停止', 'NOP · 未知 / 保留编码', 'NOP 不改寄存器和标志；未知或未验证的指令可能触发严格停止。', '编译器不会用未确认的编码补齐语言功能。', '1', 'cpu-strict'],
];
