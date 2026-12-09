const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{createGas}=require('./harness.cjs');
function browser(){const c={Pages:{},btoa:s=>Buffer.from(s,'binary').toString('base64')};for(const n of ['ShopeeBatch','ShopeeWorkspace'])vm.runInNewContext(fs.readFileSync('apps-script/src/'+n+'.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);return c;}
const source=(id='123456',v='1')=>({productId:id,variationId:v,name:'Produk',variationName:'',parentSku:'lama',sellerSku:'',gtin:'',price:100,stock:1,sourceRow:7});
test('pilihan beberapa template divalidasi seluruhnya; duplikat sama dihitung sekali, konflik ditolak sebelum impor',()=>{
 const c=browser(),a={name:'1.xlsx',rows:[source()]},b={name:'2.xlsx',rows:[{...source(),sourceRow:20},source('234567')]};
 const s=c.shopeeValidateImportFiles([a,b]);assert.equal(s.total,3);assert.equal(s.unique,2);assert.equal(s.duplicates,1);
 assert.throws(()=>c.shopeeValidateImportFiles([a,{...b,rows:[{...source(),gtin:'88820309'}]}]),/berbeda pada 1.xlsx dan 2.xlsx/);
});
test('impor beberapa file berurutan dan dapat dihentikan dengan progres batch tetap tersimpan',async()=>{
 const c=browser(),calls=[],remember=[];c.Store={set:(k,v)=>remember.push(v)};c.App={};c.uid=()=>String(calls.length);
 c.api=async(action,p)=>{calls.push({action,p});return action==='shopee.batchCreate'?{id:p.fileName,imported:0,total:1,status:'importing'}:{batch:{id:p.batchId,imported:1,total:1,status:'ready'}};};
 const files=['1.xlsx','2.xlsx'].map((name,i)=>({name,buffer:Uint8Array.from([80,75]).buffer,rows:[source(String(123456+i))]}));
 const result=await c.shopeeImportFiles(files,'Meirista',()=>{},()=>true);assert.equal(result.length,2);assert.deepEqual(calls.map(x=>x.action),['shopee.batchCreate','shopee.import','shopee.batchCreate','shopee.import']);assert.equal(calls[2].p.fileName,'2.xlsx');
 calls.length=0;await c.shopeeImportFiles(files,'Meirista',()=>{},()=>calls.length<1);assert.equal(calls.length,1,'ditutup setelah batch tersimpan tidak memulai impor/file berikutnya');
});
test('filter penjualan lokal mempertahankan omzet, status dan pilihan lintas halaman',()=>{
 const c=browser(),rows=Array.from({length:102},(_,i)=>({id:String(i),name:'Produk '+i,status:'approved',hasSales:i<60,productSales:9000000-i,target:{active:true}})),data={rows,salesProfile:{year:2026}};
 let all=c.ShopeeWorkspace.page(data,{page:1,pageSize:50});assert.equal(all.total,102);assert.equal(all.summary.approved,102);
 let sold=c.ShopeeWorkspace.page(data,{page:2,pageSize:50,salesOnly:true});assert.equal(sold.total,60);assert.equal(sold.rows.length,10);assert.equal(sold.rows[0].productSales,8999950);assert.equal(sold.summary.approved,60);
 assert.equal(c.ShopeeWorkspace.approvedIds(data,{salesOnly:true}).length,60);assert.equal(c.ShopeeWorkspace.approvedIds(data).length,102);assert.equal(rows[100].status,'approved');
});
function fixture(){const {ctx:c}=createGas(),a=c.setup().admin,ok=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.data;},token=ok(c.api(null,'auth.login',{email:a.email,password:a.password})).token,call=(act,p={})=>c.api(token,act,p);
 c.withLock_(()=>{c.db_('MASTER_PRODUCTS').insert({ProductID:'p',ProductCode:'PRD000001',ProductName:'Produk',Status:'ACTIVE'});c.db_('PRODUCT_VARIANTS').insert({VariantID:'v',ProductID:'p',SKU:'PRD000001-001',ProductSKUName:'Produk',Status:'ACTIVE'});});return {c,ok,call};}
test('semua variasi dapat ditampilkan dan diekspor meski di luar Profiling, tanpa mengubah persetujuan',()=>{
 const {c,ok,call}=fixture();c.shopeeSalesProfileInstall_({id:'sales2026_20261209',store:'Meirista',source:'Profiling SKU.xlsx',year:2026,soldVariations:[['123456','1']],soldProducts:['123456'],productSales:{'123456':1234567}});
 const rows=ok(call('shopee.import',{store:'Meirista',rows:[{...source(),variationName:'Merah'},{...source('123456','2'),variationName:'Biru'}]})).rows,target=ok(call('shopee.target',{sku:'PRD000001-001'}));
 ok(call('shopee.review',{id:rows[1].id,version:rows[1].version,action:'approve',sku:target.sku,targetSignature:target.signature,saleType:'single',quantity:1,components:[{sku:target.sku,quantity:1}]}));
 const before=JSON.stringify(c.db_('SHOPEE_LISTINGS').rows());let data=ok(call('shopee.workspace',{}));assert.equal(data.rows.length,2);assert.equal(data.rows.find(r=>r.id===rows[1].id).hasSales,false);assert.equal(data.rows[1].productSales,1234567);assert.equal(data.rows.find(r=>r.id===rows[1].id).status,'approved');
 assert.equal(ok(call('shopee.list',{salesOnly:true})).total,1);assert.equal(ok(call('shopee.list',{})).total,2);assert.equal(ok(call('shopee.exportSelected',{ids:[rows[1].id]})).rows.length,1);assert.equal(JSON.stringify(c.db_('SHOPEE_LISTINGS').rows()),before);
});
test('hasil impor dari beberapa template mempertahankan persetujuan dan ekspor memilih setiap template asli tanpa duplikasi',()=>{
 const {c,ok,call}=fixture(),target=ok(call('shopee.target',{sku:'PRD000001-001'})),ids=[];
 for(const [i,pid] of ['123456','234567'].entries()){
   const row=source(pid),b=ok(call('shopee.batchCreate',{store:'Meirista',fileName:(i+1)+'.xlsx',base64:Buffer.from('PK-original-'+i).toString('base64'),rows:[row]}));
   const imported=ok(call('shopee.import',{batchId:b.id,offset:0})).rows[0];ids.push(imported.id);
   const approved=ok(call('shopee.review',{id:imported.id,version:imported.version,action:'approve',sku:target.sku,targetSignature:target.signature,saleType:'single',quantity:1,components:[{sku:target.sku,quantity:1}]}));
   ok(call('shopee.import',{store:'Meirista',fileName:(i+1)+'.xlsx',rows:[row]}));const saved=c.db_('SHOPEE_LISTINGS').byId(imported.id);assert.equal(saved.ReviewStatus,'approved');assert.equal(saved.ReviewedTargetSignature,target.signature);assert.equal(saved.ReviewedAt,approved.reviewedAt);
 }
 const prepared=ok(call('shopee.exportPrepare',{ids}));assert.equal(prepared.rows.length,2);assert.equal(prepared.files.length,2);assert.equal(new Set(prepared.files.flatMap(f=>f.ids)).size,2);assert.equal(prepared.files.every(f=>!f.template.base64),true,'ambil template satu per satu agar respons tidak terlalu besar');
});
test('ekspor beberapa unggahan membentuk ZIP berisi Excel terpisah dengan nama aman dan hanya ID yang dialokasikan',async()=>{
 const JSZip=require('jszip'),c={JSZip,Pages:{}};vm.runInNewContext(fs.readFileSync('apps-script/src/ShopeeSelection.html','utf8').replace(/^<script>\s*/,'').replace(/<\/script>\s*$/,''),c);
 c.api=async(action,p)=>({name:'1.xlsx',id:p.id});c.shopeeBatchFile=x=>x;const allocations=[];c.shopeeSelectedPlan=(file,rows)=>{allocations.push(rows.map(r=>r.id));return {changes:rows,selectedRows:rows.map(r=>r.id)};};c.shopeePatchWorkbook=async(file,changes)=>new Blob(['PK-'+file.id+'-'+changes.map(r=>r.id).join(',')]);
 const result=await c.shopeeBuildSelectedDownload({files:[{template:{id:'b1'},ids:['a']},{template:{id:'b2'},ids:['b']}],rows:[{id:'a'},{id:'b'}]},null,()=>{}),zip=await JSZip.loadAsync(await result.blob.arrayBuffer());
 assert.equal(result.name,'Shopee_SKU_terpilih_2.zip');assert.deepEqual(allocations,[['a'],['b']]);assert.equal(await zip.file('1_1_SKU_terpilih_1.xlsx').async('string'),'PK-b1-a');assert.equal(await zip.file('2_1_SKU_terpilih_1.xlsx').async('string'),'PK-b2-b');
});
