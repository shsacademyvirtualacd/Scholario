import { GUEST_RECOVERY_DOWNLOAD_LIMIT, isPremiumBooklet, bookletGrades, bookletGradeLabel, physicalPriceLabel, bookletDownloadName, PDF_PRICE, pdfPrice, physicalListPrice, saleEligible, BOOKLET_DISCOUNT_PERCENT, formatBookletPrice, recordedBookletAmount, verifiedBookletQuote, type BookletQuote } from './bookletPolicy';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FINAL_SALE_DISCLOSURE } from '../../config/policies';
import {
  ArrowLeft,
  ArrowUpRight,
  ShoppingBag,
  Download,
  Check,
  Copy,
  BookOpen,
  RefreshCw,
  Search,
  FileCheck2,
  MessageCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../features/auth/AuthContext';
import Logo from '../ui/Logo';
import { books, type Book } from './catalog';
import {
  academy,
  accounts,
  api,
  contact,
  randomKey,
  remember,
  saved,
  type Claim,
  type Order,
} from './storeClient';
import { BookStack, BookletSaleOffer } from './StorePreview';
import './store.css';
import { mergeGuestClaimRefresh } from './guestClaims';

const file = (sku: string, claim?: Claim) =>
  api(
    'download?book=' + sku,
    claim ? { ref: claim.ref, secret: claim.secret } : {},
    bookletDownloadName(sku),
  );
const refLabel = (ref: string) => ref.slice(0, 12).toUpperCase();
const recordedPriceLabel = (amount: unknown) => {
  const value = recordedBookletAmount(amount);
  return value === null ? 'Amount unavailable' : formatBookletPrice(value);
};
function Checkout({
  book,
  close,
  finish,
}: {
  book: Book;
  close: () => void;
  finish: (c: Claim) => void;
}) {
  const {user} = useAuth();
  const price = pdfPrice(book.sku);
  const dialog = useRef<HTMLDialogElement>(null);
  const [wallet, choose] = useState(accounts[0]);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  const [secret] = useState(randomKey);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      d.close();
      document.body.style.overflow = old;
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="bs-dialog"
      aria-label="Booklet checkout"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="bs-line">
        <span className="bs-kicker">PDF CHECKOUT</span>
        <button disabled={busy} aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      <div className="bs-order">
        <img src={book.cover} alt="" />
        <div>
          <h2>{book.name}</h2>
          <p>{bookletGradeLabel(book.sku)} · {book.pages} pages · PDF only</p>
        </div>
        <div className="bs-checkout-price">{saleEligible(book.sku)&&<del>{formatBookletPrice(PDF_PRICE)}</del>}<b>{formatBookletPrice(price)}</b>{saleEligible(book.sku)&&<small>{BOOKLET_DISCOUNT_PERCENT}% off</small>}</div>
      </div>
      <p>{book.description}</p>
      <p>This checkout is for the PDF only. A physical copy costs {physicalPriceLabel(book.sku)} and is ordered separately.</p>
      <aside className="bs-refund-notice" style={{padding:12,border:'1px solid #e5d9ac',borderRadius:12,background:'#fff9e6',color:'#543b12'}}>
        <strong>Final sale · zero voluntary refunds</strong>
        <p>{FINAL_SALE_DISCLOSURE} <Link to="/refund" target="_blank" rel="noopener noreferrer" style={{textDecoration:'underline',fontWeight:700}}>Read the Refund &amp; Cancellation Policy</Link> before paying.</p>
      </aside>
      <h3>1. Transfer {formatBookletPrice(price)} to one wallet</h3>
      <div className="bs-wallet">
        {accounts.map((a) => (
          <button
            key={a.id}
            aria-pressed={wallet.id === a.id}
            disabled={busy}
            onClick={() => {
              choose(a);
              setCopied(false);
            }}
          >
            {wallet.id === a.id && <Check size={15} />} {a.provider}
          </button>
        ))}
      </div>
      <div className="bs-account">
        <div>
          <strong>{wallet.accountNumber}</strong>
          <p>{wallet.accountTitle}</p>
        </div>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(wallet.accountNumber);
              setCopied(true);
            } catch {
              setWarning('Select and copy the wallet number above.');
            }
          }}
        >
          <Copy size={15} />
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p>
        Confirm the account title before paying. Use a separate transfer for
        each booklet. This booklet requires a separate purchase, even with paid tuition. {!user && `Guest recovery codes permit ${GUEST_RECOVERY_DOWNLOAD_LIMIT} PDF downloads once payment is approved.`}
      </p>
      <h3>2. Submit your payment voucher</h3>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          data.set('wallet', wallet.id);
          data.set('secret', secret);
          data.set('quotedAmount', String(price));
          setBusy(true);
          setWarning('');
          try {
            const r = await api('order?book=' + book.sku, data, undefined, user?.id || '');
            finish({ ref: r.ref, status: r.status, sku: book.sku, secret, amount: recordedBookletAmount(r.amount) });
          } catch (err) {
            setWarning(err instanceof Error ? err.message : 'Please retry.');
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy}>
          <div className="bs-fields">
            <label>
              Your name
              <input
                required
                autoComplete="name"
                name="name"
                minLength={2}
                maxLength={60}
              />
            </label>
            <label>
              WhatsApp number
              <input
                required
                name="phone"
                type="tel"
                autoComplete="tel"
                placeholder="03XX XXXXXXX"
                maxLength={20}
              />
            </label>
          </div>
          <label>
            Transaction ID (TID)
            <input
              required
              name="tx"
              minLength={5}
              maxLength={48}
              placeholder="From your payment receipt"
            />
          </label>
          <label>
            Receipt or voucher · JPG, PNG or PDF, up to 3 MB
            <input
              type="file"
              name="proof"
              required
              accept="image/jpeg,image/png,application/pdf"
              onChange={(e) =>
                e.target.setCustomValidity(
                  (e.target.files?.[0]?.size || 0) > 3145728
                    ? 'Choose a file up to 3 MB.'
                    : '',
                )
              }
            />
          </label>
          <p>
            Only submit the receipt for this purchase. Hide unrelated balances
            and never share a PIN or OTP. The academy checks the payment before
            unlocking this PDF.
          </p>
          {warning && <p role="alert">{warning}</p>}
          <button className="bs-button">
            {busy ? 'Submitting…' : 'Submit voucher & open WhatsApp'}{' '}
            <ArrowUpRight size={17} />
          </button>
          <p>
            WhatsApp opens a draft with your subject and order reference. Tap
            Send to contact the academy.
          </p>
        </fieldset>
      </form>
    </dialog>
  );
}
function Review() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [query, search] = useState('');
  const [filter, setFilter] = useState('pending');
  const [busy, working] = useState(false);
  const [error, warn] = useState('');
  async function run(fn: () => Promise<void>) {
    working(true);
    warn('');
    try {
      await fn();
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Retry');
    } finally {
      working(false);
    }
  }
  async function load() {
    setOrders([]);
    const all: Order[] = [];
    let cursor;
    do {
      const r = await api('queue', { cursor });
      all.push(...r.orders);
      cursor = r.cursor;
    } while (cursor);
    setOrders(all.sort((a, b) => b.created.localeCompare(a.created)));
  }
  useEffect(() => {
    void run(load);
  }, []);
  const visible = orders.filter(
    (o) =>
      (filter === 'all' || filter === o.status) &&
      [o.name, o.phone, o.tx, o.ref, o.sku]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  return (
    <section className="bs-review">
      <div className="bs-line">
        <h2>Booklet orders</h2>
        <button disabled={busy} onClick={() => run(load)}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      <p>
        Check the exact recorded order amount and match the transaction
        ID before approving. Approval unlocks this PDF only. Use WhatsApp for
        manual delivery.
      </p>
      <div className="bs-line">
        <input
          type="search"
          aria-label="Search orders"
          placeholder="Name, phone, TID or reference"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select
          aria-label="Filter orders"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          {['pending', 'approved', 'rejected', 'all'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      {error && <p role="alert">{error}</p>}
      {busy && <p>Updating orders…</p>}
      {!busy && !error && !visible.length && <p>No matching orders.</p>}
      {visible.map((o) => {
        const orderAmount = recordedBookletAmount(o.amount);
        return <article key={o.ref}>
          <div className="bs-line">
            <h3>{books.find((b) => b.sku === o.sku)?.title} · PDF only · {recordedPriceLabel(o.amount)}</h3>
            <b>{o.status}</b>
          </div>
          <p>
            {refLabel(o.ref)} ·{' '}
            {new Date(o.created).toLocaleString('en-GB', {
              timeZone: 'Asia/Karachi',
            })}{' '}
            PKT
          </p>
          <p>
            {o.name} · +{o.phone}
          </p>
          <strong>
            {o.wallet} · TID {o.tx}
          </strong>
          <div className="bs-tools">
            <button
              disabled={busy}
              onClick={() =>
                run(() =>
                  api('receipt', { ref: o.ref }, 'voucher-' + refLabel(o.ref)),
                )
              }
            >
              Download receipt
            </button>
            {o.status === 'pending' &&
              ['approved', 'rejected'].map((status) => (
                <button
                  disabled={busy || (status === 'approved' && orderAmount === null)}
                  key={status}
                  onClick={() => {
                    if (
                      confirm(
                        status === 'approved'
                          ? 'Verified ' + recordedPriceLabel(o.amount) + ' in the wallet? Unlock this booklet for the buyer?'
                          : 'Reject this voucher?',
                      )
                    )
                      void run(async () => {
                        const result = await api('review', {
                          ref: o.ref,
                          status,
                          created: o.created,
                          ...(status === 'approved' ? { confirmedAmount: orderAmount } : {}),
                        });
                        await load();
                        if (result.entitlementPending) {
                          setFilter('approved');
                          warn('Order approved, but the access marker could not be saved. Retry access on this approved order; do not ask the buyer to pay again.');
                        }
                      });
                  }}
                >
                  {status === 'approved' ? 'Approve' : 'Reject'}
                </button>
              ))}
            {o.status === 'approved' && (
              <>
                <button disabled={busy} onClick={() => run(() => file(o.sku))}>
                  Download PDF
                </button>
                <button disabled={busy} onClick={() => run(async () => {
                  const result = await api('review', {
                    ref: o.ref, status: 'approved', created: o.created,
                  });
                  await load();
                  if (result.entitlementPending)
                    warn('Order remains approved, but access is not yet synchronized. Retry access again later.');
                })}>
                  Retry access
                </button>
              </>
            )}
            <a
              href={
                'https://wa.me/' +
                o.phone +
                '?text=' +
                encodeURIComponent(
                  'Scholario Store · ' +
                    refLabel(o.ref) +
                    ' · Your ' +
                    o.sku +
                    ' order is ' +
                    o.status +
                    '.',
                )
              }
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp buyer
            </a>
          </div>
        </article>;
      })}
    </section>
  );
}
export function StorePage() {
  const {user, loading} = useAuth();
  const {pathname, search} = useLocation();
  useEffect(() => {
    // The legacy list mixed accounts. Never assign it to the next visitor.
    try { localStorage.removeItem('scholario.booklets.v1'); } catch { /* blocked storage */ }
    if (user) remember([]);
  }, [user?.id]);
  if (loading) return <p role="status">Checking Store access…</p>;
  return <StoreSession key={pathname + search + ':' + (user?.id || 'guest')} />;
}
function StoreSession() {
  const { profile, user, loading } = useAuth();
  const location = useLocation();
  const admin = location.pathname === '/admin/store';
  const outside = location.pathname === '/store';
  const studentStore = location.pathname === '/student/store';
  const params = new URLSearchParams(location.search);
  const purchasedOnly = studentStore && ['included', 'purchased'].includes(params.get('view') || '');
  const premiumOnly = studentStore && params.get('view') === 'premium';
  const targetBook = premiumOnly && books.some(b => b.sku === params.get('book') && isPremiumBooklet(b.sku)) ? params.get('book') : null;
  const [view, change] = useState(admin ? 'review' : 'books');
  const reviewing = admin && view === 'review';
  const [query, search] = useState('');
  const [group, filter] = useState('All');
  const [selected, select] = useState<Book>();
  const [claims, setClaims] = useState<Claim[]>([]);
  const [access, setAccess] = useState<{
    grades: number[];
    admin: boolean;
    purchases: string[];
    available: string[];
    prices?: Record<string, BookletQuote>;
  }>();
  const [error, warn] = useState('');
  const [refreshing, setRefreshing] = useState(true);
  const [busy, work] = useState('');
  const [code, setCode] = useState('');
  const [storageError, fallback] = useState(false);
  const version = useRef(0);
  async function refresh() {
    const v = ++version.current;
    setRefreshing(true);
    warn('');
    try {
      const [catalog, rights] = await Promise.all([
        api('catalog'),
        user
          ? api('access', {}, undefined, user.id)
          : Promise.resolve({ grades: [], admin: false, purchases: [] }),
      ]);
      if (v !== version.current) return;
      setAccess({ ...rights, ...catalog });
      if (user) {
        try {
          const {orders} = await api('mine', {}, undefined, user.id);
          if (v === version.current) setClaims(orders);
        } catch {
          if (v === version.current) {
            setClaims([]);
            warn('Order history is temporarily unavailable. Verified PDF access still works.');
          }
        }
      } else {
        const keys = saved();
        const results = await Promise.allSettled(keys.map(async ({ref, secret}) => {
          const order = await api('status', {ref,secret}, undefined, '');
          if (order?.ref !== ref || typeof order?.status !== 'string' || typeof order?.sku !== 'string') throw new Error('Order response was not verified');
          return {...order, secret} as Claim;
        }));
        if (v === version.current) {
          setClaims(previous => mergeGuestClaimRefresh(keys, results, previous));
          if (results.some(result => result.status === 'rejected')) {
            warn('Some guest orders could not be refreshed. Last verified statuses are retained; retry to verify.');
          }
        }
      }
    } catch (e) {
      if (v === version.current) {
        setClaims([]);
        setAccess(undefined);
        warn(e instanceof Error ? e.message : 'Unable to verify Store access.');
      }
    } finally {
      if (v === version.current) setRefreshing(false);
    }
  }
  useEffect(() => {
    setAccess(undefined);
    if (!loading && !reviewing) void refresh();
    return () => {
      version.current++;
    };
  }, [loading, user?.id, reviewing]);
  useEffect(() => {
    const check = () => {
      if (!loading && !selected && !reviewing) void refresh();
    };
    window.addEventListener('focus', check);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && view === 'orders') check();
    }, 30000);
    return () => {
      window.removeEventListener('focus', check);
      clearInterval(timer);
    };
  }, [claims, loading, view, selected, reviewing]);
  function add(c: Claim) {
    version.current++;
    const rows = [c, ...claims.filter((x) => x.ref !== c.ref)];
    setClaims(rows);
    if (!user) fallback(!remember(rows));
    change('orders');
    select(undefined);
    warn('');
    setCode('');
    window.scrollTo(0, 0);
  }
  async function download(book: Book, claim?: Claim) {
    work(book.sku);
    warn('');
    try {
      await file(book.sku, claim);
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Please retry.');
    } finally {
      work('');
    }
  }
  const [grade, chooseGrade] = useState(0);
  useEffect(() => {
    if (!studentStore) return;
    change('books');
    chooseGrade(0);
    filter('All');
    search('');
    select(undefined);
  }, [studentStore, location.search]);
  const listedBooks = purchasedOnly ? books.filter(b => access?.available.includes(b.sku) && (access.purchases.includes(b.sku) || claims.some(c=>c.sku===b.sku&&c.status==='approved'))) : premiumOnly ? books.filter(b => isPremiumBooklet(b.sku) && (!targetBook || b.sku === targetBook)) : books;
  const visible = listedBooks.filter(
    (b) =>
      (!grade || bookletGrades(b.sku).includes(grade)) && (group === 'All' || b.group === group) &&
      b.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const content = (
    <main className="bs-store">
      {outside && (
        <header className="bs-line">
          <Link to="/">
            <Logo size="sm" />
          </Link>
          <Link to={profile ? '/' : '/login'}>
            {profile ? 'Dashboard' : 'Sign in'}
            <ArrowUpRight size={16} />
          </Link>
        </header>
      )}
      <div className={`bs-hero ${premiumOnly || purchasedOnly || reviewing ? '' : 'bs-sale-hero'}`}>
        <div>
          <span className="bs-kicker">
            <ShoppingBag size={15} /> SCHOLARIO STORE
          </span>
          <h1>{purchasedOnly ? 'My purchased PDFs' : premiumOnly ? 'Premium booklets' : 'FBISE booklets'}</h1>
          <p>Grades 9–11 · 2026–27 editions</p>
          <strong>
            {access?.admin || (admin && profile?.role === 'admin') ? 'Administrator access' : 'PDF and physical copies available'}
          </strong>
          {premiumOnly ? <p>These independently priced titles are excluded from the academy-owned booklet sale.</p> : !purchasedOnly && !reviewing && <BookletSaleOffer />}
          <p>Physical copies ordered separately.{!premiumOnly && !purchasedOnly && !reviewing && ' Sale prices rounded to whole rupees.'}</p>
          <p>
            All booklets require separate payment, even with paid tuition. Downloads unlock only after payment approval. Guests can buy without signing in.
          </p>
          <p>Final sale for voluntary cancellations. {FINAL_SALE_DISCLOSURE} <Link to="/refund" className="underline">Refund &amp; Cancellation Policy</Link>. For physical copies, confirm delivery and seller terms before payment.</p>
        </div>
        <BookStack />
      </div>
      {studentStore && (
        <div className="bs-line bs-view-switch">
          <Link className="bs-button" to={purchasedOnly || premiumOnly ? '/student/store' : '/student/store?view=purchased'}>
            {purchasedOnly || premiumOnly ? 'Browse all booklets' : 'My purchased PDFs'} <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
          {(!premiumOnly || targetBook) && <Link className="bs-button" to="/student/store?view=premium">Browse premium booklets <ArrowUpRight size={16} aria-hidden="true" /></Link>}
          {premiumOnly && <Link className="bs-button" to="/student/store?view=purchased">My purchased PDFs <ArrowUpRight size={16} aria-hidden="true" /></Link>}
        </div>
      )}
      <nav aria-label="Store navigation">
        {[
          ['books', 'Booklets'],
          ['orders', 'My orders'],
          ...(admin ? [['review', 'Review payments']] : []),
        ].map(([id, label]) => (
          <button
            key={id}
            aria-pressed={id === view}
            onClick={() => {
              change(id);
              warn('');
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert">
          {error} <button onClick={() => refresh()}>Retry</button>
        </p>
      )}
      {view === 'books' && access && !purchasedOnly && access.available.some(sku => !verifiedBookletQuote(sku, access.prices?.[sku])) && (
        <p role="alert">Some checkout prices could not be verified. <button onClick={() => refresh()}>Refresh Store prices</button></p>
      )}
      {reviewing && user && profile?.role === 'admin' && <Review />}
      {view === 'orders' && (
        <section className="bs-review">
          <div className="bs-line">
            <h2>My orders</h2>
            <button onClick={() => refresh()}>
              <RefreshCw size={16} />
              Refresh
            </button>
          </div>
          <p>
            {user ? 'Only orders placed with this account appear here.' : `Guest orders stay in this tab until you close it or sign in. Save your private recovery code first. Each code allows ${GUEST_RECOVERY_DOWNLOAD_LIMIT} PDF downloads after approval; order-status checks do not count. For older orders without a code or if you reach the limit, contact the academy.`}
          </p>
          {storageError && (
            <p role="alert">
              Browser storage unavailable. Copy your recovery code now.
            </p>
          )}
          {!claims.length && <p>No verified orders to show.</p>}
          {claims.map((c) => {
            const book = books.find((b) => b.sku === c.sku);
            if (!book) return null;
            return (
              <article key={c.ref}>
                <div className="bs-line">
                  <h3>{book.title} · PDF only · {recordedPriceLabel(c.amount)}</h3>
                  <b>{c.status}</b>
                </div>
                <p>
                  Order {refLabel(c.ref)} ·{' '}
                  {c.status === 'pending'
                    ? 'Receipt submitted. Please wait for the academy to verify your payment.'
                    : c.status === 'approved'
                      ? 'Payment verified. Your booklet is ready.'
                      : 'Contact the academy to correct your voucher before paying again.'}
                </p>
                <div className="bs-tools">
                  {c.status === 'approved' && (
                    <button disabled={!!busy} onClick={() => download(book, c)}>
                      Download PDF
                    </button>
                  )}
                  <a href={contact(c.sku, c.ref, c.amount)}>
                    <MessageCircle size={16} />
                    WhatsApp academy
                  </a>
                  {!user && <button
                    onClick={() => {
                      if (
                        confirm(
                          'Remove this private code from this browser? Keep a copy first.',
                        )
                      ) {
                        const next = claims.filter((x) => x !== c);
                        setClaims(next);
                        remember(next);
                      }
                    }}
                  >
                    Forget in this tab
                  </button>}
                </div>
                {!user && <details>
                  <summary>Private recovery code</summary>
                  <p>
                    Anyone with this code can access your booklet after
                    approval. Do not send it on WhatsApp.
                  </p>
                  <input
                    readOnly
                    aria-label="Private recovery code"
                    value={c.ref + '.' + c.secret}
                    onFocus={(e) => e.target.select()}
                  />
                </details>}
              </article>
            );
          })}
          {!user && <form
            className="bs-line"
            onSubmit={async (e) => {
              e.preventDefault();
              const [ref, secret] = code.trim().split('.');
              try {
                if (!secret) throw Error();
                add({ ...(await api('status', { ref, secret }, undefined, '')), secret });
              } catch {
                warn('Invalid recovery code or order unavailable.');
              }
            }}
          >
            <input
              placeholder="Enter private recovery code"
              aria-label="Restore an order"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
            <button className="bs-button">Restore</button>
          </form>}
        </section>
      )}
      {view === 'books' && (
        <>
          {(!purchasedOnly || !!access) && <><div className="bs-tools" role="group" aria-label="Filter by grade" style={{marginTop:18,flexWrap:'wrap'}}>
            {[0, ...new Set(listedBooks.flatMap(b => bookletGrades(b.sku)))].sort((a,b)=>a-b).map(g => (
              <button key={g} aria-pressed={grade === g}
                onClick={() => {chooseGrade(g); filter('All'); search('');}}>
                {g ? 'Grade ' + g : 'All grades'} ({listedBooks.filter(b => !g || bookletGrades(b.sku).includes(g)).length})
              </button>
            ))}
          </div>
          <div className="bs-line bs-filters">
            <div className="bs-tools">
              {['All', ...new Set(listedBooks.filter(b => !grade || bookletGrades(b.sku).includes(grade)).map(b => b.group))].map((k) => (
                <button
                  aria-pressed={group === k}
                  key={k}
                  onClick={() => filter(k)}
                >
                  {k}
                </button>
              ))}
            </div>
            <label>
              <Search size={16} />
              <input
                type="search"
                placeholder="Search subjects"
                aria-label="Search subjects"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
          </div></>}
          <div className="bs-grid">
            {visible.map((b) => {
              const claim = claims.find(
                (c) => c.sku === b.sku && c.status === 'approved',
              );
              const pending = claims.some(
                (c) => c.sku === b.sku && c.status === 'pending',
              );
              const free =
                access?.admin ||
                access?.purchases.includes(b.sku) ||
                !!claim;
              const ready = access?.available.includes(b.sku);
              const priceVerified = verifiedBookletQuote(b.sku, access?.prices?.[b.sku]);
              const onSale = saleEligible(b.sku);
              return (
                <article key={b.sku}>
                  <div
                    className="bs-cover"
                    style={{ backgroundColor: b.color }}
                  >
                    {onSale && <span className="bs-card-sale">{BOOKLET_DISCOUNT_PERCENT}% OFF</span>}
                    <img src={b.cover} loading="lazy" alt={b.title + ' booklet cover'} />
                  </div>
                  <div className="bs-info">
                    <span>{bookletGradeLabel(b.sku)} · {b.pages} pages · PDF</span>
                    <h3>{b.name}</h3>
                    <p>{b.description}</p>
                    <strong>
                      {free ? access?.admin ? 'Admin preview' : 'Purchased PDF' : <span className="bs-card-price">{onSale && <del>{formatBookletPrice(PDF_PRICE)}</del>}<span>PDF · {formatBookletPrice(pdfPrice(b.sku))}</span></span>}
                    </strong>
                    <button
                      className="bs-button"
                      disabled={!ready || !!busy || (!free && !pending && !priceVerified)}
                      onClick={() =>
                        free
                          ? download(b, claim)
                          : pending
                            ? change('orders')
                            : select(b)
                      }
                    >
                      {free ? (
                        <Download size={16} />
                      ) : (
                        <ShoppingBag size={16} />
                      )}
                      {busy === b.sku
                        ? 'Preparing…'
                        : !access
                          ? refreshing ? 'Checking…' : 'Verify access to continue'
                          : !ready
                            ? 'Unavailable'
                            : free
                              ? 'Download PDF'
                              : pending
                                ? 'View order'
                                : !priceVerified ? 'Verify price to buy' : 'Buy PDF'}
                    </button>
                    <a className="bs-print" target="_blank" rel="noopener noreferrer"
                      href={'https://wa.me/' + academy + '?text=' + encodeURIComponent('Assalamualaikum, how can I order a physical copy of the ' + b.title + ' booklet for ' + physicalPriceLabel(b.sku) + '?')}>
                      Physical copy · {onSale && <del>{formatBookletPrice(physicalListPrice(b.sku))}</del>} {physicalPriceLabel(b.sku)}<br />Ask on WhatsApp ↗
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
          {!visible.length && (
            <p>
              {purchasedOnly && !access ? refreshing ? 'Checking your purchased PDFs…' : 'Could not verify purchases. Retry above.' : purchasedOnly && !listedBooks.length ? 'No verified purchased PDFs yet. Browse all booklets to buy one.' : 'No matching subjects.'}{' '}
              <button
                onClick={() => {
                  chooseGrade(0); filter('All');
                  search('');
                }}
              >
                Clear filters
              </button>
            </p>
          )}
          {!purchasedOnly && <aside className="bs-steps">
            <div>
              <ShoppingBag />
              <h3>Choose a PDF</h3>
              <p>One payment covers one subject. No login required.</p>
            </div>
            <div>
              <FileCheck2 />
              <h3>Submit your receipt</h3>
              <p>
                Pay with Easypaisa or JazzCash. Enter your transaction ID and
                upload proof.
              </p>
            </div>
            <div>
              <ShieldCheck />
              <h3>Download after approval</h3>
              <p>
                Return to My orders or ask the academy for WhatsApp delivery.
              </p>
            </div>
          </aside>}
        </>
      )}
      <footer className="bs-line">
        <Link to="/">
          <ArrowLeft size={15} /> {profile ? 'Dashboard' : 'Home'}
        </Link>
        <a href={'https://wa.me/' + academy}>
          <MessageCircle size={16} />
          Need help?
        </a>
      </footer>
      {selected && verifiedBookletQuote(selected.sku, access?.prices?.[selected.sku]) && (
        <Checkout
          book={selected}
          close={() => select(undefined)}
          finish={(c) => {
            add(c);
            if (user || remember([c, ...claims.filter((x) => x.ref !== c.ref)]))
              window.location.assign(contact(c.sku, c.ref, c.amount));
          }}
        />
      )}
    </main>
  );
  return content;
}
export default StorePage;

