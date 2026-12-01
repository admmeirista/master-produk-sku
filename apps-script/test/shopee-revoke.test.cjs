const test=require('node:test'),assert=require('node:assert/strict'),{createGas}=require('./harness.cjs');
function fixture(){
 const g=createGas(),c=g.ctx,admin=c.setup().admin,ok=r=>{assert.equal(r.ok,true,JSON.stringify(r.error));return r.data;},raw=(token,a,p)=>JSON.parse(JSON.stringify(c.api(token,a,p||{}))),token=ok(raw(null,'auth.login',{email:admin.email,password:admin.password})).token,call=(a,p)=>ok(raw(token,a,p));
 const brand=call('brand.create',{name:'Uji Hanasui'}),category=call('category.list').find(r=>r.name==='Toner');
 const product=call('product.save',{input:{brandId:brand.id,categoryId:category.id,name:'Uji koreksi paket',baseUnit:'PCS',hasVariants:true,variants:[{attributes:[{name:'Jenis',value:'Kit'}],barcode:{mode:'gtin',code:'8998824552893'}},{attributes:[{name:'Jenis',value:'Komponen lain'}],barcode:{mode:'none'}}]}});
 const row=call('shopee.import',{store:'Meirista',fileName:'uji.xlsx',rows:[{productId:'123456789',variationId:'1001',name:'Paket Acne Expert',variationName:'',parentSku:'SKU-LAMA',sellerSku:'',gtin:'8998824552893',price:10000,stock:5}]}).rows[0];
 function approve(row,sku){const t=call('shopee.target',{sku});return call('shopee.review',{id:row.id,version:row.version,action:'approve',sku,targetSignature:t.signature,saleType:t.kind,quantity:t.components.reduce((n,x)=>n+x.quantity,0),components:t.components});}
 const approved=approve(row,product.variants[0].sku);return {g,c,call,raw,ok,token,product,approved,approve};
}
test('revoke returns an approved pair to review, disables its channel mapping, and preserves Shopee identity and master GTIN',()=>{
 const {c,call,product,approved}=fixture(),r=call('shopee.review',{id:approved.id,version:approved.version,action:'revoke'});
 assert.equal(r.status,'needs_review');assert.equal(r.approvalRecorded,false);assert.equal(r.targetSku,approved.targetSku);assert.equal(r.target.gtin,'8998824552893');assert.equal(r.productId,approved.productId);assert.equal(r.variationId,approved.variationId);assert.equal(r.parentSku,'SKU-LAMA');assert.deepEqual(r.expectedComponents,approved.expectedComponents);
 assert.equal(c.db_('EXTERNAL_SKU_MAPPINGS').rows().filter(x=>x.IsActive).length,0);assert.equal(c.db_('PRODUCT_VARIANTS').byId(product.variants[0].id).GTIN,'8998824552893');assert.equal(c.db_('MASTER_PRODUCTS').byId(product.id).Status,'ACTIVE');
 const record=c.db_('SHOPEE_LISTINGS').byId(r.id);assert.ok(!record.ReviewedTargetSignature);assert.ok(record.ReviewedAt);assert.match(record.ReviewNote,/Persetujuan dibatalkan/);assert.equal(c.db_('AUDIT_LOGS').rows().filter(x=>x.Action==='shopee.revoke').length,1);
 assert.equal(call('shopee.exportSelected',{ids:[r.id]}).rows.length,0);assert.equal(c.productDeleteBlockers_(c.db_('MASTER_PRODUCTS').byId(product.id)).length,0);
 const imported=call('shopee.import',{store:'Meirista',rows:[{productId:r.productId,variationId:r.variationId,name:r.name,variationName:r.variationName,parentSku:r.parentSku,sellerSku:r.sellerSku,gtin:r.gtin,price:r.price,stock:r.stock}]}).rows[0];assert.notEqual(imported.status,'approved','reimport must not restore a manually revoked approval');
});
test('revocation uses version checking and cannot be applied again to a pair already waiting for review',()=>{
 const {raw,token,call,approved}=fixture();const r=call('shopee.review',{id:approved.id,version:approved.version,action:'revoke'});
 assert.equal(raw(token,'shopee.review',{id:r.id,version:approved.version,action:'revoke'}).error.code,'CONFLICT');assert.equal(raw(token,'shopee.review',{id:r.id,version:r.version,action:'revoke'}).error.code,'CONFLICT');
});
test('revocation does not disable other listings or marketplaces using the same product',()=>{
 const {c,call,approved}=fixture();const original=c.db_('EXTERNAL_SKU_MAPPINGS').rows()[0];c.withLock_(()=>{c.db_('EXTERNAL_SKU_MAPPINGS').insert({...original,MappingID:'other-shopee',ExternalProductId:'987654321',IsActive:true});c.db_('EXTERNAL_SKU_MAPPINGS').insert({...original,MappingID:'other-channel',System:'beecloud',IsActive:true});});
 call('shopee.review',{id:approved.id,version:approved.version,action:'revoke'});assert.equal(c.db_('EXTERNAL_SKU_MAPPINGS').byId('other-shopee').IsActive,true);assert.equal(c.db_('EXTERNAL_SKU_MAPPINGS').byId('other-channel').IsActive,true);
});
test('a revoked pair can be corrected to BD and approved again using the normal master validation',()=>{
 const {c,call,product,approved,approve}=fixture(),r=call('shopee.review',{id:approved.id,version:approved.version,action:'revoke'});
 const bd=call('bundle.save',{type:'MIXED',name:'Paket kombinasi terkoreksi',components:product.variants.map(v=>({variantId:v.id,quantity:1}))});const corrected=approve(r,bd.sku);assert.equal(corrected.status,'approved');assert.equal(corrected.saleType,'bundle');assert.equal(corrected.targetSku,bd.sku);assert.equal(corrected.approvalRecorded,true);const active=c.db_('EXTERNAL_SKU_MAPPINGS').rows().filter(r=>r.IsActive);assert.equal(active.length,1);assert.equal(active[0].BundleID,bd.id);
});
