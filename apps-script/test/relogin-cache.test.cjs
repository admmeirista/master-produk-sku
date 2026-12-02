const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const scripts=fs.readFileSync('apps-script/src/Scripts.html','utf8'),cacheCode=scripts.slice(scripts.indexOf('var FastReadCache='),scripts.indexOf('function api('));
function storage(){const m=new Map();return {m,getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),key:i=>[...m.keys()][i],get length(){return m.size;}};}
test('same verified account reuses a persisted list after logout, revalidates it, and never shares it with another account or role',async()=>{
 const disk=storage(),tab=storage(),pending=[];let now=1000;const me={user:{id:'a',role:'admin'},permissions:['product.read','product.write']},c={App:{me},localStorage:disk,sessionStorage:tab,Date:{now:()=>now},api:()=>new Promise(resolve=>pending.push(resolve))};vm.runInNewContext(cacheCode,c);
 const key=c.FastReadCache.key('product.list',{view:'skus'});c.FastReadCache.put(key,{rows:[{sku:'PRD000001-001'}]});assert.equal(disk.length,1);
 c.FastReadCache.release();c.App.me=null;assert.equal(c.FastReadCache.snapshot(key),null);c.App.me=me;now+=3600000;assert.equal(c.FastReadCache.get(key),null);assert.equal(c.FastReadCache.snapshot(key).rows[0].sku,'PRD000001-001');
 const rendered=[];const work=c.fastRead('product.list',{view:'skus'},(data,meta)=>rendered.push([data.rows[0].sku,meta.cached]));assert.deepEqual(rendered,[['PRD000001-001',true]]);pending.shift()({rows:[{sku:'PRD000002-001'}]});await work;assert.deepEqual(rendered.at(-1),['PRD000002-001',false]);
 c.App.me={user:{id:'b',role:'admin'},permissions:me.permissions};assert.equal(c.FastReadCache.snapshot(key),null);c.App.me={user:{id:'a',role:'viewer'},permissions:['product.read']};assert.equal(c.FastReadCache.snapshot(key),null);c.App.me={user:me.user,permissions:['product.read']};assert.equal(c.FastReadCache.snapshot(key),null);
 c.App.me=me;tab.m.clear();vm.runInNewContext(cacheCode,c);assert.equal(c.FastReadCache.snapshot(key).rows[0].sku,'PRD000002-001','new tab/runtime can reuse the saved account snapshot');
 now+=86400001;assert.equal(c.FastReadCache.snapshot(key),null);disk.setItem('other-app','keep');c.FastReadCache.clear();assert.equal(disk.getItem('other-app'),'keep');assert.equal(disk.getItem(key),null);
});
test('late replies after logout cannot repopulate or render the old account, and review invalidation retains unrelated product lists',async()=>{
 const disk=storage(),tab=storage(),pending=[],c={App:{me:{user:{id:'a',role:'admin'}}},localStorage:disk,sessionStorage:tab,api:()=>new Promise(resolve=>pending.push(resolve))};vm.runInNewContext(cacheCode,c);const key=c.FastReadCache.key('product.list',{}),shopee=c.FastReadCache.key('shopee.workspace',{});c.FastReadCache.put(key,{rows:['product']});c.FastReadCache.put(shopee,{rows:['listing']});c.FastReadCache.invalidate(['shopee.workspace']);assert.ok(c.FastReadCache.get(key));assert.equal(c.FastReadCache.snapshot(shopee),null);
 let renders=0;const request=c.fastRead('product.list',{},()=>renders++);assert.equal(renders,1);c.FastReadCache.release();c.App.me={user:{id:'b',role:'admin'}};pending.shift()({rows:['wrong late data']});await request;assert.equal(renders,1);assert.equal(JSON.parse(disk.getItem(key)).data.rows[0],'product');
 const picker=c.FastReadCache.key('sku.picker',{});c.FastReadCache.put(picker,{rows:[]});assert.equal(disk.getItem(picker),null,'only list snapshots are persisted');
});
test('secondary panel loading does not hold the login overlay; the requested welcome duration is preserved',()=>{
 const c={};vm.runInNewContext(fs.readFileSync('apps-script/src/AuthLoading.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);let completed=0;c.AuthLoading.complete=()=>completed++;c.AuthLoading.finish();assert.equal(completed,1);assert.equal(c.AuthLoading.minimumDuration,3500);
});
test('old account reference requests cannot overwrite the next account dropdowns',async()=>{
 const pending=[],saved=new Map(),c={App:{me:{user:{id:'a'}}},Store:{set:(k,v)=>saved.set(k,v)},api:()=>new Promise(resolve=>pending.push(resolve))};vm.runInNewContext(scripts.slice(scripts.indexOf('var Ref ='),scripts.indexOf('/** Perkecil foto')),c);
 const old=c.Ref.fetch('brand');c.Ref.data={};c.Ref.pending={};c.App.me={user:{id:'b'}};const current=c.Ref.fetch('brand');pending[1](['Brand B']);await current;pending[0](['Brand A']);await old;assert.deepEqual([...c.Ref.data.brand],['Brand B']);assert.equal(saved.has('rpm_ref_brand_a'),false);assert.ok(saved.has('rpm_ref_brand_b'));
});
