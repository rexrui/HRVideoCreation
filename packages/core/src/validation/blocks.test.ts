/**
 * 多轨块校验辅助单测（PRD §B2.2）：音量/区间/坐标/重复 linked/钳制。
 */
import { describe, expect, it } from 'vitest';
import {
  BLOCK_VALID,
  clampBlockInterval,
  clampCaptionPosition,
  findDuplicateLinkedBlock,
  normalizeVolumeInteger,
  validateAudioSource,
  validateBlockInterval,
  validateCaptionPosition,
} from './blocks';
import type { Project } from '../model/project';
import type { ClipId } from '../model/ids';

function projectWith(linkedClipIds: ReadonlyArray<string>): Project {
  return {
    id: 'proj_aaaaaaaa-0000-4000-8000-000000000001',
    name: 'x',
    clips: [],
    musicBlocks: [],
    audioBlocks: linkedClipIds.map((id, index) => ({
      id: `blk_cccccccc-000${String(index + 1)}-4000-8000-cccccccccccc`,
      kind: 'audio' as const,
      mediaId: 'media_11111111-1111-4111-8111-111111111111',
      linkedClipId: id as ClipId,
      sourceStartMs: 0,
      sourceEndMs: 1000,
      startMs: 0,
      durationMs: 1000,
      volume: 100,
      muted: false,
    })),
    captionBlocks: [],
  };
}

describe('块校验辅助', () => {
  it('normalizeVolumeInteger 0..100 整数', () => {
    expect(normalizeVolumeInteger(0)).toBe(0);
    expect(normalizeVolumeInteger(100)).toBe(100);
    expect(normalizeVolumeInteger(-1)).toBeNull();
    expect(normalizeVolumeInteger(101)).toBeNull();
    expect(normalizeVolumeInteger(1.5)).toBeNull();
  });

  it('validateBlockInterval：非负整数起点 + ≥200ms 时长', () => {
    expect(validateBlockInterval(0, 200)).toBe(BLOCK_VALID);
    expect(validateBlockInterval(-1, 2000).ok).toBe(false);
    expect(validateBlockInterval(0, 199).ok).toBe(false);
    expect(validateBlockInterval(1.5, 2000).ok).toBe(false);
  });

  it('clampBlockInterval：尊重期望起点，块尾不超 total，时长不短于 200', () => {
    expect(clampBlockInterval(1000, 10_000, 5000)).toEqual({
      startMs: 1000,
      durationMs: 4000,
    });
    expect(clampBlockInterval(0, 3000, 5000)).toEqual({
      startMs: 0,
      durationMs: 3000,
    });
    expect(clampBlockInterval(99_999, 200, 5000).startMs).toBe(4800);
  });

  it('validateAudioSource：区间合法且长度等于 durationMs', () => {
    expect(validateAudioSource(0, 1000, 1000).ok).toBe(true);
    expect(validateAudioSource(-1, 1000, 1001).ok).toBe(false);
    expect(validateAudioSource(500, 400, -100).ok).toBe(false);
    expect(validateAudioSource(0, 1000, 900).ok).toBe(false);
  });

  it('validateCaptionPosition/clampCaptionPosition：[0,1] + 4% 安全边', () => {
    expect(validateCaptionPosition(0, 1).ok).toBe(true);
    expect(validateCaptionPosition(-0.01, 0.5).ok).toBe(false);
    expect(validateCaptionPosition(1.01, 0.5).ok).toBe(false);
    expect(clampCaptionPosition(0, 1)).toEqual({ posX: 0.04, posY: 0.96 });
    expect(clampCaptionPosition(0.5, 0.5)).toEqual({ posX: 0.5, posY: 0.5 });
  });

  it('findDuplicateLinkedBlock：同 clip 至多一个 linked（可排除自身）', () => {
    const doc = projectWith(['clip_aaaaaaaa-0001-4000-8000-aaaaaaaaaaaa']);
    const clipId = 'clip_aaaaaaaa-0001-4000-8000-aaaaaaaaaaaa' as ClipId;
    expect(findDuplicateLinkedBlock(doc, clipId)).toBe(true);
    expect(
      findDuplicateLinkedBlock(
        doc,
        clipId,
        'blk_cccccccc-0001-4000-8000-cccccccccccc',
      ),
    ).toBe(false);
    expect(
      findDuplicateLinkedBlock(
        doc,
        'clip_aaaaaaaa-0002-4000-8000-aaaaaaaaaaaa',
      ),
    ).toBe(false);
  });
});
