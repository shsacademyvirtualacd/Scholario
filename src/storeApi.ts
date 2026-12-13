// R2 objects under this prefix are never served through the chat attachment handler.
const prefix = 'private-bookstore/v1/';
const books: Record<string, string> = {
  'tarjuma-tul-quran':
    'fb681de197daba1c7a4f4b728e5cde0e89183c07bee89efba59a6c83eadf5e6a',
  mathematics: 'b6b204208c33d6845f418e20cb5f61e869c8f4ba9ec3e54f01c9f43e45ecaa4f',
  physics: 'c30072d1a1d8ce4b2513409473d7a6a9a2bf062cb56946ecba267cafd7640e64',
  urdu: '6b1d31ae91d66449f84a77792cb473c8af5fe7b0b1a513bbef237152fddfac80',
  chemistry: '90753a14de06b2b172bcd8d1f6f02127afa2c617096889f26e89fc978e1d3433',
  biology: '2e4a96a4e3f4446251d9b5f78c78ad3cb8444b20e57cb63bb3b34e882265540b',
  english: '266a35f5bb491668e6fa0a8793aad36c711162a0480e29a40e0d8b54ff0b63a2',
  'computer-science':
    '92865c47b03b4e777e21595b4c320e96e9925512fdc0af9c4e969eba8ee7d4e4',
  islamiat: '76f33c73aee6d4a9d1c0fe48189df4c7c2414e76f177077b8ab34842314c71eb',
};
const binaryHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};
function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
function error(message: string, status = 400) {
  return json({ error: message }, status);
}
async function hash(value: string | ArrayBuffer) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    typeof value === 'string' ? new TextEncoder().encode(value) : value,
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
async function identity(req: Request, env: any) {
  const authorization = req.headers.get('Authorization');
  if (!authorization) return { id: '', admin: false, paid: false };
  const url = env.SCHOLARIO_PROVISIONING_SUPABASE_URL;
  const key =
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    env.VITE_DATABASE_ANON_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SCHOLARIO_PROVISIONING_SERVICE_KEY ||
    req.headers.get('X-Supabase-Anon-Key');
  if (!key || !url) throw Error('auth');
  const get = async (path: string) => {
    const r = await fetch(url + path, {
      headers: { authorization, apikey: key },
      redirect: 'error',
    });
    if (!r.ok) throw Error('auth');
    return r.json() as Promise<any>;
  };
  const { id } = await get('/auth/v1/user');
  if (!id) throw Error('auth');
  const [profile] = await get(
    '/rest/v1/profiles?id=eq.' + id + '&select=role,class_id',
  );
  if (!profile) return { id, admin: false, paid: false };
  if (profile.role === 'admin') return { id, admin: true, paid: false };
  if (profile.role !== 'student') return { id, admin: false, paid: false };
  const [fees, roster] = await Promise.all([
    get('/rest/v1/fee_statuses?student_id=eq.' + id + '&select=status'),
    get(
      '/rest/v1/roster?profile_id=eq.' +
        id +
        '&role=eq.student&select=suspended,fee_suspended,class_ids',
    ),
  ]);
  const eligible = roster.filter((r: any) => !r.suspended && !r.fee_suspended);
  const classes = [
    ...new Set(
      eligible
        .flatMap((r: any) => r.class_ids || [])
        .filter((v: string) => /^[a-f0-9-]{36}$/i.test(v)),
    ),
  ];
  if (!classes.length && eligible.length && profile.class_id)
    classes.push(profile.class_id);
  // Older rosters store offering IDs instead of class IDs.
  if (classes.length && fees[0]?.status === 'paid') {
    const offerings = await get(
      '/rest/v1/class_offerings?select=class_id&id=in.(' +
        classes.join(',') +
        ')',
    );
    for (const row of offerings) if (row.class_id) classes.push(row.class_id);
  }
  const paid =
    fees[0]?.status === 'paid' &&
    classes.length > 0 &&
    (
      await get(
        '/rest/v1/classes?grade=eq.9&select=id&id=in.(' +
          classes.join(',') +
          ')',
      )
    ).length > 0;
  return { id, admin: false, paid };
}
const keyOf = (sku: string) => prefix + 'files/' + sku + '.pdf';
const orderKey = (ref: string) => prefix + 'orders/' + ref;
const owned = (id: string, sku: string) => prefix + 'owned/' + id + '/' + sku;
const valid = (s: string) => /^[a-f0-9]{64}$/.test(s);
export async function storeApi(req: Request, env: any) {
  const bucket = env.CHAT_ATTACHMENTS;
  if (!bucket) return error('Store storage is temporarily unavailable.', 503);
  const url = new URL(req.url);
  const action = url.pathname.split('/').pop();
  const sku = url.searchParams.get('book') || '';
  if (req.method === 'GET' && action === 'import-edition') {
    // A file picker for the immutable, hash-pinned edition. No listing or read access.
    return new Response(
      `<!doctype html><title>Scholario · Import edition</title><h1>Grade 9 • Mathematics 2026</h1><p>Only exact copies of the approved Mathematics PDF are accepted. Existing books cannot be replaced.</p><input type="file" multiple accept="application/pdf"><button>Import approved PDFs</button><pre></pre><script>
    document.querySelector('button').onclick=async function(){
    this.disabled=true;const log=document.querySelector('pre');
    for(const file of document.querySelector('input').files){
    const key=file.name.split('.')[0];try{
    const r=await fetch('/api/store/seed?book='+encodeURIComponent(key),{method:'POST',body:file});
    log.textContent+=key+(r.ok?' ready':' failed '+r.status)+'\\n';
    }catch{log.textContent+=key+' failed\\n'}}
    this.disabled=false}
    </script>`,
      {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy':
            "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; frame-ancestors 'none'",
        },
      },
    );
  }
  if (req.method === 'GET' && action === 'catalog') {
    const available = (
      await bucket.list({ prefix: prefix + 'files/' })
    ).objects.map((x: any) => x.key.slice((prefix + 'files/').length, -4));
    return json({ available });
  }
  if (
    req.method !== 'POST' ||
    (req.headers.get('Origin') && req.headers.get('Origin') !== url.origin)
  )
    return error('Unsupported request', 403);
  try {
    if (
      ['order', 'download'].includes(action!) &&
      !Object.prototype.hasOwnProperty.call(books, sku)
    )
      return error('Unknown booklet.');
    if (action === 'seed') {
      // Immutable import. Only the exact owner-provided bytes can ever be accepted.
      if (await bucket.head(keyOf(sku))) return json({ ready: true });
      if (sku !== 'mathematics' || Number(req.headers.get('content-length')) !== 39408051)
        return error('Wrong file.');
      const bytes = await req.arrayBuffer();
      if ((await hash(bytes)) !== books[sku])
        return error('File does not match the approved edition.');
      await bucket.put(keyOf(sku), bytes, {
        onlyIf: { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: 'application/pdf' },
      });
      return json({ ready: true });
    }
    const actor = await identity(req, env);
    if (action === 'access') {
      const purchases = actor.id
        ? (await bucket.list({ prefix: owned(actor.id, '') })).objects.map(
            (o: any) => o.key.split('/').pop(),
          )
        : [];
      return json({ included: actor.paid, admin: actor.admin, purchases });
    }
    if (action === 'order') {
      if (!(await bucket.head(keyOf(sku))))
        return error('Booklet unavailable. Please contact the academy.', 409);
      if (
        actor.paid ||
        actor.admin ||
        (actor.id && (await bucket.head(owned(actor.id, sku))))
      )
        return error('This booklet is already included. Refresh your Store.');
      const length = Number(req.headers.get('content-length'));
      if (!length || length > 3200000)
        return error('Choose a receipt under 3 MB.');
      const form = await req.formData();
      const read = (name: string) => String(form.get(name) || '').trim();
      const wallet = read('wallet'),
        tx = read('tx').toUpperCase().replace(/[ -]/g, ''),
        name = read('name'),
        phone = read('phone')
          .replace(/[ +()-]/g, '')
          .replace(/^03/, '923'),
        secret = read('secret');
      const proof = form.get('proof');
      if (
        !['easypaisa', 'jazzcash'].includes(wallet) ||
        !valid(secret) ||
        !/^923\d{9}$/.test(phone) ||
        !/^[-\p{L}\p{M} .']{2,60}$/u.test(name) ||
        !/^[A-Z0-9]{5,48}$/.test(tx)
      )
        return error(
          'Check your name, Pakistani WhatsApp number and transaction ID.',
        );
      if (
        !proof ||
        typeof proof === 'string' ||
        proof.size > 3145728 ||
        proof.size < 100
      )
        return error('Attach a receipt up to 3 MB.');
      const bytes = await proof.arrayBuffer(),
        sig = new Uint8Array(bytes, 0, 5);
      const type =
        sig[0] === 255 && sig[1] === 216 && sig[2] === 255
          ? 'image/jpeg'
          : sig[0] === 137 && sig[1] === 80 && sig[2] === 78 && sig[3] === 71
            ? 'image/png'
            : new TextDecoder().decode(sig) === '%PDF-'
              ? 'application/pdf'
              : '';
      if (!type) return error('Choose a JPG, PNG or PDF receipt.');
      const ref = await hash(wallet + ':' + tx),
        digest = await hash(secret);
      const old = await bucket.head(orderKey(ref));
      if (
        old &&
        old.customMetadata.digest === digest &&
        old.customMetadata.sku === sku
      )
        return json({ ref, status: old.customMetadata.status });
      if (old && old.customMetadata.status !== 'rejected')
        return error(
          'Transaction already submitted. Check My orders or contact the academy before paying again.',
          409,
        );
      const ip = await hash(req.headers.get('CF-Connecting-IP') || phone);
      const limit = prefix + 'limits/' + ip;
      const last = await bucket.get(limit);
      const recent: number[] = last
        ? (await last.json()).filter((n: number) => Date.now() - n < 3600000)
        : [];
      if (recent.length >= 16)
        return error('Too many submissions. Contact the academy.', 429);
      if (
        !(await bucket.put(limit, JSON.stringify([...recent, Date.now()]), {
          onlyIf: last ? { etagMatches: last.etag } : { etagDoesNotMatch: '*' },
        }))
      )
        return error('Retry shortly.', 429);
      const meta = {
        ref,
        sku,
        amount: '999',
        proofSize: String(bytes.byteLength),
        name: encodeURIComponent(name),
        phone,
        wallet,
        tx,
        digest,
        owner: actor.id,
        status: 'pending',
        created: new Date().toISOString(),
      };
      const result = await bucket.put(orderKey(ref), bytes, {
        onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: '*' },
        customMetadata: meta,
        httpMetadata: { contentType: type },
      });
      if (!result) return error('This payment is already under review.', 409);
      return json({ ref, status: 'pending' });
    }
    if (Number(req.headers.get('content-length')) > 8192)
      return error('Invalid request.');
    const payload = (await req.json()) as any;
    if (action === 'queue' && actor.admin) {
      const page = await bucket.list({
        prefix: prefix + 'orders/',
        include: ['customMetadata'],
        limit: 100,
        cursor: payload.cursor || undefined,
      });
      return json({
        orders: page.objects.map((o: any) => {
          const { digest, owner, ...data } = o.customMetadata;
          return { ...data, name: decodeURIComponent(data.name) };
        }),
        cursor: page.truncated ? page.cursor : null,
      });
    }
    const { ref, secret } = payload;
    const order =
      typeof ref === 'string' && valid(ref)
        ? await bucket.head(orderKey(ref))
        : null;
    const m = order?.customMetadata;
    const access =
      m &&
      (actor.admin ||
        (actor.id && actor.id === m.owner) ||
        (typeof secret === 'string' &&
          valid(secret) &&
          (await hash(secret)) === m.digest));
    if (action === 'status' && access)
      return json({ status: m.status, sku: m.sku, ref });
    if (action === 'download') {
      if (
        !actor.admin &&
        !actor.paid &&
        !(actor.id && (await bucket.head(owned(actor.id, sku)))) &&
        !(access && m.status === 'approved' && m.sku === sku)
      )
        return error('Payment verification required.', 403);
      const file = await bucket.get(keyOf(sku));
      if (!file) return error('Contact the academy for delivery.', 404);
      return new Response(file.body, {
        headers: {
          ...binaryHeaders,
          'Content-Type': 'application/pdf',
          'Content-Disposition':
            'attachment; filename="SHS-9-' + sku + (sku === 'mathematics' ? '-2026.pdf"' : '-2027.pdf"'),
        },
      });
    }
    if (!actor.admin || !m) return error('Access denied.', 403);
    if (action === 'receipt') {
      const receipt = await bucket.get(orderKey(ref));
      const ext = receipt.httpMetadata.contentType.split('/')[1];
      return new Response(
        (await receipt.arrayBuffer()).slice(
          0,
          Number(receipt.customMetadata.proofSize),
        ),
        {
          headers: {
            ...binaryHeaders,
            'Content-Type': receipt.httpMetadata.contentType,
            'Content-Disposition':
              'attachment; filename="receipt-' +
              ref.slice(0, 10) +
              '.' +
              ext +
              '"',
          },
        },
      );
    }
    if (
      action === 'review' &&
      ['approved', 'rejected'].includes(payload.status)
    ) {
      if (m.status !== 'pending' || payload.created !== m.created)
        return error('Order changed. Refresh orders.', 409);
      const receipt = await bucket.get(orderKey(ref));
      const result = await bucket.put(
        orderKey(ref),
        // Change the ETag on decision so simultaneous approvals cannot race.
        new Uint8Array(
          await new Blob([
            await receipt.arrayBuffer(),
            crypto.randomUUID(),
          ]).arrayBuffer(),
        ),
        {
          onlyIf: { etagMatches: order.etag },
          customMetadata: {
            ...m,
            status: payload.status,
            reviewedBy: actor.id,
            reviewed: new Date().toISOString(),
          },
          httpMetadata: receipt.httpMetadata,
        },
      );
      if (!result) return error('Refresh orders.', 409);
      if (payload.status === 'approved' && m.owner)
        await bucket.put(owned(m.owner, m.sku), ref);
      return json({ status: payload.status });
    }
    return error('Unknown action.', 400);
  } catch {
    return error(
      'Store request failed. Please refresh or contact the academy.',
      503,
    );
  }
}
