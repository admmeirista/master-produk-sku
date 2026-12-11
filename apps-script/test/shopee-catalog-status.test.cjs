const test=require('node:test'),assert=require('node:assert/strict'),{createGas}=require('./harness.cjs');
function fixture(){const G=createGas(),c=G.ctx,a=c.setup().admin,user={email:a.email,role:'admin'},ok=r=>{assert.equal(r.ok,true,JSON.stringify(r));return r.data;},token=ok(c.api(null,'auth.login',{email:a.email,password:a.password})).token,call=(act,p={})=>c.api(token,act,p);
 c.withLock_(()=>{
  for(let i=1;i<=8;i++){const id='p'+i;c.db_('MASTER_PRODUCTS').insert({ProductID:id,ProductCode:'PRD'+String(i).padStart(6,'0'),ProductName:'Produk '+i,Status:'ACTIVE',Version:1});c.db_('PRODUCT_VARIANTS').insert({VariantID:'v'+i,ProductID:id,SKU:'PRD'+String(i).padStart(6,'0')+'-001',ProductSKUName:'Produk '+i,Status:'ACTIVE',GTIN:i===4?'88820309':'',Version:1});}
  for(let i=1;i<=3;i++){c.db_('BUNDLE_MASTERS').insert({BundleID:'b'+i,BundleSKU:'MP00000'+i,BundleName:'Paket '+i,BundleType:'MULTIPACK',Status:'ACTIVE',Version:1});c.db_('BUNDLE_COMPONENTS').insert({ComponentID:'bc'+i,BundleID:'b'+i,VariantID:'v'+(i===1?2:3),Quantity:3,Status:'ACTIVE'});}
  c.db_('VARIANT_BARCODES').insert({BarcodeID:'code4',Code:'88820309',BarcodeType:'GTIN',Symbology:'EAN8',VariantID:'v4',ProductID:'p4',Status:'ACTIVE'});
  c.db_('SHOPEE_LISTINGS').insert({ListingID:'l1',StoreAccount:'Meirista',ExternalProductId:'123456',ExternalVariationId:'1',ListingName:'Produk 1',TargetSku:'PRD000001-001',SaleType:'single',SaleQuantity:1,ReviewStatus:'approved',ReviewedTargetSignature:c.shopeeTarget_('PRD000001-001').signature,ExpectedComponents:[{sku:'PRD000001-001',quantity:1}]});
  c.db_('SHOPEE_LISTINGS').insert({ListingID:'l2',StoreAccount:'Meirista',ExternalProductId:'234567',TargetSku:'MP000001',ReviewStatus:'needs_review'});
  c.db_('SHOPEE_LISTINGS').insert({ListingID:'l3',StoreAccount:'Meirista',ExternalProductId:'345678',ExternalGTIN:'88820309',ReviewStatus:'unmapped'});
  c.db_('SHOPEE_LISTINGS').insert({ListingID:'l4',StoreAccount:'Meirista',ExternalProductId:'456789',ExternalParentSku:'PRD000005',ReviewStatus:'unmapped'});
  c.db_('SHOPEE_LISTINGS').insert({ListingID:'l5',StoreAccount:'Meirista',ExternalProductId:'567890',ReviewStatus:'needs_review',ExpectedComponents:[{sku:'PRD000006-001',quantity:3}]});
  c.db_('EXTERNAL_SKU_MAPPINGS').insert({MappingID:'m7',System:'shopee',VariantID:'v7',InternalSku:'PRD000007-001',IsActive:true});
 });return {G,c,user,ok,call};}
