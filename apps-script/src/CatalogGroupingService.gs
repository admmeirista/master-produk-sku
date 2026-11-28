/** Migrasi terkontrol Draft Coseara. Kode aktif/terpakai tidak dinomori ulang. Dipanggil dalam transaksi. */
function catalogGroupApply_(user,g) {
  const P=db_('MASTER_PRODUCTS'),V=db_('PRODUCT_VARIANTS'),work=P.byId(g.workAnchor.ProductID),target=P.byId(g.anchor.ProductID),ts=now_(),S=getSettings_();
  if(!work||work.Status!=='DRAFT'||work.DataSource!=='COSEARA'||!target||['ACTIVE','DRAFT'].indexOf(target.Status)<0)throw new AppError('Parent kelompok tidak memenuhi syarat migrasi Draft.');
  const existing=g.items.filter(x=>x.variantId).map(x=>({item:x,v:V.byId(x.variantId)})),existingIds=new Set(existing.map(x=>x.v&&x.v.VariantID)),oldParents=new Set(),before={};
  existing.forEach(({item,v})=>{
    const p=v&&P.byId(v.ProductID);if(!v||v.Status!=='DRAFT'||!p||p.Status!=='DRAFT'||p.DataSource!=='COSEARA'||v.SKU!==item.sku)throw new AppError('Draft sudah berubah; analisis ulang kelompok.');
    if(db_('BUNDLE_COMPONENTS').find(c=>c.VariantID===v.VariantID&&c.Status!=='DELETED')||db_('EXTERNAL_SKU_MAPPINGS').find(m=>m.VariantID===v.VariantID||m.InternalSku===v.SKU)||db_('SHOPEE_LISTINGS').find(r=>r.TargetSku===v.SKU))throw new AppError('SKU sudah digunakan paket atau kanal.');
    if(v.GTIN&&cleanBarcode(v.GTIN)!==cleanBarcode(item.gtin))throw new AppError('GTIN Draft berbeda dari sumber.');
    oldParents.add(v.ProductID);before[v.VariantID]={productId:v.ProductID,sku:v.SKU,gtin:v.GTIN||'',name:variantDisplayName_(v)};
  });
  oldParents.forEach(id=>{if(V.find(v=>v.ProductID===id&&!existingIds.has(v.VariantID)))throw new AppError('Parent memiliki barang di luar kelompok.');});
  const rehome=(ids,pid)=>{V.rows().filter(v=>ids.has(v.VariantID)).forEach(v=>V.update(v,{ProductID:pid}));['VARIANT_ATTRIBUTES','UNIT_CONVERSIONS','VARIANT_BARCODES','PRODUCT_PHOTOS','PRODUCT_DIMENSIONS'].forEach(n=>{const T=db_(n);T.rows().filter(r=>ids.has(r.VariantID)).forEach(r=>{if(r.ProductID!==pid)T.update(r,{ProductID:pid});});});};
  rehome(existingIds,work.ProductID);
  const brand=db_('MASTER_BRANDS').byId(work.BrandID),prefix=normalizeName(brand.BrandName),tokens=cleanText(g.name).split(' ');let name=cleanText(g.name);
  for(let i=1;i<=tokens.length;i++)if(normalizeName(tokens.slice(0,i).join(' '))===prefix){name=tokens.slice(i).join(' ');break;}
  if(name.length<3||name.length>120)throw new AppError('Nama seri belum jelas.');
  P.update(work,{ProductName:properCase(name),NameKey:normalizeName(name),HasVariants:true,UpdatedBy:user.email,UpdatedAt:ts,Version:(work.Version||1)+1});
  existing.forEach(({item,v})=>{const attrs=orderAttributes(item.parsed.attrs,S.attribute_types);V.update(v,{SKU:'',VariantName:attrs.map(a=>a.value).join(' '),VariantAttributes:attrs,AttributeKey:attributeKey(attrs),IsDefault:false,NameOverride:'',NameOverrideReason:'',UpdatedAt:ts});writeAttributes_(v,attrs);});
  const newItems=g.items.filter(x=>!x.variantId),beforeIds=new Set(V.rows().map(v=>v.VariantID));
  if(newItems.length)productSave_(user,{productId:work.ProductID,version:work.Version,name:work.ProductName,brandId:work.BrandID,categoryId:work.CategoryID,baseUnit:work.BaseUnit,description:work.Description,dataSource:'COSEARA',acknowledgeSimilar:true,saveAsDraft:true,variants:newItems.map(x=>({attributes:x.parsed.attrs,baseUnit:work.BaseUnit,barcode:{mode:'gtin',code:x.gtin},imageUrl:(x.source.imageUrl||'').replace(/(\/web\/image\/[^/]+\/\d+\/image_512)\/[^?]*/,'$1')}))});
  const items=g.items.map(item=>{const v=item.variantId?V.byId(item.variantId):V.find(v=>!beforeIds.has(v.VariantID)&&cleanBarcode(v.GTIN)===cleanBarcode(item.gtin));if(!v||v.Status!=='DRAFT')throw new AppError('Varian baru tidak tersimpan sebagai Draft.');return {item,v};});
  const allIds=new Set(items.map(x=>x.v.VariantID));rehome(allIds,target.ProductID);items.forEach(({v})=>V.update(v,{SKU:''}));
  const owner=skuOwnerMap_(),shadeNumbers=items.map(x=>/^\d+$/.test(x.item.parsed.shade)?Number(x.item.parsed.shade):NaN),useShade=shadeNumbers.every(n=>n>0&&n<=items.length+3)&&new Set(shadeNumbers).size===items.length;let max=0;
  items.forEach(({item,v},i)=>{
    let sku;
    if(target.ProductID===work.ProductID){const seq=useShade?shadeNumbers[i]:i+1;sku=target.ProductCode+'-'+String(seq).padStart(CHILD_SEQ_DIGITS,'0');if(owner[sku.toUpperCase()])throw new AppError('SKU hasil penataan sudah digunakan: '+sku);max=Math.max(max,seq);}
    else sku=allocateChildSku_(target,owner);
    owner[sku.toUpperCase()]=v.VariantID;const targetBrand=db_('MASTER_BRANDS').byId(target.BrandID);V.update(v,{SKU:sku,ProductSKUName:buildSkuName(targetBrand.BrandName,target.ProductName,v.VariantAttributes,S.attribute_types),SortOrder:i+1,UpdatedAt:ts});
    const old=before[v.VariantID]||{productId:'',sku:'',gtin:'',name:''};if(!before[v.VariantID])recordLifecycle_(user,'variant',v.VariantID,target.ProductID,'','DRAFT','Variasi baru dari katalog Coseara pada seri yang sama');
    audit_(user.email,'catalog.variant_group','variant',v.VariantID,old,{productId:target.ProductID,sku:v.SKU,gtin:v.GTIN||'',name:variantDisplayName_(v)},{sourceId:item.source.id,source:item.source.url,reason:'Pengelompokan seri dan penomoran ulang Draft sebelum aktivasi'});
  });
  if(target.ProductID===work.ProductID){const C=db_('SYSTEM_COUNTERS'),counter=C.find(r=>r.CounterName==='child_no'&&r.ScopeID===target.ProductID);if(counter)C.update(counter,{Value:String(max+1),UpdatedAt:ts});else C.insert({CounterName:'child_no',ScopeID:target.ProductID,Value:String(max+1),UpdatedAt:ts});}
  P.update(target,{HasVariants:true,UpdatedBy:user.email,UpdatedAt:ts,Version:(target.Version||1)+1});
  oldParents.forEach(id=>{if(id===target.ProductID)return;const p=P.byId(id);if(V.find(v=>v.ProductID===id))throw new AppError('Parent lama masih memiliki barang.');lifecycleCheck_(p.Status,'ARCHIVED','Pengelompokan ke '+target.ProductCode,'Parent '+p.ProductCode);P.update(p,{Status:'ARCHIVED',Description:cleanText((p.Description||'')+' | Digabung ke '+target.ProductCode+' pada penataan Draft Coseara.').slice(0,1000),UpdatedBy:user.email,UpdatedAt:ts,Version:(p.Version||1)+1});recordLifecycle_(user,'product',p.ProductID,p.ProductID,'DRAFT','ARCHIVED','Digabung ke '+target.ProductCode);});
  return {parentId:target.ProductID,parentSku:target.ProductCode,name:target.ProductName,items:items.map(({item,v})=>({sourceId:item.source.id,variantId:v.VariantID,oldSku:before[v.VariantID]?.sku||'',sku:v.SKU,gtin:v.GTIN||'',attributes:v.VariantAttributes,newVariant:!before[v.VariantID]}))};
}
