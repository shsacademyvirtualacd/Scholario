import { useEffect, useRef, useState } from 'react';
import { ArrowDown, MessageSquareQuote, Quote, RefreshCw, Star } from 'lucide-react';
import './PublicReviewsSection.css';

type PublicReview = {
  id: string;
  role: 'student' | 'teacher';
  displayName: string;
  body: string;
  rating: number | null;
  createdAt: string;
};

const PAGE_SIZE = 6;

function isPublicReview(value: unknown): value is PublicReview {
  if (!value || typeof value !== 'object') return false;
  const review = value as Partial<PublicReview>;
  return typeof review.id === 'string' &&
    (review.role === 'student' || review.role === 'teacher') &&
    typeof review.displayName === 'string' &&
    typeof review.body === 'string' &&
    (review.rating === null || (typeof review.rating === 'number' && Number.isInteger(review.rating) &&
      review.rating >= 1 && review.rating <= 5)) &&
    typeof review.createdAt === 'string';
}

function ReviewCard({ review }: { review: PublicReview }) {
  const { rating } = review;
  const role = review.role === 'teacher' ? 'Teacher' : 'Student';
  const name = review.displayName.trim() || ('Scholario ' + role.toLowerCase());
  const initial = Array.from(name)[0]?.toLocaleUpperCase() || 'S';
  return (
    <li tabIndex={-1} className="scholario-public-review-card flex min-w-0 flex-col rounded-[22px] border border-stone-200 bg-white p-5 shadow-[0_2px_6px_#241a0609] sm:p-6 motion-safe:transition motion-safe:duration-200 motion-safe:hover:-translate-y-0.5 motion-safe:hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700">
      <div className="mb-4 flex items-center justify-between gap-3">
        {rating !== null && (
          <span role="img" aria-label={rating + ' out of 5 stars'} className="flex gap-1">
            {Array.from({ length: 5 }, (_, index) => (
              <Star
                key={index}
                size={16}
                aria-hidden="true"
                className={index < rating ? 'fill-amber-400 text-amber-700' : 'text-stone-300'}
              />
            ))}
          </span>
        )}
        <Quote aria-hidden="true" size={23} className="ml-auto shrink-0 text-amber-700/45" />
      </div>
      <blockquote dir="auto" className="mb-6 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-[15px] leading-7 text-stone-800">
        {review.body}
      </blockquote>
      <div className="flex items-center gap-3 border-t border-stone-100 pt-4">
        <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-amber-200 bg-amber-50 text-sm font-bold text-amber-900">{initial}</span>
        <div className="min-w-0">
          <div dir="auto" className="[overflow-wrap:anywhere] text-sm font-bold text-stone-950">{name}</div>
          <div className="mt-0.5 text-xs font-medium text-stone-600">{role}</div>
        </div>
      </div>
    </li>
  );
}

export default function PublicReviewsSection() {
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [requestedOffset, setRequestedOffset] = useState<number | null>(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [hasMore, setHasMore] = useState(false);
  const focusNext = useRef<number | null>(null);
  const results = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (requestedOffset === null) return;
    const controller = new AbortController();
    const start = requestedOffset;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12_000);

    async function load() {
      try {
        const response = await fetch('/api/reviews?limit=' + (PAGE_SIZE + 1) + '&offset=' + start, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error('Reviews request failed');
        const json: unknown = await response.json();
        if (!json || typeof json !== 'object' || !('reviews' in json) ||
            !Array.isArray(json.reviews) || !json.reviews.every(isPublicReview)) {
          throw new Error('Invalid reviews response');
        }
        if (controller.signal.aborted) return;
        const loaded: PublicReview[] = json.reviews.slice(0, PAGE_SIZE);
        setReviews(current => {
          const combined = start === 0 ? loaded : [...current, ...loaded];
          return Array.from(new Map(combined.map(review => [review.id, review])).values());
        });
        setOffset(start + loaded.length);
        setHasMore(json.reviews.length > PAGE_SIZE);
        setStatus('ready');
      } catch {
        if (!controller.signal.aborted || timedOut) setStatus('error');
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [requestedOffset, retry]);

  useEffect(() => {
    if (status === 'ready' && focusNext.current !== null) {
      const nextCard = results.current?.children.item(focusNext.current);
      focusNext.current = null;
      if (nextCard instanceof HTMLElement) nextCard.focus();
      else results.current?.focus();
    }
  }, [status]);

  function loadMore() {
    focusNext.current = reviews.length;
    setStatus('loading');
    setRequestedOffset(offset);
  }

  function tryAgain() {
    setStatus('loading');
    setRetry(value => value + 1);
  }

  return (
    <section id="reviews" aria-labelledby="reviews-heading" className="relative scroll-mt-24 border-y border-stone-200 bg-[#fffdf7] px-4 py-14 sm:px-8 sm:py-20">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-amber-100/40 to-transparent" />
      <div className="relative mx-auto max-w-[1120px]">
        <header className="mb-8 max-w-2xl sm:mb-10">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-amber-900">
            <MessageSquareQuote size={14} aria-hidden="true" />
            Scholario community
          </div>
          <h2 id="reviews-heading" className="text-3xl font-extrabold tracking-tight text-stone-950 sm:text-4xl">What our students and teachers say</h2>
          <p className="mt-3 max-w-xl text-sm leading-6 text-stone-600 sm:text-base">Hear directly from the people who study and teach on Scholario.</p>
        </header>

        {reviews.length > 0 && (
          <ul ref={results} tabIndex={-1} aria-label="Published reviews" className="grid grid-cols-1 gap-4 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-700 sm:grid-cols-2 lg:grid-cols-3">
            {reviews.map(review => <ReviewCard key={review.id} review={review} />)}
          </ul>
        )}

        {status === 'loading' && reviews.length === 0 && (
          <p role="status" className="rounded-2xl border border-stone-200 bg-white p-5 text-sm text-stone-600">Loading reviews…</p>
        )}

        {status === 'ready' && reviews.length === 0 && (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white/80 p-6">
            <p className="text-sm font-bold text-stone-900">No reviews have been published yet.</p>
            <p className="mt-1 text-sm leading-6 text-stone-600">Student and teacher reviews will appear here once they’re shared.</p>
          </div>
        )}

        {status === 'error' && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-5 py-4 text-sm text-stone-700">
            <p role="status">{reviews.length ? 'Couldn’t load more reviews.' : 'Reviews couldn’t load right now.'}</p>
            <button type="button" onClick={tryAgain} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 font-bold text-amber-900 hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-amber-700">
              <RefreshCw size={15} aria-hidden="true" /> Try again
            </button>
          </div>
        )}

        {hasMore && status !== 'error' && (
          <div className="mt-6 flex justify-center">
            <button type="button" disabled={status === 'loading'} onClick={loadMore} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-stone-300 bg-white px-5 text-sm font-bold text-stone-900 hover:border-amber-700 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-700">
              {status === 'loading' ? 'Loading more reviews…' : 'Load more reviews'} <ArrowDown size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
