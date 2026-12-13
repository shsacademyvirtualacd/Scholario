import test from 'node:test';
import assert from 'node:assert/strict';
import { storeApi } from '../src/storeApi';
class Bucket {
  data = new Map<string, any>();
  async get(k: string) {
    return this.data.get(k) || null;
  }
  async head(k: string) {
    return this.get(k);
  }
  async list({ prefix }: { prefix: string }) {
    return {
      objects: [...this.data.values()].filter((v) => v.key.startsWith(prefix)),
    };
  }
  async put(key: string, value: any, options: any = {}) {
    const old = this.data.get(key);
    if (
      (options.onlyIf?.etagDoesNotMatch && old) ||
      (options.onlyIf?.etagMatches && options.onlyIf.etagMatches !== old?.etag)
    )
      return null;
    const obj = {
      key,
      ...options,
      body: value,
      etag: crypto.randomUUID(),
      arrayBuffer: async () => new Response(value).arrayBuffer(),
      json: async () => JSON.parse(value),
    };
    this.data.set(key, obj);
    return obj;
  }
}
test('Independent booklet payments, proof privacy, account entitlements and review', async (t) => {
  const b = new Bucket();
  const env = {
    CHAT_ATTACHMENTS: b,
    SCHOLARIO_PROVISIONING_SUPABASE_URL: 'https://test.invalid',
    SUPABASE_ANON_KEY: 'mock',
  };
  const send = (action: string, body: any = {}, who = '') => {
    const form = body instanceof FormData;
    return storeApi(
      new Request('https://test.invalid/api/store/' + action, {
        method: 'POST',
        headers: {
          ...(who ? { Authorization: 'Bearer ' + who } : {}),
          'Content-Length': '2000',
        },
        body: form ? body : JSON.stringify(body),
      }),
      env,
    );
  };
  const previous = global.fetch;
  t.after(() => {
    global.fetch = previous;
  });
  global.fetch = async (path, opts) => {
    assert.equal(opts?.redirect, 'manual');
    const id = new Headers(opts?.headers).get('Authorization')!.slice(7);
    if (id === 'redirect') return Response.redirect('https://example.invalid/');
    const route = String(path).split('?')[0].split('/').pop();
    return Response.json(
      (
        {
          user: { id },
          class_offerings: [],
          profiles: [
            { role: id === 'admin' ? 'admin' : 'student', class_id: '9' },
          ],
          roster: [
            {
              suspended: false,
              fee_suspended: id === 'blocked',
              class_ids: [],
            },
          ],
          fee_statuses: [{ status: id === 'unpaid' ? 'unpaid' : 'paid' }],
          classes: id === 'otherGrade' ? [] : [{ grade: id === 'ten' ? '10' : id === 'eleven' ? '11' : '9' }],
        } as any
      )[route!],
    );
  };
  assert.equal((await send('seed?book=physics')).status, 403);
  await b.put('private-bookstore/v1/files/physics.pdf', 'private');
  const dl = 'download?book=physics';
  for (const actor of ['', 'otherGrade', 'unpaid', 'blocked'])
    assert.equal((await send(dl, {}, actor)).status, 403);
  assert.equal(await (await send(dl, {}, 'paid')).text(), 'private');
  for (const [grade,owner] of [[10,'ten'],[11,'eleven']] as const) {
    const sku = 'g' + grade + '-physics';
    await b.put('private-bookstore/v1/files/' + sku + '.pdf', sku);
    for (const actor of ['paid','ten','eleven','unpaid','blocked','']) {
      const r = await send('download?book=' + sku, {}, actor);
      assert.equal(r.status, actor === owner ? 200 : 403);
    }
    assert.equal((await send(dl, {}, owner)).status,403);
  }
  const proof = new FormData();
  const secret = 'f'.repeat(64);
  for (const [k, v] of Object.entries({
    name: 'Sample Buyer',
    phone: '03000000000',
    tx: 'AA000123',
    wallet: 'jazzcash',
    secret,
  }))
    proof.set(k, v);
  assert.equal((await send('order?book=physics', proof)).status, 400);
  proof.set('proof', new Blob(['%PDF-' + '.'.repeat(200)]), 'proof.pdf');
  const { ref } = await (await send('order?book=physics', proof)).json();
  assert.ok(ref);
  assert.equal((await send('queue')).status, 403);
  assert.equal((await send('queue', {}, 'redirect')).status, 503);
  assert.equal((await send('queue', {}, 'paid')).status, 403);
  assert.equal((await send('receipt', { ref }, 'unpaid')).status, 403);
  assert.equal((await send(dl, { ref, secret })).status, 403);
  proof.set('secret', 'e'.repeat(64));
  assert.equal((await send('order?book=physics', proof)).status, 409);
  const { orders } = await (await send('queue', {}, 'admin')).json();
  const decision = { ref, created: orders[0].created, status: 'approved' };
  assert.equal((await send('review', decision, 'paid')).status, 403);
  assert.equal((await send('review', decision, 'admin')).status, 200);
  assert.equal((await send('review', decision, 'admin')).status, 409);
  assert.equal((await send(dl, { ref, secret: 'e'.repeat(64) })).status, 403);
  assert.equal((await send('download?book=urdu', { ref, secret })).status, 403);
  assert.equal(await (await send(dl, { ref, secret })).text(), 'private');
  assert.equal(
    (await send('receipt', { ref }, 'admin')).headers.get('content-type'),
    'application/pdf',
  );

  assert.equal((await send('mine')).status,403);
  assert.equal((await send('status',{ref,secret},'unpaid')).status,403);
  assert.equal((await send(dl,{ref,secret},'unpaid')).status,403);
  proof.set('tx','AA000456');
  const account = await (await send('order?book=physics',proof,'unpaid')).json();
  assert.ok(account.ref);
  const copied = {ref:account.ref,secret:'e'.repeat(64)};
  assert.equal((await send('status',copied)).status,403);
  assert.equal((await send('status',copied,'blocked')).status,403);
  assert.equal((await send('status',copied,'unpaid')).status,200);
  for(const who of ['admin','blocked','paid'])
    assert.deepEqual((await (await send('mine',{},who)).json()).orders,[]);
  const mine = (await (await send('mine',{},'unpaid')).json()).orders;
  assert.equal(mine.length,1);
  assert.equal(mine[0].ref,account.ref);
  assert.deepEqual(Object.keys(mine[0]).sort(),['created','ref','sku','status']);
});
