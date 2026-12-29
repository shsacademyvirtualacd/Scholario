import { Link } from 'react-router-dom';
import { ArrowUpRight, ShoppingBag } from 'lucide-react';
import { books } from './catalog';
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
export default function StorePreview() {
  return (
    <>
    <section className="bs-preview">
      <div>
        <span className="bs-kicker">
          <ShoppingBag size={16} /> SCHOLARIO STORE
        </span>
        <h2>Grade 9–11 revision booklets</h2>
        <p>
          {books.length} FBISE booklets · 2026–27 editions
          <br />
          PDF only · PKR 999 per subject
          <br />
          Physical copies · individual prices shown
          <br />
          All booklets require a separate purchase, even with paid tuition.
        </p>
        <Link className="bs-button" to="/store">
          Browse Store <ArrowUpRight size={17} />
        </Link>
      </div>
      <BookStack />
    </section>
    </>
  );
}
