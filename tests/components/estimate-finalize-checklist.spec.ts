import { expect, test } from '@playwright/test';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';

// Beta fix-list item #13 (Dec 1, 2026, phone ~390px): on the estimate
// finalize checklist, ticking both boxes left "Price sources reviewed"
// appearing not to stick — a reload was needed to show it as saved.
//
// Root cause: the two checkboxes shared one `useMutation` and both were
// `disabled={saveReview.isPending}`. While the first tick's PATCH was in
// flight (seconds on staging behind Fluid cold starts), the second
// checkbox was disabled, so a fast second tap was silently swallowed —
// no PATCH, no checkmark, no "Saving…" feedback anywhere on the
// checklist. The checked state is purely server-driven, so the swallowed
// tick left the box visibly unchecked until the user re-tapped after the
// first save settled, or reloaded.
//
// The fix gives each checkbox its own save (per-field mutation, disabled
// only while its own save is pending) with a per-item "Saving…" state, so
// a tick on either box registers and is shown as saved — from the
// server-confirmed refresh — without a reload. The backend already
// updates only the field present in the PATCH (verified in
// app/modules/estimate-engine/service.ts), and concurrent PATCHes
// serialize on the estimate row lock, so two overlapping saves are safe.
//
// This spec bundles the real EstimateBuilder (the
// tests/components/estimate-review-continuity.spec.ts isolated-webpack
// precedent) with a synthetic transport: PATCHes resolve only when the
// test finishes them, so the second tap lands while the first save is
// still pending — exactly the beta sequence.
const webRequire = createRequire(resolve('web/package.json'));
let bundle: string;
let css: string;
let directory: string;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  directory = mkdtempSync(join(tmpdir(), 'tradeos-finalize-checklist-'));
  writeFileSync(join(directory, 'router.ts'), `
    export const useRouter=()=>({push(){},replace(){},back(){},refresh(){},prefetch(){}});
    export const usePathname=()=>'/projects/fixture-project/estimates/fixture-estimate';
    export const useSearchParams=()=>new URLSearchParams();
  `);
  writeFileSync(join(directory, 'next-link.tsx'), `
    import React from 'react';
    export default function Link({href,children,...props}){return <a href={typeof href==='string'?href:href.pathname} {...props}>{children}</a>;}
  `);
  writeFileSync(join(directory, 'next-image.tsx'), `
    import React from 'react';
    export default function Image({priority,...props}){return <img {...props}/>;}
  `);
  writeFileSync(join(directory, 'next-navigation.tsx'), `
    import React from 'react';
    export const usePathname=()=>'/projects/fixture-project/estimates/fixture-estimate';
    export const useRouter=()=>({push(){},replace(){},back(){},refresh(){},prefetch(){}});
    export const useSearchParams=()=>new URLSearchParams();
  `);
  // Synthetic transport: the estimate GET reads the synthetic server
  // state, so a post-save refresh shows the saved flags; the checklist
  // PATCH records its body and resolves only when the test finishes it,
  // holding the first save pending while the second box is tapped.
  writeFileSync(join(directory, 'transport.ts'), `
    export const clientFetch=(url,options)=>{
      if(url.startsWith('/estimates/')&&options?.method==='PATCH'){
        const body=JSON.parse(options.body);
        window.checklistRequests.push(body);
        // Dec 9 2026 walkthrough regression hook: fail the next
        // checklist PATCH once with a transient 500 (the staging
        // single-connection pool contention), so the test proves the
        // save retries and still lands instead of leaving the box
        // unchecked. The retry re-issues the same PATCH body.
        if(window.failNextChecklistSave){
          window.failNextChecklistSave=false;
          const err=new Error('Request failed');
          err.status=500;
          return Promise.reject(err);
        }
        return new Promise((resolve)=>{
          window.checklistPending.push({body,resolve});
        });
      }
      if(url.startsWith('/projects/')&&options?.method==='PATCH'){
        return Promise.resolve({simpleScope:JSON.parse(options.body).simpleScope});
      }
      if(url.startsWith('/estimates/')&&!options?.method){
        return Promise.resolve(window.estimateState());
      }
      if(!options?.method)return Promise.resolve([]);
      throw new Error('Unexpected synthetic write: '+url);
    };
  `);
  writeFileSync(join(directory, 'entry.tsx'), `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {EstimateBuilder} from '@/app/(app)/projects/[id]/estimates/[estimateId]/builder';
    window.reviewServer={exclusionsReviewedAt:null,priceSourcesReviewedAt:null};
    window.checklistRequests=[];
    window.checklistPending=[];
    window.failNextChecklistSave=false;
    window.estimateState=()=>({id:'fixture-estimate',projectId:'fixture-project',version:1,status:'draft',
      subtotalCost:0,costAfterOverhead:0,preTaxTotalPrice:0,totalPrice:0,
      overheadPct:0,profitPct:0,taxPct:0,taxAmount:0,targetMarginPct:null,createdAt:null,
      exclusionsReviewedAt:window.reviewServer.exclusionsReviewedAt,
      priceSourcesReviewedAt:window.reviewServer.priceSourcesReviewedAt,lineItems:[]});
    window.finishChecklistSave=()=>{const p=window.checklistPending.shift();if(!p)return false;
      if(p.body.exclusionsReviewed!==undefined)window.reviewServer.exclusionsReviewedAt=p.body.exclusionsReviewed?new Date().toISOString():null;
      if(p.body.priceSourcesReviewed!==undefined)window.reviewServer.priceSourcesReviewedAt=p.body.priceSourcesReviewed?new Date().toISOString():null;
      p.resolve(window.estimateState());return true;};
    const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><EstimateBuilder
      projectId="fixture-project" projectName="Synthetic finalize checklist"
      estimateId="fixture-estimate" simpleScope="Replace storm-door closer"/></QueryClientProvider>);
  `);
  writeFileSync(join(directory, 'loader.cjs'), `const ts=require(${JSON.stringify(webRequire.resolve('typescript'))});module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}}).outputText;};`);
  writeFileSync(join(directory, 'css-loader.cjs'), `module.exports=function(){return 'export default {root:"root"}'};`);
  const webpack = webRequire('next/dist/compiled/webpack/webpack').webpack;
  await new Promise<void>((done, fail) => webpack({
    mode:'development',devtool:false,entry:join(directory,'entry.tsx'),
    output:{path:directory,filename:'bundle.js'},
    resolve:{extensions:['.tsx','.ts','.js'],alias:{
      '@/lib/clientApi$':join(directory,'transport.ts'),
      'next/link$':join(directory,'next-link.tsx'),
      'next/image$':join(directory,'next-image.tsx'),
      'next/navigation$':join(directory,'next-navigation.tsx'),
      '@':resolve('web/src'),
    },modules:[resolve('web/node_modules'),'node_modules']},
    module:{rules:[
      {test:/\.tsx?$/,use:join(directory,'loader.cjs')},
      {test:/\.css$/,use:join(directory,'css-loader.cjs')},
    ]},
  },(error:Error|null,stats:{hasErrors():boolean;toString():string})=>error?fail(error):stats.hasErrors()?fail(new Error(stats.toString())):done()));
  bundle=readFileSync(join(directory,'bundle.js'),'utf8');
  const result=await webRequire('postcss')([webRequire('@tailwindcss/postcss')({base:resolve('web')})])
    .process(readFileSync('web/src/app/globals.css','utf8'),{from:resolve('web/src/app/globals.css')});
  css=result.css;
});
test.afterAll(()=>{if(directory)rmSync(directory,{recursive:true,force:true});});

