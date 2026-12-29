import { URDU_GRAMMAR_SKU, ENGLISH_GRAMMAR_SKU, ENGLISH_LITERATURE_SKU, isPremiumBooklet, GUEST_RECOVERY_DOWNLOAD_LIMIT, gradeOf, bookletDownloadName, bookletQuote, pdfPrice, saleEligible, recordedBookletAmount, PDF_PRICE } from './components/store/bookletPolicy';
// R2 objects under this prefix are never served through the chat attachment handler.
const prefix = 'private-bookstore/v1/';
const books: Record<string, string> = {
  'g9-toppers-study-notes-2027': '475fced22bd9455668263320c0fa943b71b7a22a7fb899de813d6e772ae5335d',
  'g10-toppers-study-notes-2027': 'bf0ec27249eaf2340136f89c2e658106ca15feb9b49d499c6fbeb6f9bb4eea92',
  'g11-toppers-study-notes-2027': '33f8c912dd8f8a96ba6eee0013805bfd256867a79b71d8684e988a1b5c1812cb',
  [ENGLISH_LITERATURE_SKU]: 'fa6616af590ef8aa213d820552833aeca1d7bdc9fa7fa4b08a36e1d10e05825b',
  [ENGLISH_GRAMMAR_SKU]: '525dc751b600c670d5644544fbf69f4c46b54536e492454784c834f8d559515f',
  [URDU_GRAMMAR_SKU]: 'a0c53e2b4478c624c8116ebc917639493a2ca9e2b1008a1773dfc06ba5a0e536',
  'tarjuma-tul-quran':
    'fb681de197daba1c7a4f4b728e5cde0e89183c07bee89efba59a6c83eadf5e6a',
  mathematics: 'b6b204208c33d6845f418e20cb5f61e869c8f4ba9ec3e54f01c9f43e45ecaa4f',
  'g10-biology': 'f921454f646d8959eb82ce55f7b8b7c5826daeab5e6be0335f165aed72df0a35',
  'g11-biology': 'a293d8dccd6a2eb0f3c4048333e6cc7cce7bde4e5fe74125fe8606ecb1f13761',
  'g10-chemistry': 'ef1e036f7a0595f5d257e4fe7506e8d3c5563b6ddc79ff015d2afa138f62a825',
  'g11-chemistry': 'ec9ca87d3d76531451dd2bbf1666e7e4af3b1d616b2e5ceae1e7ac1d6a6e9d84',
  'g10-computer-science': 'dcde9ff312da09ae932aeb0e00b67dbdf17f0f67a65c3d15b674c025d9a7ec96',
  'g11-computer-science': '6ebd1cc29f4e94a6d2a1ff4f2f46cd95e8207b98ee16872d447ff393b977d4e2',
  'g10-english': '13710b870c7705eb018c1bfb2b84a8b085d6d526c7d320793ea6101f52b682da',
  'g11-english': '0d8140f2d21848e0b7af0677bcf36581ed9321685db676caa78eaab8ce166612',
  'g11-islamiat': 'b6b249100208c883fbf839cb1dfa4521b1b4f7013ef1a31b4a8809c9f8519f68',
  'g10-mathematics': 'b9951c8869877dc2517d4da8de5aca39fea208f764d4deba50a8c8251fcc76a4',
  'g11-mathematics': '976f6139b6ecafa4af9c59ad2fb41511df5d350a410e2377ed0c81d57ec3f0ef',
  'g10-pakistan-studies': 'c1bc9d11b7bc39d30068922ee054315228b49faa67cc10ef0eebaa714e60a281',
  'g10-physics': '43222c4366eb2ea9c1132f18892a0505cffde01b5c39905f02448cbb12664a08',
  'g11-physics': '9f416b57592214ae010ba0b52545c4900732912fdec52277dac818109fa5edac',
  'g10-tarjuma-tul-quran': '0f8a33adf17e303901fa8073f7456c13c1f5a6b69660d1a8f97e595109c25aad',
  'g11-tarjuma-tul-quran': '362217b6c47575af9c71d153e10282f9d277e2b388351b9cf8b9082fe1ead71b',
  'g10-urdu': 'c5e7c6f5c6722734515f3fd3c29d4b59ee2c9e2cd2bc88dc43ec2580cceb7bf8',
  'g11-urdu': 'e1a6f762725319bd6b4115f1ba1f3ec71403c001cc8fb24c698d7a3f9c8258d5',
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
  if (!authorization) return { id: '', admin: false, grades: [] as number[] };
  const url = (env.SCHOLARIO_PROVISIONING_SUPABASE_URL || env.SUPABASE_URL || env.VITE_SUPABASE_URL || env.VITE_DATABASE_URL || '').trim().replace(/\/+$/, '');
  const key =
    req.headers.get('X-Supabase-Anon-Key') ||
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    env.VITE_DATABASE_ANON_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SCHOLARIO_PROVISIONING_SERVICE_KEY;
  if (!key || !url) throw Error('auth');
  const get = async (path: string) => {
    const r = await fetch(url + path, {
      headers: { authorization, apikey: key },
      // The deployed Workers compatibility date rejects redirect: 'error'.
      // Never forward credentials to a redirect target. Non-2xx fails below.
      redirect: 'manual',
    });
    if (!r.ok) throw Error(r.status === 401 ? 'session' : 'auth');
    return r.json() as Promise<any>;
  };
  const { id } = await get('/auth/v1/user');
  if (!id) throw Error('auth');
  const [profile] = await get('/rest/v1/profiles?id=eq.' + id + '&select=role');
  // Store purchases are independent of tuition, class, and roster.
  // Keep verified identity and admin status; no fee or enrollment queries.
  return { id, admin: profile?.role === 'admin', grades: [] as number[] };

}
const keyOf = (sku: string) => prefix + 'files/' + sku + '.pdf';
const orderKey = (ref: string) => prefix + 'orders/' + ref;
const owned = (id: string, sku: string) => prefix + 'owned/' + id + '/' + sku;
const valid = (s: string) => /^[a-f0-9]{64}$/.test(s);
// One counter per verified guest order, shared by all devices using its code.
// CAS uses R2's conditional writes: a competing request cannot reuse a slot.
async function reserveGuestDownload(bucket: any, ref: string): Promise<'ok' | 'limit' | 'unavailable'> {
  const key = prefix + 'guest-downloads/' + ref;
  try {
    for (let attempt = 0; attempt < GUEST_RECOVERY_DOWNLOAD_LIMIT + 3; attempt++) {
      const marker = await bucket.get(key);
      const used = marker ? await marker.json() : 0;
      if (!Number.isSafeInteger(used) || used < (marker ? 1 : 0) || used > GUEST_RECOVERY_DOWNLOAD_LIMIT)
        return 'unavailable';
      if (used >= GUEST_RECOVERY_DOWNLOAD_LIMIT) return 'limit';
      if (marker && !marker.etag) return 'unavailable';
      const reserved = await bucket.put(key, JSON.stringify(used + 1), {
        onlyIf: marker ? { etagMatches: marker.etag } : { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: 'application/json' },
      });
      if (reserved) return 'ok';
    }
  } catch {
    // Storage uncertainty must not give an unlimited download.
  }
  return 'unavailable';
}

