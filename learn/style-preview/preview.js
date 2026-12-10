const directions = [
  ['A', '芯片手册', '浅底、直角、细线和强排版。适合从头阅读和查规格。'],
  ['B', '逻辑分析仪', '深色仪器面板、紧凑寄存器表。适合盯着状态跑实验。'],
  ['C', '硅片海报', '大标题、小段文字，中心是 CPU 图。首页辨识度高。'],
  ['D', '工程工作台', '目录在左、内容居中、寄存器在侧。适合边学边查。'],
  ['E', '蓝图讲义', '网格和连线主导，寄存器像图纸上的标注。适合图解教学。'],
  ['F', '单色指令书', '黑白、高对比、大编号。靠顺序和排版组织内容。'],
];
const questions = [
  ['整体明暗','浅色','深色','教学浅色、实验深色','随系统'],
  ['一屏信息量','紧凑','适中','留白较多'],
  ['怎么找内容','目录','搜索','指令族索引'],
  ['课程排版','连续文档','图文并排','分栏工作台'],
  ['运行按钮的位置','编辑器下面','工作区顶部','贴着实验结果'],
  ['字体角色','清晰无衬线','正文无衬线、技术词等宽','等宽主导'],
  ['颜色分配','一处强调色','主要给状态与代码','图用色，正文单色'],
  ['强调色','电蓝','青绿','橙红','黑白'],
  ['边界','直角细线','轻圆角','靠留白分隔'],
  ['层次','平面','轻微层次','仪器面板'],
  ['CPU 示意图的位置','首页主视觉','和说明并排','小图，按需放大'],
  ['动效','静止','只亮当前步骤','短促的信号流动'],
  ['最想避开','通用后台卡片','终端感过强','过多网格','过度发光'],
  ['第一优先级','新人容易懂','查规格快','长期读着舒服','辨识度'],
];
const $ = id => document.getElementById(id);
const diagram = `<svg class="signal" viewBox="0 0 380 138" aria-label="X0、Y0 进入减法，SSF 的 ZF 决定是否跳转" role="img">
<path d="M83 30h23v34h18M83 104h23V64M207 64h20V32h24M207 64h20v39h24M313 102h13"/>
<rect x="5" y="12" width="78" height="36"/><rect x="5" y="86" width="78" height="36"/>
<rect x="124" y="45" width="83" height="38"/><rect x="251" y="12" width="78" height="39"/><rect class="on" x="251" y="84" width="62" height="37"/><rect x="326" y="84" width="48" height="37"/>
<text x="44" y="35">X0 = 5</text><text x="44" y="109">Y0 = 5</text><text x="165" y="69">SUB</text><text x="290" y="36">R0 = 0</text><text x="282" y="108">ZF=1</text><text x="350" y="108">JEQ</text></svg>`;
const copy = '<div class="copy"><p class="kicker">S9KE / CPU 01</p><h2>一条指令，<br>CPU 做了什么？</h2><p>用减法比较两个数。<br>结果是零，就跳到另一条指令。</p></div>';
const facts = '<div class="facts"><span><strong>16</strong> 位 / word</span><span><strong>SSF</strong> 状态灯</span><span><strong>JEQ</strong> 零时跳</span></div>';
const code = '<pre><b>MOV</b> X0, 5\n<b>SUB</b> R0, X0, Y0\n<b>JEQ</b> equal</pre>';
const layouts = {
  A: copy + diagram + facts,
  B: '<div class="instrument"><span>STEP 02 / 03</span><span>● ZF = 1</span></div>' + diagram + code + copy + facts,
  C: copy + facts + diagram,
  D: '<aside>01 CPU<br>02 汇编<br>03 TS</aside>' + copy + diagram + code + facts,
  E: diagram + copy + facts,
  F: '<div class="folio">01</div>' + copy + code + diagram + facts,
};
let selected = 'A';
function choose(id) {
  selected = id;
  for (const btn of $('directions').children) btn.setAttribute('aria-pressed', String(btn.value === id));
  const [, title, description] = directions.find(([key]) => key === id);
  $('preview').innerHTML = '<p class="sample-title"><strong>' + id + ' · ' + title + '</strong>　' + description + '</p><div class="sample theme-' + id + '">' + layouts[id] + '</div>';
}
for (const [id, title] of directions) {
  const btn = document.createElement('button');
  btn.textContent = id + ' · ' + title;
  btn.value = id;
  btn.addEventListener('click', () => choose(id));
  $('directions').append(btn);
}
questions.forEach(([label, ...answers], index) => {
  const wrapper = document.createElement('label');
  wrapper.textContent = (index + 2) + '. ' + label;
  const select = document.createElement('select');
  for (const answer of ['交给你决定', ...answers]) select.add(new Option(answer));
  wrapper.append(select);
  $('questions').append(wrapper);
});
$('choices').addEventListener('submit', event => {
  event.preventDefault();
  $('choice-summary').textContent = ['1. 方向：' + selected,
    ...Array.from($('questions').querySelectorAll('select'), (select, i) =>
      select.selectedIndex ? (i + 2) + '. ' + select.value : '').filter(Boolean)].join(' / ');
});
choose(selected);
