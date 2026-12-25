import type { JSX } from 'react';

import styles from './InspectorPanel.module.css';

/**
 * 右上片段属性骨架（FR-07 宿主）：标题 + 说明 + 占位。
 * 属性表单（起止时间、0.1s 步进、片段顺序）由 DEV3-03 接入。
 */
export function InspectorPanel(): JSX.Element {
  return (
    <aside className={styles.inspector} data-testid="studio-inspector">
      <div className={styles.head}>片段属性</div>
      <div className={styles.body}>
        <p className={styles.hint}>选择时间轴片段，调整起止时间或片段顺序。</p>
        <div
          className={styles.placeholder}
          data-testid="studio-inspector-empty"
        >
          Inspector 属性表单将在 DEV3-03 接入（毫秒整数模型，UI 步进 0.1s）。
        </div>
      </div>
      <div className={styles.foot}>原型演示 · AI素材及最终渲染未接入</div>
    </aside>
  );
}
