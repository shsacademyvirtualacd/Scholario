import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createECDH } from 'node:crypto';
import fs from 'node:fs';

const gen = () => { const key = createECDH('prime256v1'); key.generateKeys(); return key.getPublicKey(); };
const key = gen();
const publicKey = key.toString('base64url');
const endpoint = 'https://push.fixture.invalid/one';
const owner = '00000000-0000-4000-8000-000000000001';
let stored, current, failWrite, failRead, failDelete, config, authUser, subscribeCount, unsubscribeCount, dbCalls, opts;
const reset = () => {
  stored = null; current = null; failWrite = failRead = failDelete = false;
  config = publicKey; authUser = owner; subscribeCount = unsubscribeCount = 0; dbCalls = [];
  opts = new Map();
};
const makeSubscription = (bytes = key) => ({
  endpoint, options: { applicationServerKey: Uint8Array.from(bytes).buffer },
  toJSON: () => ({ endpoint, keys: { p256dh: 'fixture-key', auth: 'fixture-auth' } }),
  unsubscribe: async () => { unsubscribeCount++; current = null; return true; },
});
const pushManager = {
  getSubscription: async () => current,
  subscribe: async ({ applicationServerKey }) => { assert.deepEqual(Buffer.from(applicationServerKey), key); subscribeCount++; current = makeSubscription(); return current; },
};
const reg = { active: {}, pushManager };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  serviceWorker: { ready: Promise.resolve(reg), register: async () => reg, getRegistration: async () => reg },
  userAgent: 'Chrome Android fixture',
}});
globalThis.Notification = { permission: 'granted' };
globalThis.window = { PushManager: {}, Notification: globalThis.Notification };
globalThis.localStorage = { getItem: key => opts.get(key) ?? null, setItem: (key,value) => opts.set(key,value), removeItem: key => opts.delete(key) };
globalThis.fetch = async url => {
  assert.equal(url, '/api/push/vapid-public-key');
  return config ? Response.json({ publicKey: config }) : Response.json({ error: 'not configured' }, { status: 503 });
};
globalThis.__pushFixtureDB = {
  auth: { getUser: async () => ({ data: { user: authUser ? { id: authUser } : null }, error: null }) },
  from(table) {
    assert.equal(table, 'push_subscriptions');
    const calls=[];
    const run = () => {
      dbCalls.push(calls);
      const action = calls.find(c => ['update','insert','delete'].includes(c[0]));
      if (action?.[0] === 'delete') {
        if (failDelete) return {error: {message:'delete failed'}};
        if (stored?.user_id === owner) stored = null;
        return {error:null};
      }
      if (action) {
        if (failWrite || (action[0] === 'insert' && stored)) return {error:{message:'write failed'}};
        assert.equal(action[1][0].user_id, owner);
        stored = action[1][0]; return {data: stored,error:null};
      }
      if (failRead) return {error:{message:'read failed'}};
      return {data: stored?.user_id === owner ? stored : null,error:null};
    };
    let q = new Proxy({}, {get(_, prop) {
      if (prop === 'then') return resolve => Promise.resolve(run()).then(resolve);
      return (...args) => { calls.push([prop,args]);return q; };
    }});
    return q;
  },
};
const out = await build({
  entryPoints:['src/lib/pushSubscriptionService.ts'], bundle:true, format:'esm',
  platform:'node', write:false, logLevel:'silent',
  define:{'import.meta.env.VITE_VAPID_PUBLIC_KEY':'""'},
  plugins:[{name:'mock', setup(b) {
    b.onResolve({filter:/^\.\/supabase$/},()=>({path:'fixture',namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase=globalThis.__pushFixtureDB;',loader:'js'}));
  }}],
});
const service = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
const profile = {id: owner,role:'teacher'};
test('missing or invalid public key fails before browser or DB changes, even on existing subscription', async () => {
  reset(); current=makeSubscription(); config=null;
  await assert.rejects(service.subscribeUserToPush(profile,true), /server notification key/);
  assert.equal(unsubscribeCount,0); assert.equal(subscribeCount,0); assert.equal(dbCalls.length,0);
  config='invalid'; await assert.rejects(service.resolvePushPublicKey(), /not configured/);
});
test('valid public key enables current owner and status verifies remote row', async () => {
  reset(); await service.subscribeUserToPush(profile,true);
  assert.equal(subscribeCount,1); assert.equal(stored.user_id,owner);
  assert.equal(await service.isPushSubscribed(owner),true);
  assert.equal(dbCalls.some(c => c.some(([op]) => op==='delete')),false);
});
test('failed save rolls back newly-created browser subscription; no false enabled status', async () => {
  reset(); failWrite=true;
  await assert.rejects(service.subscribeUserToPush(profile,true), /Could not save/);
  assert.equal(current,null); assert.equal(unsubscribeCount,1); assert.equal(stored,null);
  assert.equal(await service.isPushSubscribed(owner),false);
});
test('opening profile never replaces stale subscription or treats it active', async () => {
  reset(); current=makeSubscription(gen());
  assert.equal(await service.isPushSubscribed(owner),false);
  assert.equal(await service.subscribeUserToPush(profile),null);
  assert.equal(unsubscribeCount,0); assert.equal(dbCalls.length,0);
});
test('owner-scoped unsubscribe preserves opt-out through auth refresh', async () => {
  reset(); await service.subscribeUserToPush(profile,true);
  assert.equal(await service.unsubscribeUserFromPush(owner),true);
  assert.equal(await service.subscribeUserToPush(profile),null);
  assert.equal(subscribeCount,1);
  await service.subscribeUserToPush(profile,true); assert.equal(subscribeCount,2);
});
test('failed server deletion keeps existing browser subscription', async () => {
  reset(); await service.subscribeUserToPush(profile,true); failDelete=true;
  await assert.rejects(service.unsubscribeUserFromPush(owner),/Could not remove/);
  assert.equal(unsubscribeCount,0); assert.ok(current); assert.ok(stored);
});
test('wrong account cannot save or remove subscriptions; duplicate endpoint is never transferred', async () => {
  reset(); authUser='other-account';
  await assert.rejects(service.subscribeUserToPush(profile,true),/account changed/);
  assert.equal(dbCalls.length,0);
  authUser=owner; stored={user_id:'other-account',endpoint}; current=makeSubscription();
  await assert.rejects(service.subscribeUserToPush(profile,true),/Could not save/);
  assert.equal(stored.user_id,'other-account'); assert.ok(current);
});
test('DB status failure is accurate; controls use the explicit opt-in and granular error',async()=>{
  reset(); await service.subscribeUserToPush(profile,true); failRead=true;
  await assert.rejects(service.isPushSubscribed(owner),/Could not verify/);
  for (const path of ['src/components/common/NotificationsAndPrivacyCard.tsx','src/components/common/PushNotificationSettings.tsx']){
    const code=fs.readFileSync(path,'utf8');
    assert.match(code,/subscribeUserToPush\(profile, true\)/);
    assert.match(code,/await resolvePushPublicKey\(\)/);
    assert.match(code,/pushSettingsError\(error\)/);
    assert.doesNotMatch(code,/cleanupOutdatedSubscription|An error occurred while updating push notification settings/);
  }
});