const snapshot=c=>JSON.stringify(['SHOPEE_LISTINGS','EXTERNAL_SKU_MAPPINGS','VARIANT_BARCODES','BUNDLE_COMPONENTS','SYSTEM_COUNTERS'].map(n=>c.db_(n).rows()));
test('cleanup protects matches, pending proposals, barcode/legacy identities and package components regardless of sales; all identities and approvals remain unchanged',()=>{
 const {c,user}=fixture(),before=snapshot(c),approved=c.shopeeTarget_('PRD000001-001').signature;
 c.shopeeSalesProfileInstall_({id:'sales2026_20261211',store:'Meirista',source:'Profiling',year:2026,soldVariations:[['123456','1']],soldProducts:[]});
 const report=c.withLock_(()=>c.deactivateUnlinkedShopeeCatalog_(user));assert.equal(report.verified,true);assert.equal(report.changed.variants,2);assert.equal(report.changed.products,2);assert.equal(report.changed.packages,2);
 for(const id of ['v1','v2','v4','v5','v6','v7'])assert.equal(c.db_('PRODUCT_VARIANTS').byId(id).Status,'ACTIVE',id);
 assert.equal(c.db_('PRODUCT_VARIANTS').byId('v3').Status,'INACTIVE');assert.equal(c.db_('MASTER_PRODUCTS').byId('p3').Status,'INACTIVE');assert.equal(c.db_('BUNDLE_MASTERS').byId('b1').Status,'ACTIVE');assert.equal(snapshot(c),before);assert.equal(c.shopeeTarget_('PRD000001-001').signature,approved);
 const again=c.withLock_(()=>c.deactivateUnlinkedShopeeCatalog_(user));assert.equal(again.changed.products,0);assert.equal(again.changed.variants,0);assert.equal(again.changed.packages,0);
});
test('nonactive lifecycle states and manual decisions are preserved; package reactivation restores only cleanup-owned components and parents',()=>{
 const {c,user,ok,call}=fixture();c.withLock_(()=>{c.db_('PRODUCT_VARIANTS').update(c.db_('PRODUCT_VARIANTS').byId('v8'),{Status:'DRAFT'});c.db_('MASTER_PRODUCTS').update(c.db_('MASTER_PRODUCTS').byId('p8'),{Status:'DRAFT'});});
 c.withLock_(()=>c.deactivateUnlinkedShopeeCatalog_(user));assert.equal(c.db_('PRODUCT_VARIANTS').byId('v8').Status,'DRAFT');
 ok(call('bundle.setStatus',{id:'b2',status:'ACTIVE',reason:'Mulai dijual kembali'}));assert.equal(c.db_('BUNDLE_MASTERS').byId('b2').Status,'ACTIVE');assert.equal(c.db_('PRODUCT_VARIANTS').byId('v3').Status,'ACTIVE');assert.equal(c.db_('MASTER_PRODUCTS').byId('p3').Status,'ACTIVE');assert.equal(c.db_('BUNDLE_MASTERS').byId('b3').Status,'INACTIVE','paket lain tidak ikut diaktifkan');
 ok(call('product.setStatus',{id:'p3',status:'DISCONTINUED',reason:'Keputusan manual produk dihentikan'}));assert.equal(call('bundle.setStatus',{id:'b3',status:'ACTIVE',reason:'Coba aktifkan'}).ok,false);assert.equal(c.db_('PRODUCT_VARIANTS').byId('v3').Status,'DISCONTINUED');
});
test('product or individual SKU can be reactivated from this cleanup without reviving unrelated packages',()=>{
 const {c,user,ok,call}=fixture();c.withLock_(()=>c.deactivateUnlinkedShopeeCatalog_(user));ok(call('product.setStatus',{id:'p8',status:'ACTIVE',reason:'Produk baru akan dijual'}));assert.equal(c.db_('PRODUCT_VARIANTS').byId('v8').Status,'ACTIVE');
 ok(call('variant.setStatus',{id:'v3',status:'ACTIVE',reason:'SKU baru akan dijual'}));assert.equal(c.db_('MASTER_PRODUCTS').byId('p3').Status,'ACTIVE');assert.equal(c.db_('BUNDLE_MASTERS').byId('b2').Status,'INACTIVE');
});
test('failure rolls back master statuses, lifecycle history and barcode ownership as one transaction',()=>{
 const {G,c,user}=fixture(),before=JSON.stringify(['MASTER_PRODUCTS','PRODUCT_VARIANTS','BUNDLE_MASTERS','PRODUCT_LIFECYCLE_HISTORY'].map(n=>c.db_(n).rows())),identity=snapshot(c);G.failWrites('PRODUCT_VARIANTS',0);assert.throws(()=>c.withLock_(()=>c.deactivateUnlinkedShopeeCatalog_(user)),/gagal|Gagal/);G.failWrites('PRODUCT_VARIANTS',null);
 assert.equal(JSON.stringify(['MASTER_PRODUCTS','PRODUCT_VARIANTS','BUNDLE_MASTERS','PRODUCT_LIFECYCLE_HISTORY'].map(n=>c.db_(n).rows())),before);assert.equal(snapshot(c),identity);
});
test('no Shopee data or no matching identity cannot deactivate the catalogue',()=>{
 const {c,user}=fixture();c.withLock_(()=>c.db_('SHOPEE_LISTINGS').rows().forEach(r=>c.db_('SHOPEE_LISTINGS').update(r,{ReviewStatus:'ignored'})));c.withLock_(()=>c.db_('EXTERNAL_SKU_MAPPINGS').rows().forEach(r=>c.db_('EXTERNAL_SKU_MAPPINGS').update(r,{IsActive:false})));assert.throws(()=>c.withLock_(()=>c.deactivateUnlinkedShopeeCatalog_(user)),/Belum ada padanan/);assert.equal(c.db_('PRODUCT_VARIANTS').byId('v8').Status,'ACTIVE');
});
test('bulk write preserves every untouched cell between changed rows including leading-zero codes',()=>{
 const {c,user}=fixture();const before=JSON.stringify(c.db_('PRODUCT_VARIANTS').byId('v4'));c.withLock_(()=>c.deactivateUnlinkedShopeeCatalog_(user));assert.equal(JSON.stringify(c.db_('PRODUCT_VARIANTS').byId('v4')),before);assert.equal(c.db_('VARIANT_BARCODES').byId('code4').Code,'88820309');
});
test('a package proposed on screen but not yet saved retains its component SKUs',()=>{
 const {c,user}=fixture();c.shopeeWorkspace_=()=>({rows:[{status:'suggested',targetSku:'MP000003',match:{proposed:true,candidateSku:'MP000003'}}]});c.withLock_(()=>c.deactivateUnlinkedShopeeCatalog_(user));assert.equal(c.db_('BUNDLE_MASTERS').byId('b3').Status,'ACTIVE');assert.equal(c.db_('PRODUCT_VARIANTS').byId('v3').Status,'ACTIVE');assert.equal(c.db_('MASTER_PRODUCTS').byId('p3').Status,'ACTIVE');assert.equal(c.db_('BUNDLE_MASTERS').byId('b2').Status,'INACTIVE');
});
