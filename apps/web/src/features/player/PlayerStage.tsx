/**
 * 播放器舞台（DEV3-01；FR-05-1/2/3/5/7；Q1-03 PLY-02～06）。
 *
 * 结构对齐原型 `.studio-canvas > .edscreen#edscreen > .edframe`：
 * - stage（`.edscreen` / `studio-player-stage`）：点击等价播放暂停、Fullscreen
 *   请求容器，挂 data-fullscreen；
 * - frame（`.edframe` / `studio-player-frame`）：aspect-ratio 四档 + container
 *   query 适配，挂 data-ratio/data-effective-ratio；
 * - videoHost：控制器命令式挂入唯一 `<video data-testid=studio-player-video>`
 *   的空容器，React 不管理其子树；
 * - 空工程：studio-player-empty 根内保留 M0 冻结别名 editor-empty-state
 *   （同一空态区域始终同时存在，非二选一节点；见 PR 描述 G1 裁决点）。
 */
import type { CSSProperties, JSX, ReactNode, RefObject } from 'react';

import type { Clip, RatioId } from '@hrvs/core';

import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { PlaybackController } from './PlaybackController';
import { resolveAspectRatio } from './playerTime';
import { usePlayerSelector } from './usePlayerPlayback';
import styles from './Player.module.css';

export interface PlayerStageProps {
  readonly controller: PlaybackController;
  readonly clip: Clip | null;
  readonly hasClips: boolean;
  readonly ratio: RatioId;
  readonly isFullscreen: boolean;
  readonly stageRef: RefObject<HTMLDivElement | null>;
  readonly hostRef: (host: HTMLElement | null) => void;
  readonly onStageClick: () => void;
  readonly onRequestImport: () => void;
  /**
   * 花字叠加层（DEV5-04 G1 门①）：唯一正式件 features/overlay 由 PlayerKernelHost
   * 构造并经 Player 透传，渲染在 .edframe 内 videoHost 之后（absolute 定位相对画框）。
   */
  readonly overlay?: ReactNode;
}

function ClipPlaceholder({ clip }: { readonly clip: Clip }): JSX.Element {
  // 不新增未登记 testid（Q1-03 §0-5）；定位由 PLY-11 Toast 文案与结构类承担。
  const hint =
    clip.kind === 'ai-placeholder'
      ? 'AI 示例片段 · 无实际视频'
      : '素材暂不可用 · 请重新导入';
  return (
    <div className={styles.placeholder}>
      <span className={styles.placeholderName} title={clip.name}>
        {clip.name}
      </span>
      <span className={styles.placeholderHint}>{hint}</span>
    </div>
  );
}

export function PlayerStage({
  controller,
  clip,
  hasClips,
  ratio,
  isFullscreen,
  stageRef,
  hostRef,
  onStageClick,
  onRequestImport,
  overlay = null,
}: PlayerStageProps): JSX.Element {
  const unavailable = usePlayerSelector(controller, (s) => s.unavailable);
  const videoWidth = usePlayerSelector(controller, (s) => s.videoWidth);
  const videoHeight = usePlayerSelector(controller, (s) => s.videoHeight);

  const aspect = resolveAspectRatio(ratio, videoWidth, videoHeight);
  // SHOULD 级诊断属性（Q1-03 §1.4/乙SA 裁决 2）：固定档回显枚举；source 就绪
  // 挂真实像素比，未就绪挂冻结回退 9:16。
  const effectiveRatio =
    ratio === 'source'
      ? videoWidth > 0 && videoHeight > 0
        ? `${videoWidth}:${videoHeight}`
        : '9:16'
      : ratio;

  const frameStyle = {
    aspectRatio: String(aspect),
    '--player-ratio': String(aspect),
  } as CSSProperties;

  return (
    <div className={styles.canvas}>
      <div
        ref={stageRef}
        className={`${styles.stage} edscreen`}
        data-testid="studio-player-stage"
        data-fullscreen={isFullscreen ? 'true' : 'false'}
        onClick={onStageClick}
      >
        {hasClips ? (
          <div
            className={`${styles.frame} edframe`}
            data-testid="studio-player-frame"
            data-ratio={ratio}
            data-effective-ratio={effectiveRatio}
            style={frameStyle}
          >
            {/* 控制器独占子树：唯一 video 经工厂创建后 append 到此处。 */}
            <div ref={hostRef} className={styles.videoHost} />
            {unavailable && clip !== null ? (
              <ClipPlaceholder clip={clip} />
            ) : null}
            {/* G1 门①：全 App 唯一 studio-caption-overlay 挂载点（features/overlay 正式件）。 */}
            {overlay}
          </div>
        ) : (
          <div className={styles.empty} data-testid="studio-player-empty">
            {/*
              M0 冻结别名 editor-empty-state 与新契约 studio-player-empty 共存：
              外层根挂新 testid，M0 EmptyState 同区域保留旧 testid + h1「空项目」
              （e2e/smoke-editor.spec.ts 在用，乙SA 会签条件①）。
            */}
            <EmptyState
              testId="editor-empty-state"
              titleAs="h1"
              title="空项目"
              description="点击导入素材，开启剪辑"
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  className={styles.importAction}
                  data-testid="studio-preview-import"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRequestImport();
                  }}
                >
                  <span aria-hidden="true">＋</span> 导入
                </Button>
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}
