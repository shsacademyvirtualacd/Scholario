export function handleClassClock(request: Request, utcMs = Date.now()): Response {
  const headers = { 'Cache-Control': 'private, no-store, max-age=0', 'CDN-Cache-Control': 'no-store' };
  if (request.method !== 'GET') return Response.json({}, { status: 405, headers });
  return Response.json({ utcMs, utc: new Date(utcMs).toISOString(), scheduleTimeZone: 'Asia/Karachi' }, { headers });
}
export const onRequestGet = ({ request }: {request: Request}) => handleClassClock(request);
