/**
 * 十类命令 / composite / EditSession / 瞬态通道单测骨架
 * （契约 §7；ADR-0006 §2.2 第 1–10、12 项）。DEV1-02 实现后把 it.todo 转真实用例。
 */
import { describe, it } from 'vitest';

describe('十类命令 do/undo/redo（契约 §7.2）', () => {
  it.todo(
    '1 addClips：多选导入 1 条命令、保序、选中最后新片段、一次 undo 全撤',
  );
  it.todo('2 deleteClips：首/中/末夹紧（后邻→前邻→null）、原位插回、选中恢复');
  it.todo('3 trimClip：合法 apply；非法（负/空/超时长）拒绝且无历史条目');
  it.todo(
    '4 splitClip：开区间内分割；端点/越界 floor 中点；两子片段共享 mediaId；选中 leftId',
  );
  it.todo(
    '5 reorderClips：前移后移/拖拽单条命令、基于 id、no-op 不入栈、逆排列 undo',
  );
  it.todo('6 setMusic：选曲/取消、prev 逆数据');
  it.todo(
    '7 setVolume：50 次 input 经 coalesceKey 合并 1 条，undo 回手势起点；键盘步进不合并',
  );
  it.todo(
    '8 setCaptionText：begin→change（不入栈、预览/自动保存可见）→commit 1 条；Esc cancel 不留痕',
  );
  it.todo(
    '9 setCaptionStyle：每点 1 条；空文本点样式 → 文本+样式两条命令（FR-11-4）',
  );
  it.todo(
    '10 setProjectName：一次编辑手势 1 条；trim 空/超 50 拒绝；隐式 commit 排序',
  );
  it.todo(
    '10 类命令 JSON.stringify 往返不丢字段、载荷无 File/Blob/URL（ADR-0006 §2.2-12）',
  );
});

describe('composite（契约 §7.3；ADR-0003 §2.10）', () => {
  it.todo('顺序 apply、逆序 undo，历史恰增 1 条');
  it.todo('中途校验失败整体不生效（无半截文档）');
  it.todo('一次订阅通知；coalesceKey 恒 null；子命令 assetId 参与 GC 计数');
});

describe('dispatchTransient（契约 §7.5）', () => {
  it.todo('descriptor-updated/revalidate-clip 前后 past.length/future 不变');
  it.todo('过期代际 generation 的 action 丢弃');
});

describe('会话态与播放头投影（契约 §7.6；FR-16-4）', () => {
  it.todo(
    'undo/redo 后 playhead 超出新总时长钳到 totalMs（空工程 0），不入栈不触发播放',
  );
  it.todo('zoom/ratio/activeTab 在任何历史操作中不被改动');
});
