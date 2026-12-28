// zca-js 2.4.0 omits the wasm-bindgen Error constructor used by the pinned Zalo Web module.
import { readFileSync, writeFileSync } from 'node:fs';
const path = new URL('./node_modules/zca-js/dist/sync/zproto.js', import.meta.url);
const source = readFileSync(path, 'utf8');
if (!source.includes('__wbindgen_error_new:')) {
  const marker = '        __wbindgen_string_new:';
  if (!source.includes(marker)) throw new Error('Check the zca-js sync adapter before upgrading');
  const binding = '        __wbindgen_error_new: (ptr, len) => addHeapObject(new Error(getString(ptr, len))),';
  writeFileSync(path, source.replace(marker, binding + '\n' + marker));
}
