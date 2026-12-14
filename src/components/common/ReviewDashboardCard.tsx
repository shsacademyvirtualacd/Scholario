import { useEffect, useId, useState, type FormEvent } from 'react';
import { ChevronDown, MessageSquareQuote, Star, Trash2 } from 'lucide-react';
import { useAuth } from '../../features/auth/AuthContext';

type ReviewRole = 'student' | 'teacher' | 'admin';
type ManagedReview = {
  id: string;
  role: 'student' | 'teacher';
  displayName: string;
  rating: number | null;
  body: string;
  createdAt: string;
  source: 'self' | 'whatsapp';
};

const PAGE_SIZE = 20;
const fieldClass = 'mt-1.5 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600';
const primaryClass = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-neutral-900 px-4 py-2 text-sm font-semibold text-white hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 disabled:cursor-not-allowed disabled:opacity-50';

async function requestReviews<T>(token: string, path: string, options: Parameters<typeof fetch>[1] = {}): Promise<T> {
  const response = await fetch(`/api/reviews${path}`, {
    ...options,
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('Your session expired. Sign in again and retry.');
    if (response.status === 403) throw new Error('This account does not have permission for that action.');
    if (response.status === 409) throw new Error('A review is already on file, or the review has changed. Refresh and try again.');
    if (response.status === 429) throw new Error('Too many requests. Please wait a moment and try again.');
    if (response.status === 400 || response.status === 422) {
      const details: { error?: unknown; message?: unknown } | null = await response.json().catch(() => null);
      const message = details?.error ?? details?.message;
      if (typeof message === 'string' && message.length <= 180) throw new Error(message);
      throw new Error('Check the form and remove any contact information before posting.');
    }
    throw new Error('Reviews are temporarily unavailable. Please try again.');
  }
  if (response.status === 204) return undefined as T;
  return response.json().catch(() => {
    throw new Error('Reviews are temporarily unavailable. Please try again.');
  }) as Promise<T>;
}

export default function ReviewDashboardCard({ role }: { role: ReviewRole }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const admin = role === 'admin';
  const id = useId();
  const [open, setOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [body, setBody] = useState('');
  const [rating, setRating] = useState(0);
  const [consent, setConsent] = useState(false);
  const [posting, setPosting] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviews, setReviews] = useState<ManagedReview[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [reload, setReload] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [moderationNotice, setModerationNotice] = useState('');

  useEffect(() => {
    if (!admin || !open || !token) return;
    const controller = new AbortController();
    const load = async () => {
      setListLoading(true);
      setListError('');
      try {
        const result = await requestReviews<{ reviews: ManagedReview[] }>(
          token,
          `?admin=1&limit=${PAGE_SIZE + 1}&offset=${offset}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (result.reviews.length === 0 && offset > 0) {
          setOffset(Math.max(0, offset - PAGE_SIZE));
          return;
        }
        setHasMore(result.reviews.length > PAGE_SIZE);
        setReviews(result.reviews.slice(0, PAGE_SIZE));
      } catch (error) {
        if (!controller.signal.aborted) {
          setListError(error instanceof Error ? error.message : 'Could not load reviews.');
        }
      } finally {
        if (!controller.signal.aborted) setListLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [admin, open, token, offset, reload]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    setNotice('');
    const name = displayName.trim();
    const review = body.trim();
    if (name.length < 2 || name.length > 40 || review.length < 20 || review.length > 1000 || (!admin && !rating) || !consent) {
      setFormError(admin
        ? 'Enter a display name, provide a 20–1,000 character quote, and confirm publication.'
        : 'Enter a display name, choose a rating, write 20–1,000 characters, and confirm publication.');
      return;
    }
    if (!token) {
      setFormError('Sign in again before publishing.');
      return;
    }
    setPosting(true);
    try {
      await requestReviews(token, '', {
        method: 'POST',
        body: JSON.stringify({ displayName: name, body: review, rating: rating || null, consent: true, source: admin ? 'whatsapp' : 'self' }),
      });
      setNotice(admin ? 'The student review is now visible on the public website.' : 'Your review is now visible on the public website.');
      setDisplayName('');
      setBody('');
      setConsent(false);
      setRating(0);
      if (admin) {
        setOffset(0);
        setReload((value) => value + 1);
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not publish your review.');
    } finally {
      setPosting(false);
    }
  }

  async function deleteReview(reviewId: string) {
    if (!token || deleting) return;
    setDeleteError('');
    setModerationNotice('');
    setDeleting(true);
    try {
      await requestReviews(token, `?id=${encodeURIComponent(reviewId)}`, { method: 'DELETE' });
      setReviews((current) => current.filter((review) => review.id !== reviewId));
      setConfirmId(null);
      setModerationNotice('Review removed from the public website.');
      setReload((value) => value + 1);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete this review.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-neutral-200 bg-white text-neutral-900 shadow-sm" aria-labelledby={`${id}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-800">
            <MessageSquareQuote aria-hidden="true" size={19} />
          </div>
          <div>
            <h2 id={`${id}-title`} className="text-base font-extrabold tracking-tight">{admin ? 'Public reviews' : 'Share your Scholario experience'}</h2>
            <p className="mt-0.5 text-sm text-neutral-600">{admin ? 'Add student feedback received on WhatsApp or manage published reviews.' : 'Write a review for the public Scholario website.'}</p>
          </div>
        </div>
        <button type="button" className={secondaryClass} aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(!open)}>
          {open ? 'Close' : admin ? 'Manage reviews' : 'Write a review'}
          <ChevronDown aria-hidden="true" size={16} className={open ? 'rotate-180' : ''} />
        </button>
      </div>

      <div id={`${id}-panel`} hidden={!open} className="border-t border-neutral-200 px-4 py-5 sm:px-5">
        <div className={admin ? 'grid min-w-0 gap-8 lg:grid-cols-2' : 'max-w-xl'}>
          <form className="min-w-0 space-y-4" onSubmit={publish} aria-label={admin ? 'Add a WhatsApp student review' : 'Publish a Scholario review'}>
            {admin && <h3 className="text-sm font-extrabold">Add a WhatsApp student review</h3>}
            <fieldset disabled={posting || !token} className="min-w-0 space-y-4 disabled:opacity-60">
              <label className="block text-sm font-semibold">
                Public display name
                <input className={fieldClass} value={displayName} onChange={(event) => setDisplayName(event.target.value)} required minLength={2} maxLength={40} autoComplete="off" placeholder={admin ? 'Student’s approved first name or alias' : 'First name or alias'} />
              </label>
              <fieldset>
                <legend className="text-sm font-semibold">{admin ? 'Rating (optional)' : 'Rating'}</legend>
                <div className="mt-1 flex flex-wrap gap-1">
                  {[1, 2, 3, 4, 5].map((value) => (
                    <label key={value} className="relative cursor-pointer">
                      <input type="radio" name={`${id}-rating`} aria-label={`${value} out of 5 stars`} className="peer sr-only" checked={rating === value} required={!admin} onChange={() => setRating(value)} />
                      <span className={`flex h-11 w-11 items-center justify-center rounded-lg border peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-amber-600 ${rating >= value ? 'border-amber-300 bg-amber-50 text-amber-700' : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50'}`}>
                        <Star aria-hidden="true" size={18} fill={rating >= value ? 'currentColor' : 'none'} />
                      </span>
                    </label>
                  ))}
                </div>
                {admin && <p className="mt-1 text-xs text-neutral-600">Leave blank if the student didn’t give a rating. {rating > 0 && <button type="button" onClick={() => setRating(0)} className="font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-amber-600">Clear rating</button>}</p>}
              </fieldset>
              <label className="block text-sm font-semibold">
                {admin ? 'Student’s exact words' : 'Your review'}
                <textarea className={`${fieldClass} min-h-28 resize-y`} rows={4} value={body} onChange={(event) => setBody(event.target.value)} minLength={20} maxLength={1000} required aria-describedby={`${id}-privacy`} placeholder={admin ? 'Paste only the words the student approved for public use.' : 'What has your experience been like?'} />
              </label>
              <div className="flex flex-wrap justify-between gap-2 text-xs text-neutral-600">
                <p id={`${id}-privacy`}>Do not include phone numbers, emails, or private details.</p>
                <span>{body.length}/1,000</span>
              </div>
              <label className="flex items-start gap-2 text-sm text-neutral-800">
                <input type="checkbox" required checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-amber-600" />
                {admin ? 'I have permission to publish this exact quote and display name as a student review.' : 'I agree that my review, rating, and display name will be visible to anyone on the Scholario website.'}
              </label>
              <button type="submit" className={primaryClass} disabled={posting || !consent}>
                {posting ? 'Publishing…' : 'Publish review'}
              </button>
            </fieldset>
            {!token && <p role="status" className="text-sm text-neutral-600">Sign in to publish a review.</p>}
            {formError && <p role="alert" className="text-sm text-red-700">{formError}</p>}
            {notice && <p role="status" className="text-sm font-semibold text-emerald-800">{notice}</p>}
          </form>
          {admin && (
            <section className="min-w-0 border-t border-neutral-200 pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0" aria-labelledby={`${id}-published`} aria-busy={listLoading}>
              <h3 id={`${id}-published`} className="mb-3 text-sm font-extrabold">Published reviews</h3>
              {moderationNotice && <p role="status" className="mb-3 text-sm text-emerald-800">{moderationNotice}</p>}
              {listError ? (
                <div>
                  <p role="alert" className="mb-2 text-sm text-red-700">{listError}</p>
                  <button type="button" className={secondaryClass} onClick={() => setReload((value) => value + 1)}>Retry</button>
                </div>
              ) : listLoading ? (
                <p role="status" className="text-sm text-neutral-600">Loading reviews…</p>
              ) : token && reviews.length === 0 ? (
                <p className="text-sm text-neutral-600">No reviews have been published yet.</p>
              ) : (
                <>
                  <ul className="space-y-3">
                    {reviews.map((review) => (
                      <li key={review.id} className="min-w-0 rounded-xl border border-neutral-200 bg-neutral-50 p-3">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <p className="font-bold text-neutral-900 [overflow-wrap:anywhere]">{review.displayName}</p>
                          <span className="capitalize text-neutral-600">{review.role}</span>
                          <span className="text-amber-800">{review.rating == null ? 'No rating' : `${review.rating}/5 stars`}</span>
                          <span className="rounded-full bg-white px-2 py-1 font-semibold text-neutral-700">{review.source === 'whatsapp' ? 'Entered from WhatsApp' : 'Dashboard submission'}</span>
                        </div>
                        <p className="my-2 whitespace-pre-wrap text-sm text-neutral-700 [overflow-wrap:anywhere]">{review.body}</p>
                        {confirmId === review.id ? (
                          <div className="space-y-2 rounded-lg bg-red-50 p-2">
                            <p className="text-xs font-semibold text-red-900">Remove this review from the public site?</p>
                            {deleteError && <p role="alert" className="text-sm text-red-700">{deleteError}</p>}
                            <div className="flex flex-wrap gap-2">
                              <button type="button" className="min-h-11 rounded-lg bg-red-700 px-3 text-sm font-semibold text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50" disabled={deleting} onClick={() => void deleteReview(review.id)}>{deleting ? 'Deleting…' : 'Confirm delete'}</button>
                              <button type="button" className={secondaryClass} disabled={deleting} onClick={() => setConfirmId(null)}>Cancel</button>
                            </div>
                          </div>
                        ) : (
                          <button type="button" className={secondaryClass} disabled={deleting} aria-label={`Delete review by ${review.displayName}`} onClick={() => { setDeleteError(''); setConfirmId(review.id); }}>
                            <Trash2 aria-hidden="true" size={15} /> Delete
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {(offset > 0 || hasMore) && (
                    <nav className="mt-3 flex flex-wrap gap-2" aria-label="Review pages">
                      <button type="button" className={secondaryClass} disabled={offset === 0 || deleting} onClick={() => { setConfirmId(null); setOffset((value) => Math.max(0, value - PAGE_SIZE)); }}>Previous</button>
                      <button type="button" className={secondaryClass} disabled={!hasMore || deleting} onClick={() => { setConfirmId(null); setOffset((value) => value + PAGE_SIZE); }}>Next</button>
                    </nav>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
