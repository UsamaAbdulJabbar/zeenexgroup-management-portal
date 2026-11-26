/** Returns a list of unmet requirements (empty = valid). Supabase also enforces its own minimum server-side. */
export function passwordProblems(pw: string): string[] {
  const p: string[] = [];
  if (pw.length < 10) p.push('at least 10 characters');
  if (!/[a-z]/.test(pw)) p.push('a lowercase letter');
  if (!/[A-Z]/.test(pw)) p.push('an uppercase letter');
  if (!/\d/.test(pw)) p.push('a number');
  return p;
}
