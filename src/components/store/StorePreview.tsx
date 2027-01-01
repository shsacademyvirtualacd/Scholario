import { Link } from 'react-router-dom';
import { ArrowUpRight, ShoppingBag, Sparkles } from 'lucide-react';
import { books } from './catalog';
import { BOOKLET_DISCOUNT_PERCENT, PDF_PRICE, ACADEMY_PHYSICAL_PRICE, ENGLISH_GRAMMAR_SKU, pdfPrice, physicalPrice, physicalListPrice, formatBookletPrice } from './bookletPolicy';
import './store.css';
export function BookStack() {
  return (
    <div className="bs-stack" aria-hidden="true">
      {[books[1], books[4], books[0]].map((b) => (
        <img loading="lazy" key={b.sku} src={b.cover} alt="" />
      ))}
    </div>
  );
}
export function NewYearSaleBanner() {
  return <section className="bs-newyear-banner" aria-label="New Year 2027 booklet sale">
    <div className="bs-newyear-symbol" aria-hidden="true"><Sparkles size={24} /></div>
    <div className="bs-newyear-copy"><strong>New Year 2027 Sale</strong><span>{BOOKLET_DISCOUNT_PERCENT}% off all booklets · Tuition fees unchanged</span></div>
    <Link className="bs-newyear-link" to="/store">Shop the sale <ArrowUpRight size={16} aria-hidden="true" /></Link>
  </section>;
}
export function BookletSaleOffer({compact=false,premiumOnly=false}:{compact?:boolean;premiumOnly?:boolean}) {
  return <div className={'bs-sale-offer'+(compact?' bs-sale-compact':'')}>
    <span className="bs-sale-pill"><Sparkles size={14} aria-hidden="true" /> NEW YEAR 2027 · {BOOKLET_DISCOUNT_PERCENT}% OFF</span>
    <div className="bs-sale-price-grid">
      <div><span>PDF booklet</span><del>{formatBookletPrice(PDF_PRICE)}</del><strong>{formatBookletPrice(pdfPrice('physics'))}</strong></div>
      {!premiumOnly && <div><span>Academy physical copy</span><del>{formatBookletPrice(ACADEMY_PHYSICAL_PRICE)}</del><strong>{formatBookletPrice(physicalPrice('physics'))}</strong></div>}
      <div style={premiumOnly ? undefined : {gridColumn:'1 / -1'}}><span>Creator physical copy · delivery included</span><del>{formatBookletPrice(physicalListPrice(ENGLISH_GRAMMAR_SKU))}</del><strong>{formatBookletPrice(physicalPrice(ENGLISH_GRAMMAR_SKU))}</strong></div>
    </div>
    <p>On all booklets, including independently published creator titles. Tuition fees unchanged. Sale prices rounded to whole rupees.</p>
  </div>;
}
export default function StorePreview() {
  return (
    <>
    <section className="bs-preview bs-sale-hero">
      <div>
        <span className="bs-kicker">
          <ShoppingBag size={16} /> SCHOLARIO STORE
        </span>
        <h2>Grade 9–11 revision booklets</h2>
        <p>
          {books.length} FBISE booklets · 2026–27 editions
          <br />
          All booklets require a separate purchase, even with paid tuition.
        </p>
        <BookletSaleOffer compact />
        <Link className="bs-button" to="/store">
          Browse Store <ArrowUpRight size={17} />
        </Link>
      </div>
      <BookStack />
    </section>
    </>
  );
}
