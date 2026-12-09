/** Shade numbers are product identity; series 21 and old mixed-stock barcodes are never shade evidence. */
function skivaShopeeShade_(row) {
  const valid=new Set(SKIVA_21_COLOURS_.map(c=>c[0]));
  const numbers=text=>Array.from(new Set(Array.from(String(text||'').replace(/\b\d+(?:[.,]\d+)?\s*(?:pcs?|buah|unit|batang|pack|botol|tube|gr|gram|g|ml)\b/gi,' ').matchAll(/(?:^|\D)(\d{1,3})(?=$|\D)/g),m=>m[1])));
  const name=String(row.ListingName||''),variation=String(row.VariationName||'').trim();
  if(/\b(campur|mix|random|acak|assorted|bebas pilih|pilih sendiri)\b/i.test(name+' '+variation))return {reason:'Pilihan campur/acak belum menentukan satu warna tetap.'};
  if(/\b(?:seri|series)\s*(?!21\b)\d+/i.test(name))return {reason:'Judul menyebut seri lain; periksa dahulu.',outOfScope:true};
  const vn=numbers(variation),tn=numbers(name),vc=vn.filter(n=>valid.has(n)),tc=tn.filter(n=>valid.has(n));
  if(vc.length>1||(!vc.length&&vn.some(n=>n!=='21')))return {reason:'Nomor warna pada variasi belum unik atau tidak terdapat di kartu warna.'};
  if(vc.length===1){if(tc.length===1&&tc[0]!==vc[0])return {reason:'Nomor warna pada judul dan variasi bertentangan.'};return {number:vc[0],source:'variasi Shopee'};}
  if(tc.length!==1)return {reason:'Judul belum menyebut tepat satu nomor warna; seri 21 bukan warna.'};
  return {number:tc[0],source:'judul Shopee'};
}
function remapSkivaShopeeColours_(user,options) {
  options=options||{};
  const p=db_('MASTER_PRODUCTS').find(p=>p.ProductCode==='PRD000027'),brand=p&&db_('MASTER_BRANDS').byId(p.BrandID);
  if(!p||p.ProductName!=='Lipstick 21'||!brand||masterNameKey(brand.BrandName)!=='skiva')throw new AppError('Master seri Skiva Lipstick 21 belum siap.');
  const variants=db_('PRODUCT_VARIANTS').filter(v=>v.ProductID===p.ProductID&&v.Status===STATUS.ACTIVE&&v.SKU!=='PRD000027-001'),shades={};
  SKIVA_21_COLOURS_.forEach(([number,name])=>{const found=variants.filter(v=>v.VariantName===name+' '+number);if(found.length!==1)throw new AppError('SKU warna Skiva '+number+' belum unik/aktif.');shades[number]=found[0];});
  const all=db_('SHOPEE_LISTINGS').rows(),batch=db_('SHOPEE_BATCHES').rows().filter(b=>b.Status==='ready'&&b.StoreAccount==='Meirista').sort((a,b)=>String(b.CreatedAt).localeCompare(String(a.CreatedAt)))[0];
  if(!batch)throw new AppError('Template Shopee aktif belum tersedia.');
  const manifest=shopeeBatchManifest_(batch),source=new Map(manifest.rows.map(r=>[shopeeKey_(batch.StoreAccount,r.productId,r.variationId),r]));
  const scope=options.salesOnly?shopeeSalesScope_(all,all,true).rows:all;
  const scoped=scope.filter(r=>r.StoreAccount==='Meirista'&&source.has(shopeeKey_(r.StoreAccount,r.ExternalProductId,r.ExternalVariationId))&&/\bskiva\b/i.test(r.ListingName)&&/lipsti(?:c?k|k)/i.test(r.ListingName));
  const proposed=[],ambiguous=[],created=[],originals=new Map(scoped.map(r=>[r.ListingID,JSON.stringify([r.ExternalProductId,r.ExternalVariationId,r.ListingName,r.VariationName,r.ExternalParentSku,r.ExternalSku,r.ExternalGTIN,r.Price,r.Stock])])),mixedSku='PRD000027-001';
  scoped.forEach(r=>{
    if(r.ReviewStatus==='ignored')return;
    if(!shopeeSourceMatches_(source.get(shopeeKey_(r.StoreAccount,r.ExternalProductId,r.ExternalVariationId)),shopeeView_(r,{})))throw new AppError('Snapshot Skiva berbeda dari template terbaru; impor ulang dahulu.');
    const shade=skivaShopeeShade_(r),sale=shopeeMatchSale_({name:r.ListingName,variationName:r.VariationName});
    if(shade.outOfScope)return;
    if(!shade.number||sale.unclear||sale.type==='bundle'){
      const reason=shade.reason||'Jumlah atau komposisi paket belum pasti.';
      if(/campur|acak/i.test(reason)&&!String(r.VariationName||'').match(/\d/)){ambiguous.push({id:r.ListingID,reason,unchanged:true});return;}
      shopeeReview_(user,{id:r.ListingID,version:r.Version,action:'needs_review',note:'Perlu pemeriksaan Skiva Lipstick 21: '+reason+' SKU stok campur tidak dipakai untuk warna tertentu.',draft:{saleType:'unclear',components:[],targetSku:''}});ambiguous.push({id:r.ListingID,reason});return;
    }
    const variant=shades[shade.number],components=[{sku:variant.SKU,quantity:sale.quantity}],selection={saleType:sale.type,components};let resolved=shopeePackageResolve_(selection),target=resolved.target;
    if(resolved.blocked)throw new AppError(resolved.blocked);
    if(!target){const unit=shopeeTarget_(variant.SKU),name='['+sale.quantity+' Pcs] '+unit.name;const saved=bundleSave_(user,{type:'MULTIPACK',name:name.slice(0,120),components:[{variantId:variant.VariantID,quantity:sale.quantity}],barcode:{mode:'none'},description:'Paket warna '+shade.number+' Skiva Lipstick 21; dibuat saat analisis ulang Shopee, menunggu persetujuan pemetaan.'});delete db_('PRODUCT_VARIANTS')._shopeeCatalog;target=shopeeTarget_(saved.sku);created.push(target.sku);}
    if(target.sku===mixedSku||target.components.some(c=>c.sku===mixedSku))throw new AppError('Pemetaan warna Skiva tidak boleh memakai stok campur.');
    shopeeReview_(user,{id:r.ListingID,version:r.Version,action:'needs_review',note:'Usulan analisis ulang 98% · Nomor warna '+shade.number+' cocok tepat dengan master '+variant.VariantName+' melalui '+shade.source+'. Seri 21 bukan warna. '+sale.quantity+' barang per pembelian. SKU/barcode lama stok campur tidak digunakan untuk warna tertentu. Periksa sebelum menyetujui.',draft:{saleType:sale.type,components,targetSku:target.sku,targetSignature:target.signature}});
    proposed.push({id:r.ListingID,colour:shade.number,quantity:sale.quantity,sku:target.sku,componentSku:variant.SKU});
  });
  if(!proposed.length||!proposed.some(r=>r.colour==='500'))throw new AppError('Tidak ada usulan Skiva yang mencakup warna 500; pembaruan tidak diterapkan.');
  proposed.forEach(item=>{const r=db_('SHOPEE_LISTINGS').byId(item.id);if(r.ReviewStatus!=='needs_review'||r.TargetSku!==item.sku||r.ReviewedTargetSignature||r.ExpectedComponents.some(c=>c.sku===mixedSku))throw new AppError('Verifikasi usulan warna Skiva gagal.');});
  scoped.forEach(r=>{if(originals.get(r.ListingID)!==JSON.stringify([r.ExternalProductId,r.ExternalVariationId,r.ListingName,r.VariationName,r.ExternalParentSku,r.ExternalSku,r.ExternalGTIN,r.Price,r.Stock]))throw new AppError('Snapshot sumber Skiva berubah; analisis dibatalkan.');});
  const report={verified:true,scope:options.salesOnly?'sales_profile':'latest_template_skiva',proposed:proposed.length,single:proposed.filter(x=>x.quantity===1).length,multipack:proposed.filter(x=>x.quantity>1).length,packagesCreated:created.length,ambiguous:ambiguous.length,includes500:true,mixedStockUsed:false};
  audit_(user.email,'shopee.skivaColourProposals','shopee_listing','',null,report,{proposed,ambiguous,packagesCreated:created,batchId:batch.BatchID,policy:'Perlu diverifikasi saja; tidak ada persetujuan otomatis atau penghapusan riwayat.'});return report;
}
