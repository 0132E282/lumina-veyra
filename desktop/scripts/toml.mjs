// Vite and esbuild do not read TOML; these plugins turn a `.toml` import into a plain object.
import { readFile } from 'node:fs/promises';
import { parse } from 'smol-toml';

export const readToml = async (file) => parse(await readFile(file, 'utf8'));

export const viteToml = {
  name: 'lumina-toml',
  transform(code, id) {
    if (!id.endsWith('.toml')) return null;
    return { code: `export default ${JSON.stringify(parse(code))};`, map: null };
  },
};

export const esbuildToml = {
  name: 'lumina-toml',
  setup(build) {
    build.onLoad({ filter: /\.toml$/ }, async ({ path }) => ({
      contents: JSON.stringify(await readToml(path)),
      loader: 'json',
    }));
  },
};
