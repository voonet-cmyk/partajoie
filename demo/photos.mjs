// Dessine une « photo » par objet (grand emoji sur fond coloré).
import { chromium } from 'playwright';
import fs from 'node:fs';
import { items } from './data.mjs';
fs.mkdirSync('photos', { recursive: true });
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 640, height: 480 } });
for (const [k, i] of Object.entries(items)) {
  await p.setContent(`<body style="margin:0;height:100vh;display:grid;place-items:center;font-size:230px;background:radial-gradient(circle at 50% 40%,#fff,${i[6]} 75%)">${i[5]}</body>`);
  await p.screenshot({ path: `photos/${k}.jpg`, type: 'jpeg', quality: 78 });
}
await b.close();
console.log(Object.keys(items).length + ' images');
