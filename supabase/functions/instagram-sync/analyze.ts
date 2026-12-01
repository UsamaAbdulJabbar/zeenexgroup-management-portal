// Pure Instagram performance analysis (no network). Input = recent posts with their insights; output = numbers + plain advice.
export interface Media { id: string; caption?: string; media_type?: string; media_product_type?: string; timestamp: string; permalink?: string; like_count?: number; comments_count?: number; reach?: number; saved?: number; shares?: number; views?: number }
export interface Profile { username: string; followers_count?: number; media_count?: number; account_type?: string }
const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
export const kindOf = (m: Media) => (m.media_product_type === 'REELS' ? 'Reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'Carousel' : m.media_type === 'VIDEO' ? 'Video' : m.media_product_type === 'STORY' ? 'Story' : 'Photo');
/** Engagement rate in %: interactions / reach when reach is known, otherwise / followers. */
export function engagement(m: Media, followers: number): number {
  const inter = (m.like_count ?? 0) + (m.comments_count ?? 0) + (m.saved ?? 0) + (m.shares ?? 0);
  const base = m.reach && m.reach > 0 ? m.reach : followers; return base > 0 ? (inter / base) * 100 : 0;
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function london(ts: string): { day: number; hour: number } {
  const d = new Date(ts); const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', hour12: false }).formatToParts(d);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun'; const hr = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd), hour: hr };
}
export function analyze(profile: Profile, media: Media[], account: { reach_7d?: number; reach_prev_7d?: number; profile_views_7d?: number } = {}, now = new Date()) {
  const followers = profile.followers_count ?? 0;
  const posts = media.filter((m) => m.media_product_type !== 'STORY').map((m) => ({ ...m, er: engagement(m, followers), kind: kindOf(m), ...london(m.timestamp) }));
  const recs: string[] = [];
  if (!posts.length) return { profile, posts: 0, recommendations: ['No posts found yet. Publish a first post to start measuring.'], account };
  const oldest = Math.min(...posts.map((p) => new Date(p.timestamp).getTime())); const newest = Math.max(...posts.map((p) => new Date(p.timestamp).getTime()));
  const spanDays = Math.max(7, (now.getTime() - oldest) / 864e5); const perWeek = r2((posts.length / spanDays) * 7); const daysSince = Math.floor((now.getTime() - newest) / 864e5);
  const group = <K extends string | number>(key: (p: (typeof posts)[number]) => K) => {
    const m = new Map<K, typeof posts>(); for (const p of posts) { const k = key(p); m.set(k, [...(m.get(k) ?? []), p]); } return m;
  };
  const by_type = [...group((p) => p.kind).entries()].map(([type, a]) => ({ type, count: a.length, avg_er: r2(avg(a.map((p) => p.er))), avg_reach: Math.round(avg(a.map((p) => p.reach ?? 0))), avg_likes: Math.round(avg(a.map((p) => p.like_count ?? 0))) })).sort((a, b) => b.avg_er - a.avg_er);
  const by_day = [...group((p) => p.day).entries()].map(([d, a]) => ({ day: DAYS[d as number], count: a.length, avg_er: r2(avg(a.map((p) => p.er))) })).sort((a, b) => b.avg_er - a.avg_er);
  const by_hour = [...group((p) => p.hour).entries()].map(([h, a]) => ({ hour: h as number, count: a.length, avg_er: r2(avg(a.map((p) => p.er))) })).sort((a, b) => b.avg_er - a.avg_er);
  const ranked = [...posts].sort((a, b) => b.er - a.er); const slim = (p: (typeof posts)[number]) => ({ id: p.id, kind: p.kind, when: p.timestamp, er: r2(p.er), likes: p.like_count ?? 0, comments: p.comments_count ?? 0, saved: p.saved ?? 0, reach: p.reach ?? 0, link: p.permalink, caption: (p.caption ?? '').slice(0, 90) });
  const totals = { avg_er: r2(avg(posts.map((p) => p.er))), avg_likes: Math.round(avg(posts.map((p) => p.like_count ?? 0))), avg_comments: r2(avg(posts.map((p) => p.comments_count ?? 0))), avg_reach: Math.round(avg(posts.map((p) => p.reach ?? 0))), avg_saves: r2(avg(posts.map((p) => p.saved ?? 0))), posts_per_week: perWeek, days_since_last_post: daysSince };

  if (daysSince >= 4) recs.push(`Your last post was ${daysSince} days ago. Instagram rewards consistency: post today.`);
  if (perWeek < 3) recs.push(`You are posting about ${perWeek} times a week. Aim for 4 to 5 (mix of Reels and photos).`);
  const reel = by_type.find((t) => t.type === 'Reel'); const other = by_type.filter((t) => t.type !== 'Reel');
  if (reel && other.length && reel.count >= 2 && reel.avg_er > 1.3 * Math.max(...other.map((o) => o.avg_er))) recs.push(`Reels perform best (${reel.avg_er}% engagement). Make 3+ Reels a week showing the real product in use.`);
  else if (!reel) recs.push('No Reels found in this period. Reels usually reach far more new people: try 2 to 3 a week.');
  else if (by_type[0] && by_type[0].type !== 'Reel' && by_type[0].count >= 2) recs.push(`${by_type[0].type} posts are getting the best engagement (${by_type[0].avg_er}%). Do more of that format and test Reels against it.`);
  const bd = by_day.find((d) => d.count >= 2); if (bd) recs.push(`Best day so far: ${bd.day} (${bd.avg_er}% engagement). Schedule your strongest post then.`);
  const bh = by_hour.find((h) => h.count >= 2); if (bh) recs.push(`Best posting hour (UK time): about ${String(bh.hour).padStart(2, '0')}:00 (${bh.avg_er}% engagement).`);
  if (totals.avg_reach > 0 && totals.avg_saves / totals.avg_reach < 0.01) recs.push('Few people save your posts. Add useful content (tips, size guides, before and after, "which one would you pick?").');
  if (totals.avg_comments < 1) recs.push('Almost no comments. End every caption with a question or a clear call to action, and reply within the hour.');
  const hashCount = avg(posts.map((p) => ((p.caption ?? '').match(/#\w+/g) ?? []).length)); if (hashCount < 3) recs.push('You use very few hashtags. Add 5 to 10 relevant ones (product, niche, location).'); else if (hashCount > 20) recs.push('Too many hashtags per post. Keep it to 5 to 10 relevant ones.');
  const weak = ranked[ranked.length - 1]; if (weak && posts.length >= 6 && weak.er < totals.avg_er * 0.4) recs.push(`Your weakest recent post was a ${weak.kind} (${r2(weak.er)}%). Compare it with your best one and avoid that style.`);
  if (account.reach_7d != null && account.reach_prev_7d) { const ch = ((account.reach_7d - account.reach_prev_7d) / account.reach_prev_7d) * 100; recs.push(`Reach in the last 7 days is ${ch >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(ch))}% on the week before.`); }
  if (!recs.length) recs.push('Performance looks steady. Keep posting consistently and test one new idea a week.');
  return { profile, posts: posts.length, totals, by_type, by_day: by_day.slice(0, 7), by_hour: by_hour.slice(0, 5), top: ranked.slice(0, 3).map(slim), bottom: ranked.slice(-3).reverse().map(slim), account, recommendations: recs, note: 'Engagement = (likes + comments + saves + shares) / reach (or followers if reach is unknown). Times are UK time.' };
}
