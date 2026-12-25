import type { JSX } from 'react';

import shellStyles from './EditorShell.module.css';

/**
 * 最小编辑器外壳（DEV5-01 M0）：#editor 可打开的空页面。
 * 不实现任何 Studio UI（顶栏/工具轨/时间轴等为后续 DEV-5 任务）。
 */
export function EditorShell(): JSX.Element {
  return (
    <div className={shellStyles.shell}>
      <header className={shellStyles.topbar}>
        <span className={shellStyles.brand}>HR Video Studio</span>
        <span className={shellStyles.muted}>M0 脚手架</span>
      </header>
      <section
        className={shellStyles.emptyState}
        data-testid="editor-empty-state"
      >
        <h1 className={shellStyles.title}>空项目</h1>
        <p className={shellStyles.hint}>
          编辑器外壳已就绪，时间轴/播放器/素材库将在后续里程碑接入。
        </p>
      </section>
    </div>
  );
}
