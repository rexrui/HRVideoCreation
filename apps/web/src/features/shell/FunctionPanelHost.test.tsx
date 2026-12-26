import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ToastProvider } from '../../components/ui/Toast';
import { createDefaultServices } from '../../bootstrap';
import { ServicesContext } from '../../servicesContext';
import { FunctionPanelHost } from './FunctionPanelHost';
import type { ShellTabId } from './shellTabs';

function mount(tab: ShellTabId) {
  const services = createDefaultServices({ attachDebugSurface: false });
  return render(
    <ServicesContext.Provider value={services}>
      <ToastProvider>
        <FunctionPanelHost activeTab={tab} kernel={services.kernel} />
      </ToastProvider>
    </ServicesContext.Provider>,
  );
}

describe('FunctionPanelHost（DEV5-04 三面板装配）', () => {
  it('music 挂载真实 AudioPanel（15 曲目，AudioPreviewPort 注入）', () => {
    mount('music');
    expect(screen.getByTestId('studio-audio-panel')).toBeInTheDocument();
    expect(screen.getAllByTestId('studio-music-row')).toHaveLength(15);
  });

  it('caption 挂载真实 CaptionPanel（15 个花字按钮，fx0–fx14 类名）', () => {
    mount('caption');
    expect(screen.getByTestId('studio-caption-panel')).toBeInTheDocument();
    const buttons = screen.getAllByTestId('studio-fx-button');
    expect(buttons).toHaveLength(15);
    expect(buttons[0]?.className).toContain('fx0');
    expect(buttons[14]?.className).toContain('fx14');
  });

  it('ai 挂载真实 AiPanel（提示输入 + 插入按钮 + 未接入标识）', () => {
    mount('ai');
    expect(screen.getByTestId('studio-ai-panel')).toBeInTheDocument();
    expect(screen.getByTestId('studio-ai-prompt-input')).toBeInTheDocument();
    expect(screen.getByTestId('studio-ai-insert-button')).toBeInTheDocument();
    expect(
      screen.getByTestId('studio-ai-unconnected-badge'),
    ).toBeInTheDocument();
  });

  it('cut 挂载 CutPanel（分割说明 + 多段首尾相接说明 + 同通道分割按钮）', () => {
    mount('cut');
    expect(screen.queryByTestId('studio-audio-panel')).toBeNull();
    expect(screen.queryByTestId('studio-caption-panel')).toBeNull();
    expect(screen.queryByTestId('studio-ai-panel')).toBeNull();
    expect(screen.getByTestId('studio-edit-panel')).toBeInTheDocument();
    expect(screen.getByTestId('studio-edit-hint')).toBeInTheDocument();
    expect(screen.getByTestId('studio-edit-join-hint')).toHaveTextContent(
      '导入多段视频即自动首尾相接',
    );
    expect(screen.getByTestId('studio-split-clip-button')).toBeDisabled();
  });
});
