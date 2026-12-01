const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const code=fs.readFileSync('apps-script/src/PackageForm.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,'');
const a={sku:'PRD000001-001',displayName:'Brand A Cream',variantId:'a',brandId:'brand-a'},b={sku:'PRD000002-001',displayName:'Brand B Lotion',variantId:'b',brandId:'brand-b'};
function editor(){
 const elements={},draws=[],focused=[],requests=[],notices=[];const c={esc:String,icon:()=>'',can:()=>true,toast:m=>notices.push(m),$:s=>elements[s]||(elements[s]={value:'',classList:{toggle(){}}}),modal:()=>({}),api:(action,p)=>{requests.push({action,p});return new Promise(()=>{});},busy:(btn,p)=>p,uid:()=> 'request',App:{page:'bundles'}};
 vm.runInNewContext(code,c);c.packageBarcode=()=>({get:()=>({mode:'none',code:''})});c.packageLines=(host,o)=>{draws.push(o);return {focus:i=>focused.push(i)};};c.shopeeSelectionValid=(type,lines)=>type==='multipack'?lines.length===1&&lines[0].quantity>=2:lines.length>=2&&new Set(lines.map(c=>c.sku)).size===lines.length;
 c.bundleEditor();return {c,elements,draws,focused,requests,notices,scan(item,index=0,previous){draws.at(-1).onScan(item,index,previous);},type(value){elements['#bpType'].value=value;elements['#bpType'].onchange();},save(){elements['#bpSave'].onclick();}};
}
test('BD scan moves to the next empty SKU, merges repeat scans, and saves only filled components',()=>{
 const ui=editor();assert.equal(ui.draws[0].lines[0].quantity,1);ui.type('bundle');assert.equal(ui.draws.at(-1).lines[1].quantity,1);
 ui.scan(a);assert.equal(ui.focused.at(-1),1);assert.equal(ui.draws.at(-1).lines[0].quantity,1);
 ui.scan(a,1);assert.equal(ui.draws.at(-1).lines[0].quantity,2);assert.equal(ui.draws.at(-1).lines.length,2);assert.equal(ui.focused.at(-1),1);
 ui.scan(b,1);assert.equal(ui.focused.at(-1),2);assert.equal(ui.draws.at(-1).lines[1].brandId,'brand-b');assert.equal(ui.draws.at(-1).lines[2].quantity,1);
 ui.draws.at(-1).lines[0].quantity=5;ui.scan(a,2);assert.equal(ui.draws.at(-1).lines[0].quantity,6);assert.equal(ui.draws.at(-1).lines.length,3);ui.save();
 assert.equal(ui.requests.length,1);assert.deepEqual(JSON.parse(JSON.stringify(ui.requests[0].p.components)),[{sku:a.sku,variantId:'a',quantity:6},{sku:b.sku,variantId:'b',quantity:1}]);assert.doesNotMatch(ui.requests[0].p.name,/undefined/);
});
test('MP starts at qty one and rescanning the selected SKU increments the existing row after pending lookup cleared it',()=>{
 const ui=editor();ui.scan(a);assert.equal(ui.draws.at(-1).lines[0].quantity,1);assert.equal(ui.focused.at(-1),0);ui.save();assert.equal(ui.requests.length,0);
 const previous={...ui.draws.at(-1).lines[0]};ui.draws.at(-1).lines[0].sku='';ui.scan(a,0,previous);assert.equal(ui.draws.at(-1).lines.length,1);assert.equal(ui.draws.at(-1).lines[0].quantity,2);ui.save();assert.equal(ui.requests[0].p.components[0].quantity,2);
});
test('a different SKU cannot replace MP contents and repeated scans respect the maximum quantity',()=>{
 const ui=editor();ui.scan(a);let previous={...ui.draws.at(-1).lines[0]};ui.draws.at(-1).lines[0].sku='';ui.scan(b,0,previous);assert.equal(ui.draws.at(-1).lines[0].sku,a.sku);assert.match(ui.notices.at(-1),/MP/);
 ui.draws.at(-1).lines[0].quantity=1000;ui.scan(a);assert.equal(ui.draws.at(-1).lines[0].quantity,1000);assert.match(ui.notices.at(-1),/1.000/);
});
test('an unresolved scan in the next field blocks saving the remaining components',()=>{
 const ui=editor();ui.type('bundle');ui.scan(a);ui.scan(b,1);ui.draws.at(-1).lines[2].searchQuery='8991234567890';ui.save();assert.equal(ui.requests.length,0);assert.match(ui.notices.at(-1),/belum dipilih/);
});
test('package row passes the original qty to scan handling before the pending lookup clears its SKU',()=>{
 const selected=[],elements={},callbacks=[],c={esc:String,icon:()=>'',SkuPicker:{load:()=>new Promise(()=>{})},$:s=>elements[s]||(elements[s]={}),$$:()=>[],skuCombo:(h,k,change)=>{callbacks.push(change);return {focus(){}};}};vm.runInNewContext(code,c);
 const line={sku:a.sku,name:a.displayName,quantity:7};c.packageLines({},{prefix:'bp',type:'bundle',lines:[line],writable:true,changed(){},remove(){},onScan:(item,index,previous)=>selected.push({item,index,previous})});
 callbacks[0](null,{source:'scan-pending'});assert.equal(line.sku,'');callbacks[0](a,{source:'scan'});assert.equal(selected[0].previous.sku,a.sku);assert.equal(selected[0].previous.quantity,7);
});
