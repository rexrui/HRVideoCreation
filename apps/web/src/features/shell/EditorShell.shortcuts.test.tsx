/**
 * FR-M15-07/B7 全局快捷键在 EditorShell 真实装配上的集成测试（TC-M15-039）：
 * 经唯一共享 PlaybackController.toggle、services 分割/删除与同一 seek 缝；
 * 键位/让位矩阵的纯裁定见 useEditorShortcuts.test.tsx。
 */
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAddClipsCommand, createAddMusicBlockCommand } from '@hrvs/core';
import type { Clip, ClipId, MediaId, MusicBlock } from '@hrvs/core';

import { PlaybackController } from '../player';
import { createDefaultServices } from '../../bootstrap';
import { renderShell } from '../../test/renderShell';

function clip(id: string, durationMs = 4000): Clip {
  return {
    id: id as ClipId,
    kind: 'video',
    name: `${id}.mp4`,
    trim: { sourceStartMs: 0, sourceEndMs: durationMs },
    mediaId: `media-${id}` as MediaId,
    aiPrompt: null,
    trimState: 'confirmed',
    trimAdjustedByProbe: false,
    clipVolume: 100,
    clipMuted: false,
  };
}

function servicesWithClips(clips: readonly Clip[]) {
  const services = createDefaultServices({ attachDebugSurface: false });
  const result = createAddClipsCommand(clips);
  if (!result.ok) {
    throw new Error(`测试夹具命令失败：${result.reason}`);
  }
  act(() => services.kernel.dispatch(result.command));
  return services;
}

function musicBlock(startMs = 0, durationMs = 4000): MusicBlock {
  return {
    id: 'blk_test-music-1',
    kind: 'music',
    musicId: 'music-upbeat-commerce' as MusicBlock['musicId'],
    startMs,
    durationMs,
    volume: 35,
  };
}

