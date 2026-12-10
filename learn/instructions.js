// Shared by the global glossary, course listing, and lab listing.
// The linked specification carries exact opcode masks and evidence boundaries.
export const instructions = Object.fromEntries([
  ['MOV', '3', '传送一个字：复制寄存器、装入零扩展的 8 位立即数，或读写 IO。', '普通寄存器复制不改状态位。IO 读写的副作用由被访问寄存器决定。'],
  ['MOVH', '3', '用 8 位立即数替换目标高字节，保留低字节。'],
  ['MOVL', '3', '用 8 位立即数替换目标低字节，保留高字节。'],
  ['LD', '3', '从数据空间或 PROGRAM 读一个 word 到目标寄存器。', '直接 DM 地址受 bank 影响；间接形式还可能更新索引和 IV。'],
  ['ST', '3', '把寄存器的一个 word 写入 DM。', '直接和间接形式的有效地址规则不同；间接形式还可能更新索引和 IV。'],
  ['INC', '4', '把源加 1，写入目标。'],
  ['DEC', '4', '把源减 1，写入目标。'],
  ['ADD', '4', '计算 x + y。'],
  ['ADC', '4', '计算 x + y + CF，用于把低字的进位传给高字。'],
  ['SUB', '4', '计算 x − y；CF=1 表示没有借位。'],
  ['SBC', '4', '计算 x − y − (1 − CF)，所以 CF=0 时多减 1。'],
  ['RSUB', '4', '反向减法：计算 y − x。'],
  ['RSBC', '4', '反向带借位减法：计算 y − x − (1 − CF)。'],
  ['AND', '5', '按位与；可用掩码保留某些位。'],
  ['OR', '5', '按位或；可把掩码指定的位设为 1。', '当前 AV 规则依赖两个操作数的顺序。'],
  ['XOR', '5', '按位异或；两位不同才产生 1。', '当前 AV 规则依赖两个操作数的顺序。'],
  ['NOT', '5', '逐位取反。'],
  ['BCLR', '5', '清除指定的位，保留其余位。'],
  ['BSET', '5', '将指定的位设为 1，保留其余位。'],
  ['BTOG', '5', '翻转指定的位。'],
  ['BTST', '5', '只保留指定的位。结果是掩码或零；不是规范化的 0/1。'],
  ['SL', '6', '左移指定位数，低位补零。'],
  ['SRA', '6', '算术右移，高位复制原符号位。'],
  ['SRL', '6', '逻辑右移，高位补零。'],
  ['SL.IDX', '6', '左移；从 IO[0x3E] 取计数。'],
  ['SRA.IDX', '6', '补符号右移；从 IO[0x3E] 取计数。'],
  ['SRL.IDX', '6', '补零右移；从 IO[0x3E] 取计数。'],
  ['JMP', '2', '用带符号的 12 位 word 位移，从下一条指令的位置计算目标。'],
  ['JMPFF', '2', '双字绝对跳转：首字带目标高 8 位，下一字带低 16 位。不压栈。'],
  ['JCC', '2-1', '按条件码检查状态并跳转；位移以下一条指令为基准。', '条件码 15 保留，当前 VM 会严格停止。'],
  ['JIRR', '2-1', '条件码 15 的参考名称。当前没有确认它的语义，VM 到这里会停。'],
  ...[
    ['JEQ', 'ZF=1'], ['JNE', 'ZF=0'], ['JGT', 'NF=0 且 ZF=0'], ['JGE', 'NF=0'],
    ['JLT', 'NF XOR AV=1'], ['JLE', 'NF=1 或 ZF=1'], ['JAV', 'AV=1'], ['JNAV', 'AV=0'],
    ['JAC', 'CF=1'], ['JNAC', 'CF=0'], ['JMR0S', 'MR0.bit15=1'], ['JMR0NS', 'MR0.bit15=0'],
    ['JMV', 'MV=1'], ['JNMV', 'MV=0'], ['JIXV', 'IV=1'],
  ].map(([name, condition]) => [name, '2-1', '当前默认 VM 在 ' + condition + ' 时跳转。',
    ['JGT', 'JGE', 'JLE'].includes(name) ? '研究配置会先用 NF XOR AV；不能把 JLT 的实板结论外推到这里。' : '']),
  ['CALL', '2', '短调用：压入一个返回低字，再跳到 15 位目标。', '当前默认 VM 跳到 bank 0；跨 bank 规则仍有歧义。'],
  ['CALLFF', '2', '双字远调用：压入返回低字、返回高字，再跳到 24 位 word 地址。', '第二个机器字是目标低字，不是一条新指令。'],
  ['RET', '2', '弹出一字返回低地址，保留当前 PC bank。'],
  ['RETFF', '2', '依次弹出高、低字，恢复 24 位返回地址。'],
  ['RETI', '2', '按高、低字恢复返回地址，并置 IO[0x20] 的最高位。'],
  ['PUSH', '3', '把寄存器或 IO 的一个 word 写到 RAM[SP]，再递增 SP。'],
  ['POP', '3', '先递减 SP，再从 RAM[SP] 取一个 word。'],
  ['DO0', '7', '打开循环槽 0，通常装入立即数字段 + 1 次。', '同槽紧邻重启有特殊规则，见规格。'],
  ['DO1', '7', '打开循环槽 1，通常装入立即数字段 + 1 次。', '同槽紧邻重启有特殊规则，见规格。'],
  ['LOOP0', '7', '结束或重复循环槽 0。'],
  ['LOOP1', '7', '结束或重复循环槽 1。'],
  ['MAC', '8', '16×16 有符号乘积写入、加到或减自 40 位 MR。', '默认 VM 停止；启用 DSP 研究配置后只应在说明的证据范围内解读。'],
  ['MACE', '8', 'MMR=0x2000 下已捕获的标量乘累加形式。', '并非所有组合都已验证。'],
  ['EMAC', '8', '乘累加并并行取数，供后续指令使用。', '当前研究配置只放行已说明的固定线性取数条件。'],
  ['NOP', '2', '前进到下一条指令，不改变数据寄存器或标志。'],
].map(([name, spec, summary, note = '']) => [name, { spec, summary, note }]));

