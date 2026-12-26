import { Link } from 'react-router-dom';
import { Download, ArrowUpRight, ShoppingBag } from 'lucide-react';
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
const guides = [
  [9, 'Build the habit'],
  [10, 'Master the finish'],
  [11, 'Think deeper'],
] as const;

export function FreeNotes() {
  return (
    <section className="bs-notes" aria-label="Free study notes">
      <h2>Free Toppers’ Study Notes</h2>
      <p>Study routines, exam tips and planners · 18 pages each · No sign-in required</p>
      <div>
        {guides.map(([grade, subtitle]) => (
          <a key={grade} href={new URL(`./Grade_${grade}_Notes_Mobile.pdf`, import.meta.url).href}
            download={`Grade_${grade}_Notes_Mobile.pdf`}>
            <img alt="" width="64" height="90" src={new URL(`./notes-${grade}.jpg`, import.meta.url).href} />
            <span><strong>Grade {grade}</strong>{subtitle}
              <b><Download size={15} /> Download free PDF</b>
            </span>
          </a>
        ))}
      </div>
    </section>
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
          Paid tuition includes eligible standard PDFs; premium titles are separate.
        </p>
        <Link className="bs-button" to="/store">
          Browse Store <ArrowUpRight size={17} />
        </Link>
      </div>
      <BookStack />
    </section>
    <FreeNotes />
    </>
  );
}