test('390px phone: ticking both finalize boxes saves both without a reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('PAGE CONSOLE ERROR:', msg.text());
  });
  page.on('pageerror', (err) => console.log('PAGE ERROR:', (err as Error).message));
  page.on('requestfailed', (req) => console.log('REQUEST FAILED:', req.url(), req.failure()?.errorText));
  await page.setContent('<main id="root" style="padding:16px"></main>');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: bundle });

  // Reach the Review stage: no scope edits, so the stage change needs no
  // scope save first.
  await page.getByRole('button', { name: 'Step 4 of 4: Review' }).click();
  await expect(page.getByText('Before finalizing', { exact: true })).toBeVisible();

  const exclusions = page.getByRole('checkbox', { name: 'Exclusions reviewed' });
  const priceSources = page.getByRole('checkbox', { name: 'Price sources reviewed' });
  await expect(exclusions).not.toBeChecked();
  await expect(priceSources).not.toBeChecked();
  await expect(page.getByText('Checklist complete — Finalize estimate is available.')).toHaveCount(0);

  // Tick the first box. Its PATCH stays pending until the test finishes
  // it — the staging stand-in for a slow save.
  await exclusions.click();
  await expect.poll(() => page.evaluate(() => window.checklistRequests.length)).toBe(1);
  expect(await page.evaluate(() => window.checklistRequests[0])).toEqual({ exclusionsReviewed: true });

  // Let React settle the pending state, then tap the second box exactly
  // as the beta tester did: immediately, while the first save is still
  // pending. Before the fix the second box is disabled by the shared
  // mutation and the tap is swallowed, so this assertion fails.
  await page.waitForTimeout(150);
  await expect(priceSources).toBeEnabled();
  // Force the tap: a real second tap does not wait for actionability, it
  // lands immediately — on a disabled box it is swallowed, on an enabled
  // one it toggles. (The label text is not the tap target here: Base UI
  // renders the checkbox as a span, so the tap must land on the box.)
  await priceSources.click({ force: true });
  await expect.poll(() => page.evaluate(() => window.checklistRequests.length)).toBe(2);
  expect(await page.evaluate(() => window.checklistRequests[1])).toEqual({ priceSourcesReviewed: true });

  // Finish both saves. Each save's refresh re-reads the synthetic
  // server state; the checklist must show both ticks as saved with no
  // reload anywhere in the flow.
  await page.evaluate(() => window.finishChecklistSave());
  await expect(exclusions).toBeChecked();
  await page.evaluate(() => window.finishChecklistSave());
  await expect(priceSources).toBeChecked();
  await expect(page.getByText('Checklist complete — Finalize estimate is available.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finalize estimate' })).toBeEnabled();
});

