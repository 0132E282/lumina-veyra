// The UI talks to the Lumina CLI. In the browser fixture, commands go to the recorded mock and events are pushed by hand.
const stubs = {
  '/src/shared/luminaCli.ts': `export const requestLuminaCli = (command, input) => window.__TAURI_INTERNALS__.invoke(command, input);
  export const pollLuminaEvents = () => new Promise(() => {});
  export const uploadLuminaBlob = async (project, name) => { (window.uploads ||= []).push([project, name]); };
  export const connectedCliPort = () => null;
  export const subscribeCliConnection = () => () => {};
  export const connectCli = async () => {};
  export const disconnectCli = () => {};
  export const downloadLuminaBlob = async () => new ArrayBuffer(0);`,
  '/src/shared/luminaEvents.ts': `const listeners = new Map();
    export const subscribeLuminaEvents = (topic, onEvent) => {
      const callbacks = listeners.get(topic) ?? new Set();
      listeners.set(topic, callbacks);
      callbacks.add(onEvent);
      (window.luminaListeners ||= {})[topic] = event => callbacks.forEach(callback => callback(event));
      return () => callbacks.delete(onEvent);
    };`,
};

export async function stubCli(page) {
  for (const [path, body] of Object.entries(stubs))
    await page.route(
      (url) => url.pathname === path,
      (route) => route.fulfill({ contentType: 'text/javascript', body }),
    );
}