function addBlock(services: ReturnType<typeof createDefaultServices>): void {
  const result = createAddMusicBlockCommand(
    services.kernel.getDocument(),
    musicBlock(),
  );
  if (!result.ok) throw new Error(`配乐块夹具失败：${result.reason}`);
  act(() => services.kernel.dispatch(result.command));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('EditorShell B7 全局快捷键（TC-M15-039）', () => {
  it('Space/K=播放暂停（PlaybackController.toggle 唯一入口）；J/L=上一段/下一段夹紧不循环', () => {
    const services = servicesWithClips([
      clip('clip_aaaaaaaa-0001-4000-8000-000000000001'),
      clip('clip_bbbbbbbb-0002-4000-8000-000000000002'),
      clip('clip_cccccccc-0003-4000-8000-000000000003'),
    ]);
    const toggleSpy = vi.spyOn(PlaybackController.prototype, 'toggle');
    renderShell({ services });
    const session = () => services.kernel.getSession();

    act(() =>
      services.kernel.setSelectedClip(
        'clip_bbbbbbbb-0002-4000-8000-000000000002' as ClipId,
      ),
    );

    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: 'k' });
    expect(toggleSpy).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: 'j' });
    expect(session().selectedClipId).toBe(
      'clip_aaaaaaaa-0001-4000-8000-000000000001',
    );
    fireEvent.keyDown(window, { key: 'l' });
    expect(session().selectedClipId).toBe(
      'clip_bbbbbbbb-0002-4000-8000-000000000002',
    );
    fireEvent.keyDown(window, { key: 'l' });
    fireEvent.keyDown(window, { key: 'l' });
    // 末段夹紧不循环
    expect(session().selectedClipId).toBe(
      'clip_cccccccc-0003-4000-8000-000000000003',
    );
  });

  it('Ctrl/Cmd+B=播放位置分割（1 段变 2 段）', () => {
    const services = servicesWithClips([
      clip('clip_aaaaaaaa-0001-4000-8000-000000000001', 8000),
    ]);
    renderShell({ services });
    act(() => services.kernel.setPlayhead(3000));
    expect(services.kernel.getDocument().clips).toHaveLength(1);

    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });

    expect(services.kernel.getDocument().clips).toHaveLength(2);
  });

  it('Delete：选中块时优先删块（片段保留）；无块选中时删选中片段', () => {
    const services = servicesWithClips([
      clip('clip_aaaaaaaa-0001-4000-8000-000000000001', 8000),
    ]);
    renderShell({ services });
    addBlock(services);
    expect(screen.getByTestId('studio-block')).toBeInTheDocument();

    // 单击块=选中块
    fireEvent.click(screen.getByTestId('studio-block'));
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(screen.queryByTestId('studio-block')).toBeNull();
    // 块优先：片段未被删
    expect(services.kernel.getDocument().clips).toHaveLength(1);

    // 块选中态已清空：再按 Delete 删选中片段
    fireEvent.keyDown(window, { key: 'Backspace' });
    expect(services.kernel.getDocument().clips).toHaveLength(0);
  });

  it('←/→=100ms、Shift=10ms 步进播放头，整数毫秒钳 [0,totalMs]，不改变播放状态', () => {
    const services = servicesWithClips([
      clip('clip_aaaaaaaa-0001-4000-8000-000000000001', 8000),
    ]);
    renderShell({ services });
    const playhead = () => services.kernel.getSession().playheadMs;

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(playhead()).toBe(100);
    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    expect(playhead()).toBe(110);
    fireEvent.keyDown(window, { key: 'ArrowLeft', shiftKey: true });
    expect(playhead()).toBe(100);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(playhead()).toBe(0);
    // 左缘钳制
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(playhead()).toBe(0);
    // 右缘钳制到 totalMs=8000，且会话保持非播放
    act(() => services.kernel.setPlayhead(7950));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(playhead()).toBe(8000);
    expect(services.kernel.getSession().playing).toBe(false);
  });

  it('↑/↓=上一段/下一段', () => {
    const services = servicesWithClips([
      clip('clip_aaaaaaaa-0001-4000-8000-000000000001'),
      clip('clip_bbbbbbbb-0002-4000-8000-000000000002'),
    ]);
    renderShell({ services });
    act(() =>
      services.kernel.setSelectedClip(
        'clip_bbbbbbbb-0002-4000-8000-000000000002' as ClipId,
      ),
    );

    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(services.kernel.getSession().selectedClipId).toBe(
      'clip_aaaaaaaa-0001-4000-8000-000000000001',
    );
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(services.kernel.getSession().selectedClipId).toBe(
      'clip_bbbbbbbb-0002-4000-8000-000000000002',
    );
  });

  it('焦点在 select/input 时快捷键全部让位（Space 不播放、Delete 不删、B 不分割）', () => {
    const services = servicesWithClips([
      clip('clip_aaaaaaaa-0001-4000-8000-000000000001', 8000),
    ]);
    const toggleSpy = vi.spyOn(PlaybackController.prototype, 'toggle');
    renderShell({ services });
    const select = screen.getByTestId('studio-ratio-select');

    fireEvent.keyDown(select, { key: ' ' });
    fireEvent.keyDown(select, { key: 'Delete' });
    fireEvent.keyDown(select, { key: 'b', ctrlKey: true });
    fireEvent.keyDown(select, { key: 'ArrowRight' });

    expect(toggleSpy).not.toHaveBeenCalled();
    expect(services.kernel.getDocument().clips).toHaveLength(1);
    expect(services.kernel.getSession().playheadMs).toBe(0);
  });

  it('Space 聚焦在按钮时让位给原生激活（不双触发）', () => {
    const services = servicesWithClips([
      clip('clip_aaaaaaaa-0001-4000-8000-000000000001', 8000),
    ]);
    const toggleSpy = vi.spyOn(PlaybackController.prototype, 'toggle');
    renderShell({ services });
    const button = screen.getByTestId('studio-zoom-out-button');
    button.focus();

    const event = new KeyboardEvent('keydown', {
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(event);

    // 全局通道不处理、不 preventDefault（浏览器随后按原生按钮激活）
    expect(toggleSpy).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});
