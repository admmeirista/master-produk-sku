const test=require('node:test'),assert=require('node:assert/strict'),{createGas}=require('./harness.cjs');
test('package index is shared across filters and pages and is invalidated after a saved change',()=>{
 const c=createGas().ctx,admin=c.setup().admin,ok=r=>{assert.equal(r.ok,true,JSON.stringify(r.error));return r.data;},token=ok(c.api(null,'auth.login',{email:admin.email,password:admin.password})).token,call=(a,p)=>ok(c.api(token,a,p));
 const brand=call('brand.create',{name:'Hanasui'}),category=call('category.list').find(r=>r.name==='Toner'),p=call('product.save',{input:{brandId:brand.id,categoryId:category.id,name:'Acne Expert',baseUnit:'PCS',hasVariants:true,variants:['Day','Night'].map(value=>({attributes:[{name:'Jenis',value}],barcode:{mode:'none'}}))}});
 const mp=call('bundle.save',{name:'Paket 6 x Acne Day',type:'MULTIPACK',components:[{variantId:p.variants[0].id,quantity:6}],barcode:{mode:'internal'}}),bd=call('bundle.save',{name:'Paket 1 x Day + 1 x Night',type:'MIXED',components:p.variants.map(v=>({variantId:v.id,quantity:1})),barcode:{mode:'none'}});
 const build=c.bundleListRows_;let builds=0;c.bundleListRows_=()=>{builds++;return build();};
 for(const f of [{},{search:'Acne'},{type:'MULTIPACK'},{variantId:p.variants[1].id},{productId:p.id},{page:2,pageSize:1},{status:'all'}]){
   assert.deepEqual(JSON.parse(JSON.stringify(call('bundle.list',f))),JSON.parse(JSON.stringify(c.bundleList_(f))));
 }
 assert.equal(builds,8); // one cached build plus seven explicit uncached comparisons
 const component=call('bundle.get',{id:bd.id}).components[0];assert.ok(component.name.includes('Acne Expert'));assert.equal(component.brandName,'Hanasui');
 call('bundle.save',{id:mp.id,version:mp.version,type:mp.type,name:'Paket baru enam Day',components:mp.components,barcode:{mode:'internal'}});
 const before=builds;assert.equal(call('bundle.list',{search:'baru enam'}).rows[0].id,mp.id);assert.equal(builds,before+1);
 assert.equal(call('bundle.list',{search:'baru enam'}).rows.length,1);assert.equal(builds,before+1);
 assert.throws(()=>call('bundle.save',{name:'Duplikat MP',type:'MULTIPACK',components:mp.components,barcode:{mode:'none'}}),/Multipack yang sama/);
});
