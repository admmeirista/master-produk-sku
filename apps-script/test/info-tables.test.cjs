const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function load(c){vm.runInNewContext(fs.readFileSync('apps-script/src/InfoTables.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);return c;}
test('inline details use existing row data, open once, preserve the chosen detail on repaint and close explicitly',()=>{
 const host={},buttons=[],children=[],wrap={scrollTop:75};let opened;
 const c=load({$:s=>s==='.info-table-wrap'?wrap:s==='[data-info-open]'?{}:null,$$:(s)=>s==='[data-info-detail]'?buttons:s==='.info-detail-row'?children.slice():[],document:{createElement:()=>({classList:{contains:n=>n==='info-detail-row'},remove(){children.splice(children.indexOf(this),1);},set innerHTML(v){this.html=v;}})}});
 function button(id){const row={cells:[1,2,3,4,5],get nextElementSibling(){return children.find(x=>x.owner===id)||null;},after(child){child.owner=id;children.push(child);}};return {getAttribute:()=>id,closest:()=>row,setAttribute(k,v){this[k]=v;}};}
 buttons.push(button('a'),button('b'));c.bindInfoRows(host,[{id:'a',name:'Viva'},{id:'b',name:'Purbasari'}],r=>r.name,r=>opened=r.id);buttons[0].onclick();assert.equal(host.infoExpanded,'a');assert.equal(children.length,1);assert.equal(children[0].html,'<td colspan="5">Viva</td>');
 buttons[1].onclick();assert.equal(host.infoExpanded,'b');assert.equal(children.length,1);children.length=0;c.bindInfoRows(host,[{id:'a'},{id:'b',name:'New Purbasari'}],r=>r.name,()=>{});assert.equal(host.infoExpanded,'b');assert.ok(children[0].html.includes('New Purbasari'));assert.equal(wrap.scrollTop,75);buttons[1].onclick();assert.equal(host.infoExpanded,null);assert.equal(children.length,0);
});
test('SKU rows keep GTIN as exact text, names escaped, and bundle rows keep their own barcode distinct from components',()=>{
 const c=load({esc:s=>String(s||'').replaceAll('<','&lt;'),badge:()=>'<span>Aktif</span>',fmtNum:String,packageDisplayName:s=>s,emptyBox:()=>''});
 const html=c.infoVariantRows({rows:[{id:'1',name:'<Test>',sku:'PRD000001-001',gtin:'0012345678905',brandName:'Viva',attrs:[],needs:[]}]});assert.ok(html.includes('0012345678905'));assert.ok(html.includes('&lt;Test>'));assert.ok(html.includes('SKU Barang'));
 const pkg=c.infoPackageRows({rows:[{id:'b',name:'Paket',sku:'BD000001',type:'MIXED',components:[{name:'Barang A',sku:'PRD000001-001',gtin:'8992796011501',quantity:2}]}]});assert.ok(pkg.includes('Tanpa barcode'));assert.ok(!pkg.includes('8992796011501'));assert.ok(pkg.includes('1 SKU barang · 2 unit'));assert.ok(!pkg.includes('Parent Produk'));
});
test('inline Shopee export uses the shared placement rules and offers retry for unconfirmed saves',()=>{
 const c=load({esc:s=>String(s||''),shopeeBom:()=>'',can:()=>true});vm.runInNewContext(fs.readFileSync('apps-script/src/ShopeePlacementCore.gs','utf8'),c);
 const r={id:'s',name:'Viva 10 Pcs',parentSku:'LAMA',sellerSku:'',listingShape:{kind:'single'},target:{sku:'MP000033',kind:'multipack',parentSku:'PRD000011',active:true,gtin:''}};
 let html=c.infoShopeeDetail(r,true);assert.ok(html.includes('MP000033'));assert.ok(!html.includes('PRD000011'));assert.ok(html.includes('Kosong (tanpa variasi)'));r.reviewJobState='error';html=c.infoShopeeDetail(r,true);assert.ok(html.includes('data-info-retry'));assert.ok(html.includes('Coba simpan kembali'));
 r.listingShape={kind:'variants'};r.target={sku:'PRD000011-001',parentSku:'PRD000011',kind:'single',active:true,gtin:'8992796011501'};html=c.infoShopeeDetail(r,true);assert.ok(html.includes('PRD000011-001'));assert.ok(html.includes('8992796011501'));assert.ok(!html.includes('Kosong (tanpa variasi)'));
});
