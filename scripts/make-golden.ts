// Writes seed/golden/golden-cases.json from the synthetic templates (npm run make-golden).
import fs from 'node:fs';
import { goldenSet } from '../server/synthetic';
const g = goldenSet();
fs.writeFileSync('seed/golden/golden-cases.json', JSON.stringify(g, null, 1));
console.log(`${g.length} golden cases written`);
