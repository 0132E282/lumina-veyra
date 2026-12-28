// The UI talks to the Lumina CLI. In the browser fixture, commands go to the recorded mock and events are pushed by hand.
const stubs = {
  luminaCli: `export const requestLuminaCli = (command, input) => window.__TAURI_INTERNALS__.invoke(command, input);
  export const pollLuminaEvents = () => new Promise(() => {});
  export const uploadLuminaBlob = async () => {};
  export const downloadLuminaBlob = async () => new ArrayBuffer(0);`,
  luminaEvents: `export const subscribeLuminaEvents = (topic, onEvent) => {
    (window.luminaListeners ||= {})[topic] = onEvent;
    return () => delete window.luminaListeners[topic];
  };`,
};

export async function stubCli(page) {
  for (const [name, body] of Object.entries(stubs))
    await page.route(
      (url) => url.pathname === `/src/features/ai/${name}.ts`,
      (route) => route.fulfill({ contentType: 'text/javascript', body }),
    );
}
