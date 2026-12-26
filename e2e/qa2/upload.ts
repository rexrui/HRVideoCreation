/**
 * 文件导入两条通道（ADR-0006 §2.5 P0 路径 1/2）：
 * - uploadWithInput：input[type=file] setInputFiles（多文件、txt 跳过、accept/multiple 断言）；
 * - dropFilesOs：真实 OS 级文件拖入，经 CDP Input.dispatchDragEvent 投递磁盘绝对路径，
 *   页面收到的是带真实 File 的 DataTransfer（非合成 HTML5 DragEvent），
 *   供 DEV2-02 导入区/时间轴拖入（含 application/x-studio-material 内部拖拽另用鼠标序列）。
 * 仅 Chromium 内核支持 CDP——三 project（chromium/chrome/msedge）均满足。
 */
import { resolve } from 'node:path';

import type { CDPSession, Locator, Page } from '@playwright/test';

import { fixtureAbsPath, fixtureByDataId } from './manifest';

export async function uploadDataIds(
  input: Locator,
  dataIds: readonly string[],
): Promise<void> {
  const paths = dataIds.map((id) => fixtureAbsPath(fixtureByDataId(id)));
  await input.setInputFiles(paths);
}

export function dataIdAbsPath(dataId: string): string {
  return resolve(fixtureAbsPath(fixtureByDataId(dataId)));
}

interface DragPoint {
  x: number;
  y: number;
}

async function centerPoint(target: Locator): Promise<DragPoint> {
  const box = await target.boundingBox();
  if (!box) throw new Error('拖拽目标无 bounding box（是否可见？）');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * 真实 OS 文件拖放：dragEnter → dragOver → drop 三连。
 * filePaths 必须是 runner 上的绝对路径（windows runner 同样支持）。
 */
export async function dropFilesOs(
  page: Page,
  target: Locator,
  filePaths: readonly string[],
): Promise<{ center: DragPoint; session: CDPSession }> {
  await target.waitFor({ state: 'visible' });
  const center = await centerPoint(target);
  const session = await page.context().newCDPSession(page);
  // copy=1；Input.dispatchDragEvent 的 data.files 为磁盘路径，渲染器合成真实 File 列表。
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await session.send('Input.dispatchDragEvent', {
      type,
      x: center.x,
      y: center.y,
      data: { items: [], files: filePaths as string[], dragOperationsMask: 1 },
    });
  }
  return { center, session };
}

export async function dropDataIdsOs(
  page: Page,
  target: Locator,
  dataIds: readonly string[],
): Promise<void> {
  await dropFilesOs(
    page,
    target,
    dataIds.map((id) => dataIdAbsPath(id)),
  );
}
