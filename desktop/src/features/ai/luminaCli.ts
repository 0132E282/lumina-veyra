import { appConfig } from '../../shared/config.ts';
import { requestLuminaCli as request } from '../../shared/luminaCli';

export { downloadLuminaBlob, uploadLuminaBlob, pollLuminaEvents, type LuminaEventRecord } from '../../shared/luminaCli';

export function requestLuminaCli<T = unknown>(
  command: string,
  input: Record<string, unknown>,
  timeoutMs = 30_000,
  path = appConfig.routes.dispatch,
) {
  if (path === appConfig.routes.dispatch) return request<T>(command, input, timeoutMs, 'dispatch');
  if (path === appConfig.routes.videoExport) return request<T>(command, input, timeoutMs, 'videoExport');
  return Promise.reject(new Error('Đường dẫn Lumina CLI không hợp lệ.'));
}
