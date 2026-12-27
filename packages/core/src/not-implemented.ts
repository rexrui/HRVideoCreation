/**
 * M0 契约骨架统一占位：DEV 填充实现时把各 throw 替换为真实逻辑。
 * 抛错（而非静默返回）保证骨架绝不伪装成已实现。
 *
 * params 保留调用现场入参（挂在错误对象上供测试/调试），同时让骨架函数
 * 形参在签名处即被消费（lint 无未使用参数）；不序列化（可能含大对象/环）。
 */
export function notImplemented(
  symbol: string,
  owner: string = 'DEV1-02',
  ...params: readonly unknown[]
): never {
  const error: Error & {
    skeletonSymbol?: string;
    skeletonParams?: readonly unknown[];
  } = new Error(
    `[SA-02 skeleton] ${symbol} 尚未实现（${owner} 按数据契约填充）`,
  );
  error.skeletonSymbol = symbol;
  error.skeletonParams = params;
  throw error;
}
