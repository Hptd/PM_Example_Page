export function friendlyErrorMessage(error: unknown, fallback = '请求失败'): string {
  const raw = error instanceof Error ? error.message : fallback
  if (/List should have at most|after validation|^messages:/i.test(raw)) {
    return '对话记录保存失败，请稍后重试'
  }
  if (
    /String should have at (least|at most)|Input should be|Field required|Extra inputs are not permitted|validation error/i.test(
      raw
    )
  ) {
    return '请求参数校验失败，请检查填写内容后重试'
  }
  return raw || fallback
}