test('390px phone: a transient 500 on the first box retries and both boxes save', async ({ page }) => {
  // Dec 9 2026 staging walkthrough (P1): ticking both boxes together
  // lost the first checkbox — each had to be ticked separately with a
  // wait. The independent per-field saves (beta item #13) and the
  // sequence-guarded refresh were verified sound, so the remaining
  // failure was a transient save failure being terminal: the two
  // PATCHes run as concurrent transactions against a backend pool
  // with connection_limit=1, so one can fail with a transient 5xx
  // while the other succeeds, and a mutation with no retry left that
  // box unchecked — with the shared error cleared by the other box's
  // success, so the failure looked silent. Each save now retries
  // once on a transient failure and carries its own error.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('PAGE CONSOLE ERROR:', msg.text());
  });
  page.on('pageerror', (err) => console.log('PAGE ERROR:', (err as Error).message));
  page.on('requestfailed', (req) => console.log('REQUEST FAILED:', req.url(), req.failure()?.errorText));
  await page.setContent('<main id="root" style="padding:16px"></main>');
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: bundle });

  await page.getByRole('button', { name: 'Step 4 of 4: Review' }).click();
  await expect(page.getByText('Before finalizing', { exact: true })).toBeVisible();

  const exclusions = page.getByRole('checkbox', { name: 'Exclusions reviewed' });
  const priceSources = page.getByRole('checkbox', { name: 'Price sources reviewed' });
  await expect(exclusions).not.toBeChecked();
  await expect(priceSources).not.toBeChecked();

  // Fail the next checklist PATCH once with a transient 500, then
  // tick the first box: its first attempt fails, the bounded retry
  // re-issues the same save, and the box still lands without a
  // re-tap. Before the fix the failed save was terminal — no retry,
  // no tick — so this assertion fails.
  await page.evaluate(() => { window.failNextChecklistSave = true; });
  await exclusions.click();
  await expect.poll(() => page.evaluate(() => window.checklistRequests.length)).toBe(1);
  expect(await page.evaluate(() => window.checklistRequests[0])).toEqual({ exclusionsReviewed: true });
  await expect.poll(() => page.evaluate(() => window.checklistRequests.length)).toBe(2);
  expect(await page.evaluate(() => window.checklistRequests[1])).toEqual({ exclusionsReviewed: true });

  // Tick the second box while the retried first save is still
  // pending: it must fire its own PATCH immediately and
  // independently, exactly as in the beta-item-#13 test.
  await page.waitForTimeout(150);
  await expect(priceSources).toBeEnabled();
  await priceSources.click({ force: true });
  await expect.poll(() => page.evaluate(() => window.checklistRequests.length)).toBe(3);
  expect(await page.evaluate(() => window.checklistRequests[2])).toEqual({ priceSourcesReviewed: true });

  // Finish both saves. The transient failure never surfaces as an
  // error (the retry succeeded before onError could fire), both
  // ticks show as saved, and Finalize unlocks — no reload, no re-tap.
  // No checklist error may surface: the transient failure was
  // retried before onError could fire. (The synthetic harness leaves
  // the scope-check query errored, so assert the checklist's own
  // error text, not a page-wide alert count.)
  await expect(page.getByText('Unable to save the review checklist. Try again.')).toHaveCount(0);
  await page.evaluate(() => window.finishChecklistSave());
  await expect(exclusions).toBeChecked();
  await page.evaluate(() => window.finishChecklistSave());
  await expect(priceSources).toBeChecked();
  await expect(page.getByText('Unable to save the review checklist. Try again.')).toHaveCount(0);
  await expect(page.getByText('Checklist complete — Finalize estimate is available.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finalize estimate' })).toBeEnabled();
});
