/**
 * 极小 className 拼接（ADR-0010 白名单含 clsx 但当前未引入；
 * DEV5-03 组件壳只需真值拼接，不为此新增运行时依赖）。
 */
export function cx(
  ...parts: ReadonlyArray<string | false | null | undefined>
): string {
  return parts
    .filter((part) => typeof part === 'string' && part.length > 0)
    .join(' ');
}
