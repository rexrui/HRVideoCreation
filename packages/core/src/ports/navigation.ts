/**
 * NavigationPort（附带 seam，非六端口；ADR-0011 §3.7）。
 * P1 实现为禁用按钮 no-op + tooltip「工作台将在后续阶段开放」（OQ-1）。
 */
export interface NavigationPort {
  goWorkbench(): void;
}
