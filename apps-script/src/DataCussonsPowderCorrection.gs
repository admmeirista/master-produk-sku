/** Authoritative barcode/size pairs supplied by the user on 9 Dec 2026. */
const CUSSONS_POWDER_CORRECTIONS_ = [
  ['8998103018478','Mild & Gentle',35],['8998103018461','Soft & Smooth',35],['8998103018485','Fresh & Nourish',35],
  ['88820309','Mild & Gentle',100],['8998103000589','Soft & Smooth',100],['8998103011813','Fresh & Nourish',100],
  ['8998103018508','Mild & Gentle',75],['8998103018492','Soft & Smooth',75],['8998103018515','Fresh & Nourish',75],
  ['8888103201218','Mild & Gentle',200],['8998103000602','Soft & Smooth',200],['8998103012247','Fresh & Nourish',200],
  ['8888103201317','Mild & Gentle',350],['8998103000688','Soft & Smooth',350],['8998103012308','Fresh & Nourish',350]
];
function correctCussonsPowderMaster_(user) {
  const P=db_('MASTER_PRODUCTS'),V=db_('PRODUCT_VARIANTS'),B=db_('VARIANT_BARCODES'),products=P.rows(),variants=V.rows(),barcodes=B.rows(),plans=[],groups={};
  CUSSONS_POWDER_CORRECTIONS_.forEach(([gtin,type,grams])=>{
    const owners=variants.filter(v=>String(v.GTIN||'')===gtin&&![STATUS.DELETED,STATUS.ARCHIVED].includes(v.Status));
    if(owners.length!==1)throw new AppError('Barcode '+gtin+' belum memiliki satu SKU yang pasti; koreksi dihentikan agar tidak memindahkan identitas barang.');
    const v=owners[0],p=P.byId(v.ProductID),brand=p&&db_('MASTER_BRANDS').byId(p.BrandID);
    if(!p||!brand||masterNameKey(brand.BrandName)!=='cussons'||masterNameKey(p.ProductName)!=='babypowder')throw new AppError('Pemilik barcode '+gtin+' bukan seri Cussons Baby Powder yang diharapkan.');
    const active=barcodes.filter(b=>String(b.Code)===gtin&&b.Status==='ACTIVE');
    if(active.length!==1||active[0].VariantID!==v.VariantID||active[0].ConversionID||active[0].BundleID||active[0].BarcodeType!=='GTIN')throw new AppError('Registrasi barcode '+gtin+' bertentangan dengan SKU barang; periksa sebelum mengoreksi.');
    const attributes=(Array.isArray(v.VariantAttributes)?v.VariantAttributes:[]).filter(a=>!['tipe','berat isi'].includes(normalizeName(a.name))).concat([{name:'Tipe',value:type},{name:'Berat Isi',value:grams+' gr'}]);
    const expected='Cussons Baby Powder '+type+' '+grams+' gr',plan={gtin,type,grams,id:v.VariantID,sku:v.SKU,productId:p.ProductID,barcodeId:active[0].BarcodeID,internal:v.InternalBarcode||'',oldName:variantDisplayName_(v),expected,attributes,oldAttributes:JSON.stringify(v.VariantAttributes),oldStatus:v.Status};plans.push(plan);(groups[p.ProductID]=groups[p.ProductID]||[]).push(plan);
  });
  const affectedIds=new Set(plans.map(x=>x.id)),comps=db_('BUNDLE_COMPONENTS').filter(c=>c.Status===STATUS.ACTIVE&&affectedIds.has(c.VariantID)),bundleIds=new Set(comps.map(c=>c.BundleID)),bundles=db_('BUNDLE_MASTERS').filter(b=>bundleIds.has(b.BundleID)),affectedSkus=new Set(plans.map(x=>x.sku).concat(bundles.map(b=>b.BundleSKU))),beforeCount=V.rows().length;
  let changed=0;
  Object.keys(groups).forEach(id=>{
    const p=P.byId(id),items=groups[id];if(!items.some(x=>x.oldName!==x.expected||x.oldAttributes!==JSON.stringify(x.attributes)))return;
    productSave_(user,{productId:id,version:p.Version,name:p.ProductName,brandId:p.BrandID,categoryId:p.CategoryID,baseUnit:p.BaseUnit,acknowledgeSimilar:true,variants:items.map(x=>({id:x.id,attributes:x.attributes,nameOverride:x.expected,nameOverrideReason:'Koreksi nama dan ukuran sesuai tabel barcode pengguna 9 Desember 2026.',barcode:{mode:'gtin',code:x.gtin}}))});
    changed+=items.filter(x=>x.oldName!==x.expected).length;
  });
  if(V.rows().length!==beforeCount)throw new AppError('Koreksi Cussons tidak boleh menambah atau menghapus SKU.');
  plans.forEach(x=>{const v=V.byId(x.id),bc=B.byId(x.barcodeId);if(!v||v.SKU!==x.sku||String(v.GTIN)!==x.gtin||(v.InternalBarcode||'')!==x.internal||v.Status!==x.oldStatus||variantDisplayName_(v)!==x.expected||!v.VariantAttributes.some(a=>normalizeName(a.name)==='berat isi'&&a.value===x.grams+' gr')||bc.Code!==x.gtin||bc.VariantID!==x.id||bc.Status!=='ACTIVE')throw new AppError('Verifikasi pasangan '+x.gtin+' gagal; koreksi dibatalkan.');
    const note='Koreksi master 2026-12-09: '+x.expected+'; acuan tabel pengguna.';if(!String(bc.Notes||'').includes(note)){const before=bc.Notes||'';B.update(bc,{Notes:(before?before+' | ':'')+note});audit_(user.email,'barcode.labelCorrection','barcode',bc.BarcodeID,{code:bc.Code,note:before},{code:bc.Code,note:bc.Notes},{variantId:v.VariantID,sku:v.SKU});}
  });
  // Correct generated package labels only when the old complete item name is present.
  // Scan the original text once so a 30->100 replacement cannot cascade into 100->350.
  const byId=indexBy_(plans,'id'),components=db_('BUNDLE_COMPONENTS').filter(c=>c.Status===STATUS.ACTIVE),packageLabels=[],packageLabelConflicts=[];
  const weight=b=>Math.max(0,...components.filter(c=>c.BundleID===b.BundleID&&byId[c.VariantID]).map(c=>Number((byId[c.VariantID].oldName.match(/(\d+)\s*gr\b/)||[])[1])||0));
  bundles.slice().sort((a,b)=>weight(b)-weight(a)).forEach(b=>{
    if(!['MULTIPACK','MIXED'].includes(b.BundleType)||[STATUS.ARCHIVED,STATUS.DELETED].includes(b.Status))return;
    const lines=components.filter(c=>c.BundleID===b.BundleID).sort((a,b)=>a.SortOrder-b.SortOrder),names={};lines.forEach(c=>{const x=byId[c.VariantID];if(x&&x.oldName!==x.expected)names[x.oldName]=x.expected;});
    const keys=Object.keys(names).sort((a,b)=>b.length-a.length),text=String(b.BundleName||'');let name='',i=0;while(i<text.length){const hit=keys.find(k=>text.startsWith(k,i));if(hit){name+=names[hit];i+=hit.length;}else name+=text[i++];}
    if(name===text||name.length>120)return;
    if(db_('BUNDLE_MASTERS').find(other=>other.BundleID!==b.BundleID&&other.Status!==STATUS.ARCHIVED&&other.NameKey===masterNameKey(name))){packageLabelConflicts.push(b.BundleSKU);return;}
    const bc=barcodes.find(bc=>bc.BundleID===b.BundleID&&bc.Status==='ACTIVE'),barcode=bc?{mode:bc.BarcodeType==='GTIN'?'gtin':'internal',code:bc.Code}:{mode:'none'};
    bundleSave_(user,{id:b.BundleID,version:b.Version,type:b.BundleType,name,stockMode:b.StockMode,description:b.Description||'',components:lines.map(c=>({variantId:c.VariantID,quantity:c.Quantity})),barcode});packageLabels.push({sku:b.BundleSKU,before:text,after:name});
  });
  delete V._shopeeCatalog;
  const catalog=shopeeCatalog_(Array.from(affectedSkus)),needsReview=db_('SHOPEE_LISTINGS').filter(r=>r.ReviewStatus==='approved'&&affectedSkus.has(r.TargetSku)&&catalog[r.TargetSku]&&r.ReviewedTargetSignature!==catalog[r.TargetSku].signature);
  const report={verified:true,checked:15,corrected:changed,newSkus:0,barcodeNumbersChanged:0,relatedPackages:bundles.length,packageLabelsCorrected:packageLabels.length,packageLabelsToReview:packageLabelConflicts,approvedMappingsToRecheck:needsReview.length,example:{sku:V.byId(plans.find(x=>x.gtin==='88820309').id).SKU,gtin:'88820309',name:'Cussons Baby Powder Mild & Gentle 100 gr'}};
  audit_(user.email,'product.cussonsPowderIdentityCorrection','product','',null,report,{source:'Tabel barcode Cussons dari pengguna 2026-12-09',changes:plans.map(x=>({sku:x.sku,gtin:x.gtin,before:x.oldName,after:x.expected})),packageLabels,relatedPackages:bundles.map(b=>b.BundleSKU),mappingsToReview:needsReview.map(r=>r.ListingID),policy:'Identitas SKU, barcode, riwayat, komposisi paket, dan persetujuan tidak dipindahkan atau disetujui otomatis.'});return report;
}
