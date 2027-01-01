import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
const out=await build({stdin:{contents:"export * from './src/components/store/bookletPolicy.ts'; export * from './src/lib/studentSections.ts';",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm'});
const mod=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
const skus=[mod.URDU_GRAMMAR_SKU,mod.ENGLISH_GRAMMAR_SKU,mod.ENGLISH_LITERATURE_SKU];
test('all three premium booklets are priced separately across every tuition grade, and standard books also require purchase',()=>{
 for(const sku of skus){assert.equal(mod.isPremiumBooklet(sku),true);assert.equal(mod.tuitionIncludes(sku,[9,10,11,12]),false);assert.equal(mod.tuitionIncludes(sku,[]),false);assert.equal(mod.physicalPrice(sku),989);}
 assert.equal(mod.PDF_PRICE,999);assert.equal(mod.tuitionIncludes('g10-english',[10]),false);assert.equal(mod.GUEST_RECOVERY_DOWNLOAD_LIMIT,5);
});
test('unpaid student store remains independently accessible from every granted or restricted landing page',()=>{
 for(const grants of [[],['tests'],['notes'],['tests','notes']])assert.equal(mod.canOpenStudentPath('/student/store',false,grants),true);
 assert.equal(mod.canOpenStudentPath('/student',false,[]),false);
});
test('dashboard renders premium shelf and unpaid home includes it without changing route gates',async()=>{
 const shelf=await readFile('src/components/student/PremiumBookletShelf.tsx','utf8');
 assert.match(shelf,/books.filter\(book => isPremiumBooklet\(book.sku\)\)/);
 assert.match(shelf,/Every store booklet requires a separate purchase, even with paid tuition/);
 assert.match(shelf,/pdfPrice\(book.sku\)/);assert.match(shelf,/also qualify/);
 assert.match(shelf,/premiumStore \+ '&book=' \+ encodeURIComponent\(book.sku\)/);
 assert.doesNotMatch(shelf,/Download PDF|download\(/);
 assert.match(await readFile('src/pages/student/StudentDashboardPage.tsx','utf8'),/<PremiumBookletShelf \/>/);
 assert.match(await readFile('src/components/student/StudentShell.tsx','utf8'),/feeStatus !== 'paid' && location.pathname === unpaidStudentHome\(sections\).split\('\?'\)\[0\] && <PremiumBookletShelf \/>/);
});
test('premium view filters by genuine SKU and checkout relies on existing verified access',async()=>{
 const p=await readFile('src/components/store/StorePage.tsx','utf8');
 assert.match(p,/premiumOnly && books.some\(b => b.sku === params.get\('book'\) && isPremiumBooklet\(b.sku\)\)/);
 assert.match(p,/premiumOnly \? books.filter\(b => isPremiumBooklet\(b.sku\) && \(!targetBook \|\| b.sku === targetBook\)\)/);
 assert.doesNotMatch(p,/tuitionIncludes/);assert.match(p,/access\?\.purchases.includes\(b.sku\)/);
});
