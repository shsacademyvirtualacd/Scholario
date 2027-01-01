import { Link } from 'react-router-dom';
import { ArrowRight, ShoppingBag } from 'lucide-react';
import { books } from '../store/catalog';
import { bookletGradeLabel, isPremiumBooklet, PDF_PRICE, pdfPrice, formatBookletPrice, physicalPriceLabel, BOOKLET_DISCOUNT_PERCENT } from '../store/bookletPolicy';

const premiumBooks = books.filter(book => isPremiumBooklet(book.sku));
const premiumStore = '/student/store?view=premium';

export default function PremiumBookletShelf() {
  return (
    <section aria-labelledby="student-premium-booklets" className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm sm:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="student-premium-booklets" className="flex items-center gap-2 text-base font-extrabold"><ShoppingBag size={19} className="shrink-0 text-teal-700" aria-hidden="true" /> Premium booklets</h2>
          <p className="mt-1 text-sm text-slate-600">Every store booklet requires a separate purchase, even with paid tuition. New Year 2027 sale: these independently published titles also qualify for {BOOKLET_DISCOUNT_PERCENT}% off. Tuition fees unchanged.</p>
        </div>
        <Link to={premiumStore} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-sm font-bold text-teal-700 hover:underline">
          Browse premium <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {premiumBooks.map(book => (
          <article key={book.sku} className="flex min-w-0 gap-3 rounded-xl border border-slate-200 p-3">
            <img src={book.cover} alt={book.title + ' cover'} loading="lazy" className="h-24 w-[68px] shrink-0 rounded-lg object-contain" style={{ backgroundColor: book.color }} />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-500">{bookletGradeLabel(book.sku)} · {book.pages} pages</p>
              <h3 className="mt-1 text-sm font-extrabold leading-snug [overflow-wrap:anywhere]">{book.name}</h3>
              <p className="mt-1 text-sm font-bold text-slate-900">PDF · <del className="text-slate-500 font-normal">{formatBookletPrice(PDF_PRICE)}</del> {formatBookletPrice(pdfPrice(book.sku))}</p>
              <p className="mt-0.5 text-xs text-slate-600">Physical · {physicalPriceLabel(book.sku)}</p>
              <Link to={premiumStore + '&book=' + encodeURIComponent(book.sku)} aria-label={'View or buy ' + book.name} className="mt-2 inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg bg-teal-700 px-3 text-xs font-bold text-white hover:bg-teal-800 focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2">View / buy <ArrowRight size={14} aria-hidden="true" /></Link>
            </div>
          </article>
        ))}
      </div>
      <Link to="/student/store" className="mt-3 inline-flex min-h-[44px] items-center gap-2 text-sm font-bold text-teal-700 hover:underline">Browse all paid booklets <ArrowRight size={16} aria-hidden="true" /></Link>
    </section>
  );
}
