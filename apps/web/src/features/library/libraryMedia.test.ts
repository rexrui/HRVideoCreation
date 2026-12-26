/**
 * DEV4-02 纯函数单测：FR-03-3 双策略过滤、FR-03-6 去重键、LIB-10 MM:SS、
 * FR-04-1/LIB-03 标题映射。
 */
import { describe, expect, it } from 'vitest';

import {
  formatMediaDuration,
  getFileExtension,
  isMaterialGridTab,
  isVideoFile,
  libraryTitleForTab,
  mediaDedupeKey,
  partitionVideoFiles,
} from './libraryMedia';

function file(name: string, type = ''): File {
  return new File(['payload'], name, { type, lastModified: 1700000000000 });
}

describe('getFileExtension / isVideoFile（FR-03-3 双策略）', () => {
  it('小写无点扩展名；无扩展名/尾点返回空串', () => {
    expect(getFileExtension('a.MP4')).toBe('mp4');
    expect(getFileExtension('clip.final.mov')).toBe('mov');
    expect(getFileExtension('noext')).toBe('');
    expect(getFileExtension('trailing.')).toBe('');
  });

  it('file.type 以 video/ 开头即放行（不依赖扩展名）', () => {
    expect(
      isVideoFile({ name: 'anything.bin', type: 'video/x-matroska' }),
    ).toBe(true);
  });

  it('六类扩展名兜底，大小写不敏感（TC-IMP-008）', () => {
    for (const name of [
      'a.MP4',
      'a.MOV',
      'a.WEBM',
      'a.M4V',
      'a.AVI',
      'a.MKV',
      'a.mp4',
    ]) {
      expect(isVideoFile({ name, type: '' })).toBe(true);
    }
  });

  it('非视频 MIME 且扩展名不在白名单 → 拒绝（.exe/.txt）', () => {
    expect(
      isVideoFile({ name: 'virus.exe', type: 'application/x-msdownload' }),
    ).toBe(false);
    expect(isVideoFile({ name: 'note.txt', type: 'text/plain' })).toBe(false);
    // 扩展名兜底不接受白名单外容器
    expect(isVideoFile({ name: 'clip.flv', type: '' })).toBe(false);
  });
});

describe('partitionVideoFiles（FR-03-2 顺序保持 + D-2 跳过计数）', () => {
  it('按选择顺序保留视频，统计非视频数量（TC-IMP-001 的 A,D,B,C 形态）', () => {
    const files = [
      file('f-a.mp4', 'video/mp4'),
      file('f-d.txt', 'text/plain'),
      file('f-b.mov', 'video/quicktime'),
      file('f-c.webm', 'video/webm'),
    ];
    const { accepted, skippedCount } = partitionVideoFiles(files);
    expect(accepted.map((f) => f.name)).toEqual([
      'f-a.mp4',
      'f-b.mov',
      'f-c.webm',
    ]);
    expect(skippedCount).toBe(1);
  });

  it('全部非视频：accepted 空、skipped=总数', () => {
    const { accepted, skippedCount } = partitionVideoFiles([
      file('a.txt'),
      file('b.exe'),
    ]);
    expect(accepted).toHaveLength(0);
    expect(skippedCount).toBe(2);
  });
});

describe('mediaDedupeKey（FR-03-6/TC-IMP-012 会话物理去重）', () => {
  it('同 name/size/lastModified 键一致；任一不同则不同', () => {
    const a = new File(['12345'], 'f-a.mp4', { lastModified: 100 });
    const same = new File(['12345'], 'f-a.mp4', { lastModified: 100 });
    const otherMtime = new File(['12345'], 'f-a.mp4', { lastModified: 200 });
    const otherSize = new File(['123456'], 'f-a.mp4', { lastModified: 100 });
    expect(mediaDedupeKey(a)).toBe(mediaDedupeKey(same));
    expect(mediaDedupeKey(a)).not.toBe(mediaDedupeKey(otherMtime));
    expect(mediaDedupeKey(a)).not.toBe(mediaDedupeKey(otherSize));
  });
});

describe('formatMediaDuration（LIB-10 MM:SS）', () => {
  it('验收单冻结样例：8000→00:08、12300→00:12、5000→00:05', () => {
    expect(formatMediaDuration(8000)).toBe('00:08');
    expect(formatMediaDuration(12300)).toBe('00:12');
    expect(formatMediaDuration(5000)).toBe('00:05');
  });

  it('分位进位与负值/零防御', () => {
    expect(formatMediaDuration(65_000)).toBe('01:05');
    expect(formatMediaDuration(0)).toBe('00:00');
    expect(formatMediaDuration(-5)).toBe('00:00');
    // 向下取整：12.9 秒显示 00:12
    expect(formatMediaDuration(12_900)).toBe('00:12');
  });
});

describe('libraryTitleForTab / isMaterialGridTab（FR-04-1/LIB-03/SHELL-14；FR-M15-05）', () => {
  it('五 Tab 冻结标题逐字正确（join 已退役）', () => {
    expect(libraryTitleForTab('materials')).toBe('我的素材');
    expect(libraryTitleForTab('cut')).toBe('视频剪辑');
    expect(libraryTitleForTab('ai')).toBe('AI视频素材生成');
    expect(libraryTitleForTab('music')).toBe('音频');
    expect(libraryTitleForTab('caption')).toBe('动态字幕');
    // 退役 join id 不重用：落到未知 Tab 回退素材标题，且不再是网格型。
    expect(libraryTitleForTab('join')).toBe('我的素材');
  });

  it('null/未知回退「我的素材」；仅 materials 为网格型', () => {
    expect(libraryTitleForTab(null)).toBe('我的素材');
    expect(libraryTitleForTab(undefined)).toBe('我的素材');
    expect(libraryTitleForTab('unknown')).toBe('我的素材');
    expect(isMaterialGridTab('materials')).toBe(true);
    expect(isMaterialGridTab('join')).toBe(false);
    expect(isMaterialGridTab('cut')).toBe(false);
    expect(isMaterialGridTab(null)).toBe(false);
  });
});
