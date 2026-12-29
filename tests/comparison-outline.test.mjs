import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const source=readFileSync('src/components/home/ComparisonSection.tsx','utf8');
test('mobile/tablet and desktop columns keep the rounded fill but have no purple rectangle border',()=>{
 const headers=[...source.matchAll(/<th className="[^"]*bg-\[#7C3AED\]\/\[0\.10\][^"]*">/g)].map(m=>m[0]);
 const cells=[...source.matchAll(/<td\s+className=\{\x60[^\x60]*bg-\[#7C3AED\]\/\[0\.10\][^\x60]*\x60\}/g)].map(m=>m[0]);
 assert.equal(headers.length,2);assert.equal(cells.length,2);
 for(const header of headers){assert.match(header,/rounded-t-\[16px\]/);assert.doesNotMatch(header,/\bborder-(?:x|t|b|\[#7C3AED\])/);}
 for(const cell of cells){assert.match(cell,/rounded-b-\[16px\]/);assert.doesNotMatch(cell,/\bborder-(?:x|t|b|\[#7C3AED\])/);}
 assert.equal((source.match(/rounded-full bg-\[#7C3AED\] text-white flex items-center justify-center/g)||[]).length,2);
 assert.equal((source.match(/shadow-xs mb-1">/g)||[]).length,2);
 assert.equal((source.match(/border-b border-black\/\[0\.06\]/g)||[]).length,3);
});
