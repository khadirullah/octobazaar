// Draws one simple SVG picture per sample product into images/.
// Run it with `npm run images` after changing seed-data.js.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEED_PRODUCTS } from '../src/seed-data.ts';
import type { SeedProduct } from '../src/types.ts';

const imagesFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'images');

type Category = 'mobiles' | 'tvs' | 'fashion';

const STYLE: Record<Category, { background: string; accent: string }> = {
  mobiles: { background: '#e8f0fe', accent: '#1a56db' },
  tvs: { background: '#e6f6f0', accent: '#047857' },
  fashion: { background: '#fdf0e7', accent: '#c2410c' },
};

const SHAPES: Record<Category, (accent: string) => string> = {
  mobiles: (accent) => `
    <rect x="150" y="70" width="100" height="190" rx="16" fill="#ffffff" stroke="${accent}" stroke-width="6"/>
    <rect x="162" y="92" width="76" height="140" rx="4" fill="${accent}" opacity="0.18"/>
    <circle cx="200" cy="246" r="6" fill="${accent}"/>`,
  tvs: (accent) => `
    <rect x="95" y="80" width="210" height="140" rx="8" fill="#ffffff" stroke="${accent}" stroke-width="6"/>
    <rect x="109" y="94" width="182" height="112" rx="2" fill="${accent}" opacity="0.18"/>
    <rect x="185" y="222" width="30" height="22" fill="${accent}"/>
    <rect x="150" y="244" width="100" height="10" rx="5" fill="${accent}"/>`,
  fashion: (accent) => `
    <path d="M160 80 L130 92 L100 130 L128 150 L142 134 L142 255 L258 255 L258 134 L272 150 L300 130 L270 92 L240 80
             Q200 112 160 80 Z" fill="#ffffff" stroke="${accent}" stroke-width="6" stroke-linejoin="round"/>
    <path d="M168 84 Q200 104 232 84" fill="none" stroke="${accent}" stroke-width="4" opacity="0.6"/>`,
};

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function drawProduct(product: SeedProduct): string {
  const category = product.category as Category;
  const { background, accent } = STYLE[category];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <rect width="400" height="400" fill="${background}"/>
  ${SHAPES[category](accent)}
  <text x="200" y="305" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" font-weight="700" fill="${accent}">${escapeXml(product.brand)}</text>
  <text x="200" y="333" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#1f2937">${escapeXml(product.name)}</text>
</svg>
`;
}

function drawCategoryDefault(category: Category): string {
  const { background, accent } = STYLE[category];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <rect width="400" height="400" fill="${background}"/>
  ${SHAPES[category](accent)}
</svg>
`;
}

for (const product of SEED_PRODUCTS) {
  writeFileSync(path.join(imagesFolder, `${product._id}.svg`), drawProduct(product));
}
for (const category of Object.keys(STYLE) as Category[]) {
  writeFileSync(path.join(imagesFolder, `default-${category}.svg`), drawCategoryDefault(category));
}

console.log(`Wrote ${SEED_PRODUCTS.length + Object.keys(STYLE).length} images to ${imagesFolder}`);
