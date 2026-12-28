import {collectQueue} from '../lib/github.js';
export async function GET() {
  try {
    const result=await collectQueue();
    // Fluid CPU audit (2026-12-25): this payload is public-repository PR
    // evidence, already served unauthenticated, and collectQueue() fans out
    // to ~5 GitHub calls per open PR on a cache miss. The 60-second
    // in-memory cache in lib/github.js is per Fluid instance, so repeat
    // hits on other instances (or scanners) re-ran the whole fan-out.
    // s-maxage lets Vercel's CDN serve repeat hits for 60s without a
    // function invocation at all; stale-while-revalidate bounds the
    // revalidation rate after that. Errors stay no-store below so a
    // transient GitHub failure is never cached.
    return Response.json(result,{headers:{'Cache-Control':'public, s-maxage=60, stale-while-revalidate=300'}});
  } catch(error) {
    // Do not print tokens, headers or provider responses.
    return Response.json({error:'GitHub evidence unavailable',detail:error instanceof Error ? error.message : 'Unknown error',readOnly:true},
      {status:503,headers:{'Cache-Control':'no-store'}});
  }
}