export const supportLabels = {
  normal: '默认可跑',
  limited: '部分支持',
  research: '研究模式',
  stopped: '未支持',
};

export function instructionSupport(mnemonic) {
  if (['.WORD', 'JIRR'].includes(mnemonic)) return 'stopped';
  if (['DO0', 'DO1', 'LOOP0', 'LOOP1', 'CALL', 'JGT', 'JGE', 'JLE'].includes(mnemonic)) return 'limited';
  if (['MAC', 'MACE', 'EMAC'].includes(mnemonic)) return 'research';
  return Object.hasOwn(instructions, mnemonic) ? 'normal' : 'stopped';
}

export const vmGroups = [
  ['normal', '装载、读写、整数运算、位运算、常规跳转和调用。', '1'],
  ['limited', '硬件循环只覆盖已确认的用法；短调用跨 bank 和部分有符号分支仍有疑问。', '2-1'],
  ['research', 'MAC / MacE / EMAC 默认会停；实验会为已知片段单独开启研究配置。', '8'],
  ['stopped', '保留的分支条件码 15、未确认的移位类型 0、ICE 等会停止。', '1'],
];

export const assemblyBasics = [
  ['MOV', 'R0, X0', '把 X0 的数复制给 R0。左边是接收方，就像写 R0 = X0。'],
  ['ADD', 'R0, X0, Y0', '把 X0 和 Y0 相加，结果放进 R0。相当于 R0 = X0 + Y0。'],
  ['JEQ', 'equal', '上一项比较的零标志亮了才跳。类似 x86 的 JE；这里由前一条减法设置 ZF。'],
  ['JMP', 'done', '直接去 done，不记回来时走哪儿。像跳到书签。'],
  ['CALLFF', 'helper', '去执行 helper 之前先存好返回地址。类似先夹一张书签再翻去附录。'],
  ['RETFF', '', '用存下的地址回到调用处。CALL 配 RET，CALLFF 配 RETFF；JMP 不会存这张书签。'],
  ['LD', 'R0, DM[Ix0, M0]', '从内存读一个字到 R0。Ix0 指着位置；LD/ST 是常见的读写内存助记符。'],
  ['SRL', 'R0, X0, 1', '把 X0 向右挪一位，左边补 0。'],
  ['DO0', '2', '用槽 0 计数；通常表示跑 3 次，要配 LOOP0。普通 TS 的 while 则用分支实现。'],
  ['MAC', '0xF000', '乘法结果放入累加器；属于 DSP 操作，本页 VM 默认关闭。'],
];
