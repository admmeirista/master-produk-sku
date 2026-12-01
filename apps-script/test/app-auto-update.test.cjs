const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
function setup(){
 let now=1000000,modal=false,version='old',reloaded='',requests=0,fetches=0;const listeners={},intervals=[],store=new Map();
 const c={Date:{now:()=>now},URL,App:{me:{user:{id:'u'}},page:'bundles',pageArg:{search:'Hanasui'}},Net:{pending:0,inflight:0},sessionStorage:{setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k),removeItem:k=>store.delete(k)},document:{visibilityState:'visible',querySelector:()=>modal?{}:null,addEventListener:(n,fn)=>listeners[n]=fn},window:{RPM_BUILD_VERSION:'old',location:{href:'https://example.test/app/',replace:url=>reloaded=url},addEventListener:(n,fn)=>listeners[n]=fn},setInterval:(fn,ms)=>intervals.push({fn,ms}),fetch:async(url,opts)=>{fetches++;assert.equal(opts.cache,'no-store');assert.ok(new URL(url).searchParams.has('_check'));return {ok:true,json:async()=>({version})};},api:async()=>{requests++;return {data:'v1'};}};
 vm.runInNewContext(fs.readFileSync('apps-script/src/AppUpdate.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);
 return {c,listeners,intervals,store,setModal:v=>modal=v,setVersion:v=>version=v,tick:ms=>now+=ms,get reloaded(){return reloaded;},get requests(){return requests;},get fetches(){return fetches;}};
}
test('new web version reloads immediately without waiting for a slow database check and captures current filters',async()=>{
 const s=setup();s.setVersion('new');let captured=false;s.c.App.onLeave=()=>captured=true;s.c.api=()=>{throw Error('UI update must not wait for database');};await s.c.AppUpdate.check();
 assert.equal(captured,true);assert.match(s.reloaded,/_app=new/);assert.equal(s.c.AppUpdate.restore().arg.search,'Hanasui');await s.c.AppUpdate.check();assert.equal(s.fetches,1);
});
test('editing a modal does not permanently block update after closing it; unsaved page fields still block reload',async()=>{
 const s=setup();s.setModal(true);s.c.AppUpdate.start();await new Promise(setImmediate);
 assert.ok(s.intervals.some(t=>t.ms===15000));assert.ok(s.intervals.some(t=>t.ms===1000));
 s.listeners.input({target:{closest:()=>({}),matches:()=>true}});assert.equal(s.c.AppUpdate.dirty,false);
 s.setVersion('new');s.tick(2000);await s.c.AppUpdate.check();assert.equal(s.reloaded,'');s.setModal(false);s.c.AppUpdate.apply();assert.match(s.reloaded,/_app=new/);
 const page=setup();page.c.AppUpdate.start();await new Promise(setImmediate);page.listeners.change({target:{closest:()=>null,matches:()=>true}});page.setVersion('new');page.tick(2000);await page.c.AppUpdate.check();assert.equal(page.c.AppUpdate.dirty,true);assert.equal(page.reloaded,'');
});
test('frequent UI checks do not multiply database calls, pause in background, and recover on focus or reconnection',async()=>{
 const s=setup();await s.c.AppUpdate.check();assert.equal(s.requests,1);s.tick(15000);await s.c.AppUpdate.check();assert.equal(s.fetches,2);assert.equal(s.requests,1);s.tick(45000);await s.c.AppUpdate.check();assert.equal(s.requests,2);
 s.c.document.visibilityState='hidden';await s.c.AppUpdate.check();assert.equal(s.fetches,3);s.c.document.visibilityState='visible';s.c.AppUpdate.start();await new Promise(setImmediate);assert.equal(typeof s.listeners.online,'function');assert.equal(typeof s.listeners.focus,'function');
});
test('quiet in-flight requests also protect against restarting during a save',()=>{
 const s=setup(),source=fs.readFileSync('apps-script/src/Scripts.html','utf8');vm.runInNewContext(source.slice(source.indexOf('var Net ='),source.indexOf('function toast(')),s.c);
 s.c.netStart(true);assert.equal(s.c.Net.pending,0);assert.equal(s.c.Net.inflight,1);s.c.AppUpdate.pendingUi='new';s.c.AppUpdate.apply();assert.equal(s.reloaded,'');s.c.netEnd(true);s.c.AppUpdate.apply();assert.match(s.reloaded,/_app=new/);
});
