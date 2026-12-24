import { build } from 'esbuild';
import { mkdir, rm, copyFile, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import artwork from './artwork.json' with { type: 'json' };

// Only browser files, compiled ABIs, and the project's public contract sources go in dist.
await rm('dist', { recursive: true, force: true });
await mkdir('dist/assets/fonts', { recursive: true });
for (const file of ['index.html', 'style.css', 'assets/mark.svg']) {
  await copyFile('web/' + file, 'dist/' + file);
}
for (const v of ['', 'V2', 'V3']) {
  const name = 'ConfidentialLaunch' + v + '.sol';
  const compilerInput = (v ? v.toLowerCase() + '-' : '') + 'standard-input.json';
  await copyFile('contracts/' + name, 'dist/' + name + '.txt');
  await copyFile('build/' + compilerInput, 'dist/' + compilerInput);
}
// The fonts and launch artwork are optional. Never execute remote scripts.
if (!process.argv.includes('--offline')) {
  await Promise.all(Object.entries(artwork).map(async ([name, expected]) => {
    try {
      const url = new URL(name, 'https://privacy.meme/confidential/assets/');
      const res = await fetch(url, {redirect:'error', signal:AbortSignal.timeout(15000)});
      if (!res.ok) throw Error('HTTP ' + res.status);
      const data = Buffer.from(await res.arrayBuffer());
      if (createHash('sha256').update(data).digest('hex') !== expected) throw Error('hash mismatch');
      await writeFile('dist/assets/' + name, data);
    } catch (e) { console.warn('Skipping optional artwork', name, e.message); }
  }));
}
await copyFile('node_modules/@zama-fhe/sdk/dist/esm/encrypt.worker.js', 'dist/encrypt.worker.js');
await build({
  entryPoints: ['web/src/main.js'], outdir:'dist/src', format:'esm', splitting:true,
  platform:'browser', external:['node:url'], target:'es2022', bundle:true, minify:true,
  legalComments:'linked', chunkNames:'chunks/[name]-[hash]', define:{'process.env.NODE_ENV':'"production"'}
});
let notes = await readFile('NOTICE','utf8');
for (const pkg of ['@zama-fhe/sdk','@fhevm/sdk','@fhevm/solidity','@openzeppelin/contracts','@openzeppelin/confidential-contracts','ethers','viem']) {
  for (const f of ['LICENSE','LICENSE.md','LICENSE.txt','license']) {
    const data = await readFile('node_modules/' + pkg + '/' + f,'utf8').catch(()=>null);
    if (data) { notes += '\n' + pkg + '\n' + data + '\n'; break; }
  }
}
await writeFile('dist/licenses.txt', notes);
