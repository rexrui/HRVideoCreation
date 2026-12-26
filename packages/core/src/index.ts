/**
 * @hrvs/core —— 纯 TS 编辑内核唯一公开入口（ADR-0001 §2.2）。
 * 零 DOM、零框架、零平台 API；唯一运行时依赖 @hrvs/constants。
 */
export * from './not-implemented';

// 模型
export * from './model/ids';
export * from './model/time';
export * from './model/project';
export * from './model/media';
export * from './model/quarantine';
export * from './warnings';

// 命令
export * from './command/commands';
export * from './command/structural';
export * from './command/settings';
export * from './command/blocks';
export * from './command/clipAudio';
export * from './command/history';
export * from './command/composite';
export * from './command/editSession';
export * from './command/transient';

// 探测再校验
export * from './probe/revalidate';

// 选择器
export * from './selectors/geometry';
export * from './selectors/index';

// 批量
export * from './batch/template';
export * from './batch/validate';

// DTO
export * from './dto/types';
export * from './dto/mappers';
export * from './dto/guards';
export * from './dto/migrate';

// IDB v1 契约 + 双源对账纯函数（§11.8）
export * from './idb/records';
export * from './idb/reconcile';

// 校验
export * from './validation/trim';
export * from './validation/blocks';

// 播放 FSM
export * from './playback/playbackFsm';

// 端口 + seam
export * from './ports/index';

// 测试钩子契约
export * from './diag/debugSurface';

// 内核工厂
export * from './kernel';