export async function storeApi(req: Request, env: any) {
  const bucket = env.CHAT_ATTACHMENTS;
  if (!bucket) return error('Store storage is temporarily unavailable.', 503);
  const url = new URL(req.url);
  const action = url.pathname.split('/').pop();
  const sku = url.searchParams.get('book') || '';
  if (req.method === 'GET' && action === 'catalog') {
    const available = (
      await bucket.list({ prefix: prefix + 'files/' })
    ).objects.map((x: any) => x.key.slice((prefix + 'files/').length, -4));
    const prices = Object.fromEntries(available.filter((id:string)=>Object.prototype.hasOwnProperty.call(books,id)).map((id:string)=>[id,bookletQuote(id)]));
    return json({ available, prices });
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
    const actor = await identity(req, env);
    const expected = req.headers.get('X-Store-Account');
    if (expected && expected !== (actor.id || 'guest'))
      return error('Account changed. Reload the Store.', 403);
    if (action === 'mine') {
      if (!actor.id) return error('Sign in first.', 403);
      const orders = [];
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix: prefix + 'orders/', include: ['customMetadata'], cursor });
        for (const item of page.objects) {
          const m = item.customMetadata;
          if (m?.owner === actor.id)
            orders.push({ ref: m.ref, sku: m.sku, status: m.status, created: m.created, amount: recordedBookletAmount(m.amount) });
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return json({orders: orders.sort((a,b) => b.created.localeCompare(a.created))});
    }
    if (action === 'access') {
      const purchases = actor.id
        ? (await bucket.list({ prefix: owned(actor.id, '') })).objects.map(
            (o: any) => o.key.split('/').pop(),
          )
        : [];
      return json({ included: false, grades: [], admin: actor.admin, purchases });
    }
    if (action === 'order') {
      if (!(await bucket.head(keyOf(sku))))
        return error('Booklet unavailable. Please contact the academy.', 409);
      if (
        actor.admin ||
        (actor.id && (await bucket.head(owned(actor.id, sku))))
      )
        return error('This booklet is already accessible to your account. Refresh your Store.');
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
        (old.customMetadata.owner || '') === actor.id &&
        old.customMetadata.digest === digest &&
        old.customMetadata.sku === sku
      )
        return json({ ref, status: old.customMetadata.status, amount: recordedBookletAmount(old.customMetadata.amount) });
      if (old && old.customMetadata.status !== 'rejected')
        return error(
          'Transaction already submitted. Check My orders or contact the academy before paying again.',
          409,
        );
      const amount = pdfPrice(sku);
      const quotedAmount = read('quotedAmount');
      // The server owns the price. Legacy clients did not submit a quote; a
      // new client cannot lower the amount by editing its form.
      if (quotedAmount && quotedAmount !== String(amount))
        return error('The booklet price changed. Refresh the Store before proceeding. If you already transferred money, contact the academy with your receipt.', 409);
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
        amount: String(amount),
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
      return json({ ref, status: 'pending', amount });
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
      ((actor.id && actor.id === m.owner) ||
        (!actor.id && !m.owner &&
          // Retire the disclosed guest capability without deleting the receipt.
          !ref.startsWith('79208613e123') &&
          typeof secret === 'string' &&
          valid(secret) &&
          (await hash(secret)) === m.digest));
    if (action === 'status' && access)
      return json({ status: m.status, sku: m.sku, ref, amount: recordedBookletAmount(m.amount) });
    if (action === 'download') {
      if (
        !actor.admin &&
        !(actor.id && (await bucket.head(owned(actor.id, sku)))) &&
        !(access && m.status === 'approved' && m.sku === sku)
      )
        return error('Payment verification required.', 403);
      const file = await bucket.get(keyOf(sku));
      if (!file || !file.body) return error('Contact the academy for delivery.', 404);
      const response = new Response(file.body, {
        headers: {
          ...binaryHeaders,
          'Content-Type': 'application/pdf',
          'Content-Disposition':
            isPremiumBooklet(sku) ? 'attachment; filename="' + bookletDownloadName(sku) + '.pdf"' : 'attachment; filename="SHS-' + gradeOf(sku) + '-' + sku.replace(/^g[0-9]*-/, '') + (sku === 'mathematics' ? '-2026.pdf"' : '-2027.pdf"'),
        },
      });
      // Only an approved guest recovery code consumes a slot, and only once
      // the PDF exists and a response has been constructed. Signed-in owners,
      // admin inspection, failed authentication and status checks never count.
      if (!actor.id && !actor.admin && access && m.status === 'approved' && m.sku === sku) {
        const reserved = await reserveGuestDownload(bucket, ref);
        if (reserved !== 'ok') {
          await response.body?.cancel().catch(() => undefined);
          if (reserved === 'limit')
            return error(`This recovery code has reached its ${GUEST_RECOVERY_DOWNLOAD_LIMIT}-download limit. Contact the academy for help.`, 403);
          return error('Download verification is temporarily unavailable. Please try again.', 503);
        }
      }
      return response;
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
      if (payload.created !== m.created)
        return error('Order changed. Refresh orders.', 409);
      // The immutable reviewed order is the source of truth. A retry of the
      // same decision can safely finish a failed entitlement write.
      const finishReview = async () => {
        if (payload.status === 'approved' && m.owner) {
          try {
            const key = owned(m.owner, m.sku);
            if (!(await bucket.head(key))) {
              const marker = await bucket.put(key, ref, {
                onlyIf: { etagDoesNotMatch: '*' },
              });
              if (!marker && !(await bucket.head(key)))
                throw Error('entitlement not persisted');
            }
          } catch {
            return json({ status: 'approved', entitlementPending: true });
          }
        }
        return json({ status: payload.status, entitlementPending: false });
      };
      if (m.status === payload.status) return finishReview();
      if (m.status !== 'pending')
        return error('Order changed. Refresh orders.', 409);
      if (payload.status === 'approved') {
        const expectedAmount = recordedBookletAmount(m.amount);
        if (expectedAmount === null || (expectedAmount !== PDF_PRICE && (!saleEligible(m.sku) || payload.confirmedAmount !== expectedAmount)) ||
            (payload.confirmedAmount !== undefined && payload.confirmedAmount !== expectedAmount))
          return error('Verify the exact recorded order amount before approving.', 409);
      }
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
      if (!result) {
        const current = (await bucket.head(orderKey(ref)))?.customMetadata;
        if (current?.created === m.created && current.status === payload.status &&
            current.owner === m.owner && current.sku === m.sku)
          return finishReview();
        return error('Refresh orders.', 409);
      }
      return finishReview();
    }
    return error('Unknown action.', 400);
  } catch (err) {
    if (err instanceof Error && err.message === 'session')
      return error('Session expired. Please sign in again.', 401);
    if (err instanceof Error && err.message === 'auth')
      return error('Unable to verify your account. Sign in again or contact the academy.', 503);
    return error(
      'Store request failed. Please refresh or contact the academy.',
      503,
    );
  }
}

