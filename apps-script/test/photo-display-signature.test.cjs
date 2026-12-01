const test=require('node:test'),assert=require('node:assert/strict'),{createGas}=require('./harness.cjs');
test('display photo updates flow into master and MP views without changing mapping target signatures',()=>{
 const c=createGas().ctx;c.setup();c.withLock_(()=>{
 c.db_('MASTER_BRANDS').insert({BrandID:'b',BrandName:'Viva'});c.db_('MASTER_PRODUCTS').insert({ProductID:'p',ProductCode:'PRD000011',ProductName:'Air Mawar',BrandID:'b',Status:'ACTIVE',BaseUnit:'PCS'});c.db_('PRODUCT_VARIANTS').insert({VariantID:'v',ProductID:'p',SKU:'PRD000011-001',ProductSKUName:'Viva Air Mawar 100 ml',Status:'ACTIVE',GTIN:'8992796011501',ImageUrl:'https://example.test/before.jpg'});
 c.db_('BUNDLE_MASTERS').insert({BundleID:'mp',BundleSKU:'MP000033',BundleName:'Paket Viva',BundleType:'MULTIPACK',Status:'ACTIVE'});c.db_('BUNDLE_MASTERS').insert({BundleID:'bd',BundleSKU:'BD000001',BundleName:'Paket Kombinasi',BundleType:'MIXED',Status:'ACTIVE'});for(const id of ['mp','bd'])c.db_('BUNDLE_COMPONENTS').insert({ComponentID:id,BundleID:id,VariantID:'v',Quantity:10,Status:'ACTIVE',SortOrder:1});
 });
 const before=c.shopeeCatalog_(),signature=before.MP000033.signature;assert.equal(before.MP000033.imageUrl,'https://example.test/before.jpg');assert.equal(before.BD000001.imageUrl,'','BD does not pretend a component photo is a complete bundle photo');
 c.withLock_(()=>c.db_('PRODUCT_VARIANTS').update(c.db_('PRODUCT_VARIANTS').byId('v'),{ImageUrl:'https://example.test/after.jpg'}));
 const after=c.shopeeCatalog_();assert.equal(after.MP000033.signature,signature);assert.equal(after['PRD000011-001'].signature,before['PRD000011-001'].signature);assert.equal(after.MP000033.imageUrl,'https://example.test/after.jpg');assert.equal(c.bundleGet_('mp').imageUrl,'https://example.test/after.jpg');
});
