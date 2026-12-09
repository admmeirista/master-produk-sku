const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {createGas}=require('./harness.cjs');

test('export issues group variations by listing and provide one actionable card per product',()=>{
 const c={esc:x=>String(x??'').replace(/&/g,'&amp;').replace(/</g,'&lt;')};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/ShopeeSelection.html'),'utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);
 const groups=c.shopeeExportIssueGroups([{id:'a',productId:'1',name:'Produk <uji>',variationName:'Orange',reason:'Konflik induk',parentSkus:['P1','P2']},{id:'b',productId:'1',name:'Produk <uji>',variationName:'Banana',reason:'Konflik induk',parentSkus:['P1','P2']}]);assert.equal(groups.length,1);assert.equal(groups[0].reasons.length,1);const html=c.shopeeExportIssuesHtml(groups);assert.equal((html.match(/data-export-review=/g)||[]).length,1);assert.match(html,/Orange/);assert.match(html,/Banana/);assert.match(html,/SKU Induk yang terisi/);assert.match(html,/Produk &lt;uji>/);assert.doesNotMatch(html,/Produk <uji>/);
});
test('both select-all controls synchronize every visible checkbox without rendering or reloading the table',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/ShopeeWorkflow.html'),'utf8'),nodes={},rows=['a','b'].map(id=>({checked:false,getAttribute:()=>id}));let renders=0;
 const c={snapshot:{},f:{},main:{},SHOPEE_SELECTED:{},can:()=>true,icon:()=>'',shopeeAllSelectionState:()=>({total:3,checked:Object.keys(c.SHOPEE_SELECTED).length===3,indeterminate:Object.keys(c.SHOPEE_SELECTED).length===1}),shopeeSelectAllApproved:(s,checked)=>{c.SHOPEE_SELECTED=checked?{a:true,b:true,c:true}:{};},$:(s)=>nodes[s]||(nodes[s]={}),$$:()=>rows,render:()=>renders++,load:()=>renders++};
 vm.runInNewContext(source.slice(source.indexOf('  function selectionInfo()'),source.indexOf('  function renderJobs()')),c);
 const header=source.match(/var selectPage=.*?;if\(selectPage\)selectPage.onchange=function\(\)\{[^\n]+/)[0];c.box={};vm.runInNewContext(header,c);nodes['#slSelectPage'].checked=true;nodes['#slSelectPage'].onchange();assert.deepEqual(rows.map(r=>r.checked),[true,true]);assert.equal(nodes['#slExportSelected'].innerHTML,'Ekspor (3)');assert.equal(nodes['#slSelectAll'].checked,true);assert.equal(renders,0);
 const toolbar=source.split('\n').find(line=>line.includes("if($('#slSelectAll',main))$('#slSelectAll',main).onchange="));vm.runInNewContext(toolbar,c);nodes['#slSelectAll'].checked=false;nodes['#slSelectAll'].onchange();assert.deepEqual(rows.map(r=>r.checked),[false,false]);assert.equal(nodes['#slSelectPage'].checked,false);assert.equal(renders,0);
});
function browser(){const c={Pages:{},esc:v=>String(v??''),fmtNum:v=>String(v)};for(const name of ['ShopeePlacement','Shopee','ShopeeWorkflow','ShopeeSelection','ShopeeBatch'])vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/'+name+'.html'),'utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);return c;}
test('kartu jumlah dan persentase status: total nol tidak menghasilkan NaN; pencarian tetap memakai denominator total',()=>{
 const c=browser();let html=c.shopeeStatusCards({all:10,verify:3,approved:6,unavailable:1},'approved');
 assert.match(html,/30% dari total/);assert.match(html,/60% dari total/);assert.match(html,/10% dari total/);assert.match(html,/shopee-stat-approved on/);
 html=c.shopeeStatusCards({all:0,verify:0,approved:0,unavailable:0},'');assert.ok(!/NaN|Infinity/.test(html));assert.equal((html.match(/0% dari total/g)||[]).length,4);
});
test('rencana ekspor terpilih hanya menerapkan baris pilihan yang disetujui dan cocok dengan file sumber',()=>{
 const c=browser(),header=['Kode Produk','Nama Produk','Kode Variasi','Nama Variasi','SKU Induk','SKU','Harga','GTIN','Stok'];
 const raw={productId:'123',variationId:'1',name:'Produk satu',variationName:'30 gr',sellerSku:'lama',gtin:'',parentSku:'',sourceRow:7};
 const file={store:'Meirista',aoa:[header],rows:[raw,{...raw,variationId:'2',sourceRow:8}]};
 const current={...raw,id:'a',store:'Meirista',status:'approved',target:{active:true,sku:'MP000243',parentSku:'PRD000168',gtin:''}};
 const plan=c.shopeeSelectedPlan(file,[current]);assert.equal(plan.eligible,1);assert.deepEqual([...plan.selectedRows],[7]);assert.ok(plan.changes.every(x=>x.row===7));assert.equal(plan.changes.find(x=>x.col===4).value,'PRD000168','kode grup stabil dihitung dari template lengkap walau ekspor hanya satu variasi');
 assert.throws(()=>c.shopeeSelectedPlan(file,[{...current,status:'suggested'}]),/belum disetujui/);
 assert.throws(()=>c.shopeeSelectedPlan(file,[{...current,variationId:'missing'}]),/tidak ada/);
 assert.throws(()=>c.shopeeSelectedPlan(file,[{...current,name:'Produk lain'}]),/berbeda/);
 assert.throws(()=>c.shopeeSelectedPlan(file,[{...current,store:'Toko lain'}]),/tidak ada/);
});
test('API ekspor terpilih memeriksa status/master saat ini dan tidak mengikutkan variasi lain',()=>{
 const G=createGas(),a=G.ctx.setup().admin;
 const call=(token,action,p={})=>JSON.parse(JSON.stringify(G.ctx.api(token,action,p))),ok=r=>{assert.equal(r.ok,true,JSON.stringify(r.error));return r.data;},T=ok(call(null,'auth.login',{email:a.email,password:a.password})).token;
 const brand=ok(call(T,'brand.create',{name:'Ekspor Uji'})),category=ok(call(T,'category.list')).find(c=>c.name==='Toner');
 const product=ok(call(T,'product.save',{input:{brandId:brand.id,categoryId:category.id,name:'Produk ekspor',baseUnit:'PCS',hasVariants:false,variants:[{barcode:{mode:'none'}}]}}));
 const sku=product.variants[0].sku,target=ok(call(T,'shopee.target',{sku}));
 const imported=ok(call(T,'shopee.import',{store:'Meirista',rows:[{productId:'123456789',variationId:'1',name:'Satu',price:100,stock:2},{productId:'123456789',variationId:'2',name:'Dua',price:200,stock:3}]})).rows;
 let result=ok(call(T,'shopee.exportSelected',{ids:[imported[0].id]}));assert.equal(result.rows.length,0);assert.equal(result.rejected.length,1);
 ok(call(T,'shopee.review',{id:imported[0].id,version:imported[0].version,action:'approve',sku,targetSignature:target.signature,saleType:'single',quantity:1,components:[{sku,quantity:1}]}));
 result=ok(call(T,'shopee.exportSelected',{ids:[imported[0].id]}));assert.equal(result.rows.length,1);assert.equal(result.rows[0].variationId,'1');assert.equal(result.rejected.length,0);assert.equal(result.rows[0].target.sku,sku);
 result=ok(call(T,'shopee.exportSelected',{ids:[imported[0].id,imported[1].id,'missing']}));assert.equal(result.rows.length,1);assert.equal(result.rejected.length,2);
 assert.equal(call(T,'shopee.exportSelected',{ids:[imported[0].id,imported[0].id]}).ok,false);
 assert.equal(call(T,'shopee.exportSelected',{ids:[]}).ok,false);
 G.ctx.withLock_(()=>G.ctx.db_('PRODUCT_VARIANTS').update(G.ctx.db_('PRODUCT_VARIANTS').byId(product.variants[0].id),{GTIN:'8992796011501'}));
 result=ok(call(T,'shopee.exportSelected',{ids:[imported[0].id]}));assert.equal(result.rows.length,0);assert.equal(result.rejected.length,1,'master berubah setelah persetujuan dikecualikan');
 ok(call(T,'user.create',{email:'photo@local.test',fullName:'Foto',role:'photo_staff',password:'Password#2026'}));const photo=ok(call(null,'auth.login',{email:'photo@local.test',password:'Password#2026'})).token;assert.equal(call(photo,'shopee.exportSelected',{ids:[imported[0].id]}).error.code,'FORBIDDEN');
});
test('rute Import & Export lama langsung menuju Shopee',()=>{
 const c=browser();let destination;Object.assign(c,{App:{go:p=>destination=p}});const source=fs.readFileSync(path.join(__dirname,'../src/Pages.html'),'utf8');vm.runInNewContext(source.slice(source.indexOf('Pages.io ='),source.indexOf('Pages.export =')),c);c.Pages.io({innerHTML:''});assert.equal(destination,'mapping');
});
