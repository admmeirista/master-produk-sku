/** One-time, reversible catalogue cleanup explicitly requested on 11 Dec 2026. */
const SHOPEE_UNLINKED_REASON_='Tidak memiliki padanan Shopee (penataan katalog 2026-12-11)';
function shopeeCatalogUsage_(){
  const variants=db_('PRODUCT_VARIANTS').rows(),products=db_('MASTER_PRODUCTS').rows(),bundles=db_('BUNDLE_MASTERS').rows(),listings=db_('SHOPEE_LISTINGS').rows(),bySku={},byBarcode={},parents={},kept=new Set(),holds=new Set();
  if(!listings.length)throw new AppError('Data Shopee belum tersedia; tidak ada status master yang diubah.');
  const addBarcode=(code,sku)=>{code=String(code||'').trim();if(code&&sku)(byBarcode[code]||(byBarcode[code]=new Set())).add(sku);};
  variants.filter(v=>v.Status!==STATUS.DELETED).forEach(v=>{if(v.SKU)bySku[v.SKU]={variant:v};addBarcode(v.GTIN,v.SKU);addBarcode(v.InternalBarcode,v.SKU);(parents[v.ProductID]||(parents[v.ProductID]=[])).push(v);});
  bundles.filter(b=>b.Status!==STATUS.DELETED).forEach(b=>{if(b.BundleSKU)bySku[b.BundleSKU]={bundle:b};});
  const byVariant=indexBy_(variants,'VariantID'),byBundle=indexBy_(bundles,'BundleID'),byConversion=indexBy_(db_('UNIT_CONVERSIONS').rows(),'ConversionID');
  const keep=sku=>{sku=String(sku||'').trim().toUpperCase();if(bySku[sku]){kept.add(sku);return true;}return false;};
  const barcode=code=>{const candidates=byBarcode[String(code||'').trim()];if(candidates)candidates.forEach(sku=>{keep(sku);if(candidates.size>1)holds.add(sku);});return !!candidates;};
  db_('VARIANT_BARCODES').rows().filter(b=>b.Status==='ACTIVE').forEach(b=>{const v=byVariant[b.VariantID],pack=byBundle[b.BundleID],conversion=byConversion[b.ConversionID];addBarcode(b.Code,pack?pack.BundleSKU:v?v.SKU:conversion&&byVariant[conversion.VariantID]?byVariant[conversion.VariantID].SKU:'');});
  const parentCodes=indexBy_(products,'ProductCode');
  listings.filter(r=>r.ReviewStatus!=='ignored').forEach(r=>{
    const target=keep(r.TargetSku),seller=keep(r.ExternalSku),parent=keep(r.ExternalParentSku),gtin=barcode(r.ExternalGTIN);
    (Array.isArray(r.ExpectedComponents)?r.ExpectedComponents:[]).forEach(c=>keep(c.sku));
    [r.ExternalSku,r.ExternalParentSku].forEach(value=>{Array.from(String(value||'').matchAll(/(?:^|[^0-9])(\d{8,14})(?=$|[^0-9])/g),m=>m[1]).forEach(barcode);});
    // A parent-only legacy listing cannot identify its colour/size yet: retain candidates for review.
    if(!target&&!seller&&!parent&&!gtin){const p=parentCodes[String(r.ExternalParentSku||'').trim()];if(p)(parents[p.ProductID]||[]).forEach(v=>{keep(v.SKU);holds.add(v.SKU);});}
  });
  db_('EXTERNAL_SKU_MAPPINGS').rows().filter(m=>m.System==='shopee'&&m.IsActive).forEach(m=>{keep(m.InternalSku);if(byVariant[m.VariantID])keep(byVariant[m.VariantID].SKU);if(byBundle[m.BundleID])keep(byBundle[m.BundleID].BundleSKU);const conversion=byConversion[m.ConversionID];if(conversion&&byVariant[conversion.VariantID])keep(byVariant[conversion.VariantID].SKU);});
  // Workspace proposals can exist only on screen until the user approves; retain those too.
  shopeeWorkspace_({}).rows.filter(r=>r.status!=='ignored').forEach(r=>{
    if(keep(r.targetSku)&&r.status!=='approved')holds.add(r.targetSku);
    if(r.match&&r.match.proposed){if(keep(r.match.candidateSku))holds.add(r.match.candidateSku);(r.match.components||[]).forEach(c=>{if(keep(c.sku))holds.add(c.sku);});}
    (r.expectedComponents||[]).forEach(c=>keep(c.sku));
  });
  const componentIds=new Set();db_('BUNDLE_COMPONENTS').rows().filter(c=>c.Status===STATUS.ACTIVE&&byBundle[c.BundleID]&&kept.has(byBundle[c.BundleID].BundleSKU)).forEach(c=>{const v=byVariant[c.VariantID];if(v){keep(v.SKU);componentIds.add(v.VariantID);}});
  if(!kept.size)throw new AppError('Belum ada padanan Shopee yang dapat dipastikan; penonaktifan dibatalkan.');
  return {variants,products,bundles,listings,kept,holds,componentIds};
}
function deactivateUnlinkedShopeeCatalog_(user){
  const usage=shopeeCatalogUsage_(),P=db_('MASTER_PRODUCTS'),V=db_('PRODUCT_VARIANTS'),B=db_('BUNDLE_MASTERS'),ts=now_(),touched=new Set(),changed={variants:0,packages:0,products:0};
  const protectedActive=usage.variants.filter(v=>v.Status===STATUS.ACTIVE&&usage.kept.has(v.SKU)).map(v=>v.VariantID),protectedPackages=usage.bundles.filter(b=>b.Status===STATUS.ACTIVE&&usage.kept.has(b.BundleSKU)).map(b=>b.BundleID);
  const approvals=shopeeSignature_(usage.listings.filter(r=>r.ReviewStatus==='approved'));
  // These three tables are staged together, then written as spans under the same lock/journal.
  [P,V,B].forEach(t=>t._bulkUpdates=true);
  usage.bundles.filter(b=>b.Status===STATUS.ACTIVE&&!usage.kept.has(b.BundleSKU)).forEach(b=>{
    lifecycleCheck_(b.Status,STATUS.INACTIVE,SHOPEE_UNLINKED_REASON_,b.BundleSKU);B.update(b,{Status:STATUS.INACTIVE,UpdatedBy:user.email,UpdatedAt:ts,Version:(b.Version||1)+1});
    recordLifecycle_(user,'bundle',b.BundleID,'',STATUS.ACTIVE,STATUS.INACTIVE,SHOPEE_UNLINKED_REASON_);audit_(user.email,'bundle.status','bundle',b.BundleID,{status:STATUS.ACTIVE},{status:STATUS.INACTIVE,sku:b.BundleSKU},{reason:SHOPEE_UNLINKED_REASON_});changed.packages++;
  });
  usage.variants.filter(v=>v.Status===STATUS.ACTIVE&&!usage.kept.has(v.SKU)).forEach(v=>{
    lifecycleCheck_(v.Status,STATUS.INACTIVE,SHOPEE_UNLINKED_REASON_,v.SKU);V.update(v,{Status:STATUS.INACTIVE,UpdatedAt:ts});touched.add(v.ProductID);
    recordLifecycle_(user,'variant',v.VariantID,v.ProductID,STATUS.ACTIVE,STATUS.INACTIVE,SHOPEE_UNLINKED_REASON_);audit_(user.email,'variant.status','variant',v.VariantID,{status:STATUS.ACTIVE},{status:STATUS.INACTIVE,sku:v.SKU},{reason:SHOPEE_UNLINKED_REASON_,productId:v.ProductID});changed.variants++;
  });
  const liveParents=new Set(usage.variants.filter(v=>v.Status===STATUS.ACTIVE).map(v=>v.ProductID));
  usage.products.forEach(p=>{
    const deactivate=p.Status===STATUS.ACTIVE&&!liveParents.has(p.ProductID);
    if(deactivate){lifecycleCheck_(p.Status,STATUS.INACTIVE,SHOPEE_UNLINKED_REASON_,p.ProductCode);recordLifecycle_(user,'product',p.ProductID,p.ProductID,STATUS.ACTIVE,STATUS.INACTIVE,SHOPEE_UNLINKED_REASON_);audit_(user.email,'product.status','product',p.ProductID,{status:STATUS.ACTIVE},{status:STATUS.INACTIVE},{reason:SHOPEE_UNLINKED_REASON_});changed.products++;}
    if(deactivate||touched.has(p.ProductID))P.update(p,{Status:deactivate?STATUS.INACTIVE:p.Status,UpdatedBy:user.email,UpdatedAt:ts,Version:(p.Version||1)+1});
  });
  if(protectedActive.some(id=>V.byId(id).Status!==STATUS.ACTIVE)||protectedPackages.some(id=>B.byId(id).Status!==STATUS.ACTIVE)||usage.products.some(p=>p.Status===STATUS.ACTIVE&&!liveParents.has(p.ProductID))||usage.variants.some(v=>v.Status===STATUS.ACTIVE&&!usage.kept.has(v.SKU))||usage.bundles.some(b=>b.Status===STATUS.ACTIVE&&!usage.kept.has(b.BundleSKU))||shopeeSignature_(usage.listings.filter(r=>r.ReviewStatus==='approved'))!==approvals)throw new AppError('Verifikasi penataan status tidak sesuai; perubahan dibatalkan.');
  delete V._shopeeCatalog;
  const report={verified:true,changed,retained:{variants:protectedActive.length,packages:protectedPackages.length,components:usage.componentIds.size,ambiguousCandidates:usage.holds.size},listings:usage.listings.length,policy:'Seluruh Shopee tanpa filter omzet; padanan/kandidat/komponen dipertahankan. Hanya ACTIVE menjadi INACTIVE. Identitas, barcode, BOM dan persetujuan tidak berubah.'};
  audit_(user.email,'catalog.shopeeDeactivateUnlinked','catalog','20261211',null,report,{reason:SHOPEE_UNLINKED_REASON_});return report;
}
/** Restore only entities deactivated by this cleanup, never an independent manual decision. */
function shopeeCleanupInactiveIds_(){
  const latest={};db_('PRODUCT_LIFECYCLE_HISTORY').rows().forEach(h=>latest[h.EntityType+':'+h.EntityID]=h);
  return new Set(Object.keys(latest).filter(k=>latest[k].ToStatus===STATUS.INACTIVE&&latest[k].Reason===SHOPEE_UNLINKED_REASON_));
}
function restoreShopeeCleanupComponents_(user,variants,reason,parentBeingActivated){
  const owned=shopeeCleanupInactiveIds_(),P=db_('MASTER_PRODUCTS'),V=db_('PRODUCT_VARIANTS'),ts=now_(),touched=new Set();
  variants.forEach(v=>{
    const p=P.byId(v.ProductID);if(!p||![STATUS.ACTIVE,STATUS.INACTIVE].includes(p.Status))return;
    if(v.Status!==STATUS.INACTIVE||!owned.has('variant:'+v.VariantID))return;
    if(p.Status===STATUS.INACTIVE&&!owned.has('product:'+p.ProductID))return;
    V.update(v,{Status:STATUS.ACTIVE,UpdatedAt:ts});recordLifecycle_(user,'variant',v.VariantID,v.ProductID,STATUS.INACTIVE,STATUS.ACTIVE,reason);audit_(user.email,'variant.status','variant',v.VariantID,{status:STATUS.INACTIVE},{status:STATUS.ACTIVE,sku:v.SKU},{reason});touched.add(p.ProductID);
  });
  touched.forEach(id=>{if(id===parentBeingActivated)return;const p=P.byId(id),from=p.Status;P.update(p,{Status:STATUS.ACTIVE,UpdatedBy:user.email,UpdatedAt:ts,Version:(p.Version||1)+1});if(from!==STATUS.ACTIVE){recordLifecycle_(user,'product',id,id,from,STATUS.ACTIVE,reason);audit_(user.email,'product.status','product',id,{status:from},{status:STATUS.ACTIVE},{reason});}});
}
