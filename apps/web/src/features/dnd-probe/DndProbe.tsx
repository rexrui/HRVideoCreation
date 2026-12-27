import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { JSX } from 'react';
import { useState } from 'react';

import probeStyles from './DndProbe.module.css';

type ProbeItem = {
  id: string;
  label: string;
};

const INITIAL_ITEMS: readonly ProbeItem[] = [
  { id: 'clip-a', label: '片段 A' },
  { id: 'clip-b', label: '片段 B' },
];

function SortableRow({ id, label }: ProbeItem): JSX.Element {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  } as const;

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={probeStyles.row}
      data-testid="sortable-row"
      data-id={id}
      {...attributes}
      {...listeners}
    >
      {label}
    </li>
  );
}

/**
 * DEV5-01 首日 G0 验证页：@dnd-kit/core 6 + @dnd-kit/sortable 9
 * 在 React 19 下的最小可排序 demo（ADR-0005 G0 待复核项）。
 * 访问 #dnd-probe 打开；两个列表项支持指针拖拽与键盘排序。
 * 生产实现的"拖拽中不改文档态、drop 时提交单条命令"约束在 DEV2-02 落地。
 */
export function DndProbe(): JSX.Element {
  const [items, setItems] = useState<ProbeItem[]>([...INITIAL_ITEMS]);

  const sensors = useSensors(
    // ADR-0005 维度 3：6px 激活阈值，点击不误触发排序
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  // 单容器标准 recipe：只在 drop 时提交一次 arrayMove。
  // ADR-0005 §2.2 生产实现同样要求"拖拽期纯视觉、drop 提交单条命令"。
  const handleDragEnd = (event: DragEndEvent): void => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setItems((current) => {
        const oldIndex = current.findIndex((item) => item.id === active.id);
        const newIndex = current.findIndex((item) => item.id === over.id);
        if (oldIndex === -1 || newIndex === -1) {
          return current;
        }
        return arrayMove(current, oldIndex, newIndex);
      });
    }
  };

  return (
    <div className={probeStyles.page}>
      <h1 className={probeStyles.title}>dnd-kit × React 19 兼容性验证</h1>
      <p className={probeStyles.hint}>
        拖动两行交换顺序，或聚焦后用 空格拾起 / ↑↓移动 / 空格放下 / Esc 取消。
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={items.map((item) => item.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className={probeStyles.list}>
            {items.map((item) => (
              <SortableRow key={item.id} id={item.id} label={item.label} />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <p className={probeStyles.order} data-testid="sortable-order">
        当前顺序：{items.map((item) => item.label).join(' → ')}
      </p>
    </div>
  );
}
