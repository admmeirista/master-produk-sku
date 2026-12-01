const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const scripts=fs.readFileSync('apps-script/src/Scripts.html','utf8'),comboCode=scripts.slice(scripts.indexOf('function combo('),scripts.indexOf('/** Saring daftar lokal',scripts.indexOf('function combo(')));
function setup(load,value=null){
 const timers=new Map();let timer=0;const selected=[],classes=()=>({toggle(){},add(){},remove(){}}),host={classList:classes()},input={value:'',select(){},focus(){this.onfocus();},blur(){this.onblur();}},list={classList:classes()},clear={classList:classes()},els={input,'.cb-list':list,'.cb-clear':clear};
 const c={Promise,esc:String,icon:()=>'',setTimeout:f=>{timers.set(++timer,f);return timer;},clearTimeout:n=>timers.delete(n),$:s=>els[s],$$:()=>[]};vm.runInNewContext(comboCode,c);
 vm.runInNewContext(fs.readFileSync('apps-script/src/SkuPicker.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);
 const ops=fs.readFileSync('apps-script/src/Ops.html','utf8');vm.runInNewContext(ops.slice(ops.indexOf('function skuCombo('),ops.indexOf('function feList(')),c);
 c.SkuPicker.search=load;c.skuCombo(host,['variant'],r=>selected.push(r),'Scan GTIN',value,{});
 return {input,list,selected,timers,enter(){let prevented=false;input.onkeydown({key:'Enter',preventDefault(){prevented=true;}});assert.equal(prevented,true);},flush(){const callbacks=[...timers.values()];timers.clear();callbacks.forEach(f=>f());}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('rapid scanner input + Enter waits for the scanned GTIN instead of selecting the old highlighted SKU',async()=>{
 const a={sku:'A',displayName:'Day cream',gtin:'8998824552268'},b={sku:'B',displayName:'Night cream',gtin:'8998824552800'},queries=[];let resolveScan;
 const ui=setup(q=>{queries.push(q);return q?new Promise(r=>resolveScan=r):[a];});ui.input.onfocus();await settle();
 ui.input.value=b.gtin;ui.input.oninput();ui.enter();assert.equal(ui.selected.length,0);assert.equal(ui.timers.size,0);
 resolveScan([b]);await settle();assert.equal(ui.selected.length,1);assert.equal(ui.selected[0].sku,'B');assert.deepEqual(queries,['',b.gtin]);
});
test('unknown or duplicated GTIN cannot select an arbitrary first SKU on scanner Enter',async()=>{
 for(const rows of [[],[{sku:'B',gtin:'8998824552800'},{sku:'C',gtin:'08998824552800'}]]){
  const ui=setup(()=>rows);ui.input.value='8998824552800';ui.input.oninput();ui.enter();await settle();assert.equal(ui.selected.length,0);
 }
});
test('scanning an unknown GTIN clears the old component instead of leaving it available for an accidental save',async()=>{
 const ui=setup(()=>[],{sku:'OLD',displayName:'Previous cream'});ui.input.value='8998824552800';ui.input.oninput();ui.enter();await settle();assert.deepEqual(ui.selected,[null]);assert.equal(ui.input.value,'8998824552800');
});
test('a later scan supersedes pending responses and leaving the field cancels pending scanner selection',async()=>{
 const pending={};const ui=setup(q=>new Promise(r=>pending[q]=r));ui.input.value='8998824552268';ui.input.oninput();ui.enter();
 ui.input.value='8998824552800';ui.input.oninput();ui.enter();pending['8998824552268']([{sku:'A',gtin:'8998824552268'}]);await settle();assert.equal(ui.selected.length,0);
 ui.input.onblur();ui.flush();pending['8998824552800']([{sku:'B',gtin:'8998824552800'}]);await settle();assert.equal(ui.selected.length,0);
});
test('an Enter request from a removed field cannot change the replacement field selection',async()=>{
 let resolve;const ui=setup(()=>new Promise(r=>resolve=r));ui.input.value='8998824552800';ui.input.oninput();ui.enter();ui.input.isConnected=false;
 resolve([{sku:'B',gtin:'8998824552800'}]);await settle();assert.equal(ui.selected.length,0);
});
for(const reviewCards of [false,true])test('brand data arrival preserves an in-progress scanner field in '+(reviewCards?'Shopee review':'package registration'),async()=>{
 let resolve;const elements={},controls=[],classes=()=>({toggle(){}}),get=key=>elements[key]||(elements[key]={value:'',classList:classes(),isConnected:true,closest(){return {setAttribute(){}};}});
 const ctx={esc:String,icon:()=>'',SkuPicker:{load:()=>new Promise(r=>resolve=r)},$:s=>get(s),$$:()=>[],skuCombo:(box,kinds,onChange,placeholder,value,filters)=>{box.input={value:filters.query};controls.push({box,filters,set(){}});return controls.at(-1);}};
 vm.runInNewContext(fs.readFileSync('apps-script/src/PackageForm.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),ctx);
 const host={isConnected:true},line={sku:'',quantity:1,searchQuery:'8998824552800'},lines=[line];
 ctx.packageLines(host,{reviewCards,prefix:'bp',type:'bundle',lines,writable:true,changed(){},remove(){}});
 assert.equal(controls.length,1);const input=controls[0].box.input;
 resolve([{sku:'B',brandId:'brand-b',brandName:'Brand B',displayName:'Night cream'}]);await new Promise(r=>setImmediate(r));
 assert.equal(controls.length,1,'loading brand choices must not rebuild the scanner field');assert.equal(controls[0].box.input,input);assert.equal(input.value,'8998824552800');
 line.brandId='brand-b';assert.equal(controls[0].filters.brandId(),'brand-b','next text search reads the updated brand');
});
