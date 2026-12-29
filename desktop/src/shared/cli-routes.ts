import { appConfig } from './config.ts';

export function projectBlobPath(projectId: string, name: string) {
  return appConfig.routes.projectBlob
    .replace('{id}', encodeURIComponent(projectId))
    .replace('{name}', encodeURIComponent(name));
}

export function messengerThreadPath(kind: 'messengerMessages' | 'messengerFiles', id: string) {
  return appConfig.routes[kind].replace('{id}', encodeURIComponent(id));
}
