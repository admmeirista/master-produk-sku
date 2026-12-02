const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function load(c){c.icon=c.icon||(()=> '');for(const name of ['PackageForm','InfoTables'])vm.runInNewContext(fs.readFileSync('apps-script/src/'+name+'.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);return c;}
test('one detail click opens the dedicated popup immediately without building an intermediate row',()=>{
 const host={},buttons=[{getAttribute:()=> 'a'},{getAttribute:()=> 'b'}],opened=[];
 const c=load({$$:()=>buttons,document:{createElement(){throw Error('Inline expansion is no longer allowed');}}});
 c.bindInfoRows(host,[{id:'a',name:'Viva'},{id:'b',name:'Purbasari'}],()=>{throw Error('Intermediate detail');},r=>opened.push(r.name));buttons[0].onclick();buttons[1].onclick();assert.deepEqual(opened,['Viva','Purbasari']);
 c.bindInfoRows(host,[{id:'a',name:'Updated Viva'}],null,r=>opened.push(r.name));buttons[0].onclick();assert.equal(opened.at(-1),'Updated Viva');assert.equal(host.infoExpanded,null);
});
test('SKU rows keep GTIN as exact text, names escaped, and bundle rows keep their own barcode distinct from components',()=>{
 const c=load({esc:s=>String(s||'').replaceAll('<','&lt;'),badge:()=>'<span>Aktif</span>',fmtNum:String,packageDisplayName:s=>s,emptyBox:()=>''});
 const html=c.infoVariantRows({rows:[{id:'1',name:'<Test>',sku:'PRD000001-001',gtin:'0012345678905',brandName:'Viva',attrs:[['Isi','100 ml']],needs:[]}]});assert.ok(html.includes('0012345678905'));assert.ok(html.includes('&lt;Test>'));assert.ok(html.includes('SKU Barang'));assert.ok(html.includes('info-variation'));assert.ok(!html.includes('Viva'));assert.ok(html.includes('<th>Foto</th>'));
 const pkg=c.infoPackageRows({rows:[{id:'b',name:'Paket',sku:'BD000001',type:'MIXED',components:[{name:'Barang A',sku:'PRD000001-001',gtin:'8992796011501',quantity:2}]}]});assert.ok(pkg.includes('Tanpa barcode'));assert.ok(!pkg.includes('8992796011501'));assert.ok(pkg.includes('1 SKU barang · 2 unit'));assert.ok(!pkg.includes('Parent Produk'));assert.ok(pkg.includes('[2 Pcs]'));assert.ok(pkg.includes('class="info-kind">BD'));assert.equal(c.packageQuantityLabel(1),'[1 Pc]');
});
test('inline Shopee export uses the shared placement rules and offers retry for unconfirmed saves',()=>{
 const c=load({esc:s=>String(s||''),shopeeBom:()=>'',can:()=>true});vm.runInNewContext(fs.readFileSync('apps-script/src/ShopeePlacementCore.gs','utf8'),c);
 const r={id:'s',name:'Viva 10 Pcs',parentSku:'LAMA',sellerSku:'',listingShape:{kind:'single'},target:{sku:'MP000033',kind:'multipack',parentSku:'PRD000011',active:true,gtin:''}};
 let html=c.infoShopeeDetail(r,true);assert.ok(html.includes('MP000033'));assert.ok(!html.includes('PRD000011'));assert.ok(html.includes('Kosong (tanpa variasi)'));r.reviewJobState='error';html=c.infoShopeeDetail(r,true);assert.ok(html.includes('data-info-retry'));assert.ok(html.includes('Coba simpan kembali'));
 r.listingShape={kind:'variants'};r.target={sku:'PRD000011-001',parentSku:'PRD000011',kind:'single',active:true,gtin:'8992796011501'};html=c.infoShopeeDetail(r,true);assert.ok(html.includes('PRD000011-001'));assert.ok(html.includes('8992796011501'));assert.ok(!html.includes('Kosong (tanpa variasi)'));
});
test('Shopee table keeps source identity on the left and master SKU, own GTIN and photo on the right',()=>{
 const c=load({esc:s=>String(s||''),can:()=>true,SHOPEE_SELECTED:{},shopeeBadge:s=>s,shopeeDisplayStatus:r=>r.status,shopeeMatchScore:()=> '100%'});
 const html=c.infoShopeeRows({page:1,pageSize:50,rows:[{id:'1',name:'Shopee Name',parentSku:'SOURCE-PARENT',sellerSku:'SOURCE-SKU',gtin:'SOURCE-GTIN',variationName:'Pilihan Shopee',status:'approved',productSales:123,target:{sku:'MP000033',name:'Master Name',kind:'multipack',gtin:'MASTER-GTIN',variationName:'100 ml',imageUrl:'https://example.test/master.jpg'}}]},true);
 const source=[...html.matchAll(/<td class="info-aligned-source"[^>]*>([\s\S]*?)<\/td>/g)].map(m=>m[1]).join(''),master=[...html.matchAll(/<td class="info-aligned-master"[^>]*>([\s\S]*?)<\/td>/g)].map(m=>m[1]).join('');
 assert.ok(source.includes('Shopee Name'));assert.ok(source.includes('SOURCE-PARENT'));assert.ok(source.includes('SOURCE-SKU'));assert.ok(!source.includes('SOURCE-GTIN'));assert.ok(!source.includes('master.jpg'));assert.ok(!source.includes('Master Name'));
 assert.ok(master.includes('Master Name'));assert.ok(master.includes('MP000033'));assert.ok(!master.includes('MASTER-GTIN'));assert.ok(master.includes('master.jpg'));assert.ok(!master.includes('SOURCE-SKU'));assert.ok(!master.includes('SOURCE-GTIN'));assert.ok(html.includes('No. / Penjualan 2026'));assert.ok(html.includes('info-sales-value'));assert.ok(!html.includes('data-compare-field="gtin"'));
 for(const key of ['name','variation','sku']){const pair=html.match(new RegExp('<tr data-compare-field="'+key+'"[^>]*>([\\s\\S]*?)</tr>'));assert.ok(pair,'Missing shared '+key+' row');assert.equal((pair[1].match(/data-side=/g)||[]).length,2,'Both sides must share one table row');}
});
test('unmatched Shopee products retain every comparison row with explicit master placeholders',()=>{
 const c=load({esc:s=>String(s||'')});const html=c.infoShopeeComparison({name:'Barang belum cocok',variationName:'Merah',sellerSku:'SKU-LAMA',gtin:'8990000000000'});for(const key of ['name','variation','sku'])assert.ok(html.includes('data-compare-field="'+key+'"'));assert.ok(html.includes('Belum ada pasangan master'));assert.ok(html.includes('SKU-LAMA'));assert.ok(!html.includes('8990000000000'));
});
