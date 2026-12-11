import { readFileSync, writeFileSync } from 'node:fs';

const [variant, ...extraArgs] = process.argv.slice(2);
if (!['sharing', 'marketplace'].includes(variant) || extraArgs.length) {
  console.error('Usage: node scripts/variant.mjs <sharing|marketplace>');
  process.exit(1);
}

const manifests = new URL('../manifests/', import.meta.url);
const template = readFileSync(new URL('template.yml', manifests), 'utf8').replace(/\r\n/g, '\n');
const { appId, appNameSuffix, compatibility } = JSON.parse(
  readFileSync(new URL(`${variant}.json`, manifests), 'utf8'),
);
const products = Object.entries(compatibility);
const compatibilityBlock = products.length
  ? '  compatibility:\n' + products.map(([product, { required }]) =>
      `    ${product}:\n      required: ${required}\n`).join('')
  : '';

const manifest = template
  .replace('{{appId}}', () => appId)
  .replace('{{compatibility}}\n', () => compatibilityBlock);
writeFileSync(new URL('../manifest.yml', import.meta.url), manifest);
console.log(`Generated manifest.yml for FrameMark${appNameSuffix} (${appId})`);
