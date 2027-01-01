import { Link } from 'react-router-dom';
import { ArrowUpRight, ShoppingBag } from 'lucide-react';
import { books } from './catalog';
import { BOOKLET_DISCOUNT_PERCENT, PDF_PRICE, ACADEMY_PHYSICAL_PRICE, pdfPrice, physicalPrice, formatBookletPrice } from './bookletPolicy';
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
export function BookletSaleOffer({compact=false}:{compact?:boolean}) {
  return <div className={'bs-sale-offer'+(compact?' bs-sale-compact':'')}>
    <span className="bs-sale-pill">{BOOKLET_DISCOUNT_PERCENT}% OFF</span>
    <div className="bs-sale-price-grid">
      <div><span>PDF booklet</span><del>{formatBookletPrice(PDF_PRICE)}</del><strong>{formatBookletPrice(pdfPrice('physics'))}</strong></div>
      <div><span>Academy physical copy</span><del>{formatBookletPrice(ACADEMY_PHYSICAL_PRICE)}</del><strong>{formatBookletPrice(physicalPrice('physics'))}</strong></div>
    </div>
    <p>All booklets, including third-party titles. Premium physical copies are PKR 989 including delivery. Tuition fees are unchanged.</p>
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
