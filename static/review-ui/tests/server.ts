import { createServer, preview } from 'vite';

export default async function start() {
  const network = { host: '127.0.0.1', port: 4173, strictPort: true };
  const server = process.env.FRAMEMARK_TEST_PREVIEW === '1'
    ? await preview({ preview: network, build: { outDir: process.env.FRAMEMARK_TEST_PREVIEW_DIR ?? 'dist' } })
    : await (await createServer({ server: network })).listen();
  try {
    const forge = await createServer({ mode: 'forge', server: { ...network, port: 4176 } });
    await forge.listen();
    return async () => { await Promise.all([server.close(), forge.close()]); };
  } catch (error) {
    await server.close();
    throw error;
  }
}
