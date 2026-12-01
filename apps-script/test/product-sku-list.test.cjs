const test=require('node:test'),assert=require('node:assert/strict'),{createGas}=require('./harness.cjs');
test('SKU list paginates items, finds only the matching barcode, and filters completeness per item',()=>{
 const c=createGas().ctx;c.setup();c.withLock_(()=>{
 c.db_('MASTER_BRANDS').insert({BrandID:'b',BrandName:'Contoh'});c.db_('MASTER_CATEGORIES').insert({CategoryID:'cat',CategoryName:'Kosmetik'});
 c.db_('MASTER_PRODUCTS').insert({ProductID:'p',ProductCode:'PRD000001',ProductName:'Serum',BrandID:'b',CategoryID:'cat',Status:'ACTIVE',BaseUnit:'PCS'});
 for(let i=1;i<=55;i++)c.db_('PRODUCT_VARIANTS').insert({VariantID:'v'+i,ProductID:'p',SKU:'PRD000001-'+String(i).padStart(3,'0'),ProductSKUName:'Contoh Serum '+i,GTIN:i===1?'8992796011501':'',Status:i===55?'DRAFT':'ACTIVE',ImageUrl:i===1?'https://example.test/image.jpg':'',VariantAttributes:[{name:'Nomor',value:String(i)}]});
 c.db_('EXTERNAL_SKU_MAPPINGS').insert({MappingID:'m',ProductID:'p',VariantID:'v1',ExternalSku:'KODE-LAMA-ABC',InternalSku:'PRD000001-001',IsActive:true});
 });
 const first=c.productList_({view:'skus',status:'all',pageSize:50}),second=c.productList_({view:'skus',status:'all',page:2,pageSize:50});assert.equal(first.view,'skus');assert.equal(first.total,55);assert.equal(first.rows.length,50);assert.equal(second.rows.length,5);
 const found=c.productList_({view:'skus',search:'8992796011501'});assert.equal(found.total,1);assert.equal(found.rows[0].id,'v1');assert.equal(found.rows[0].brandName,'Contoh');assert.equal(found.rows[0].productCode,'PRD000001');
 assert.equal(c.productList_({view:'skus',search:'KODE-LAMA-ABC'}).rows[0].id,'v1');
 assert.equal(c.productList_({view:'skus',completeness:'nophoto'}).total,54,'photo on a sibling must not make this item complete');assert.equal(c.productList_({view:'skus',completeness:'incomplete'}).total,54);assert.equal(c.productList_({view:'skus',status:'DRAFT'}).total,1);assert.equal(c.productList_({view:'skus',brandId:'different'}).total,0);
 assert.equal(c.productList_({view:'parents',status:'all'}).total,1,'parent mode remains compatible');
});
