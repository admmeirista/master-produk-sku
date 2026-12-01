/** Indeks ringan khusus SKU barang: tanpa BOM, konversi, dimensi atau mapping kanal. */
function skuPickerIndex_(){
  const version=dataVersion_(),key='sp2:'+version,hit=cacheGetBig_(key);if(hit)return hit;
  const P=indexBy_(db_('MASTER_PRODUCTS').rows(),'ProductID'),B=indexBy_(db_('MASTER_BRANDS').rows(),'BrandID');
  const rows=db_('PRODUCT_VARIANTS').rows().filter(v=>v.Status===STATUS.ACTIVE&&v.SKU&&P[v.ProductID]&&P[v.ProductID].Status===STATUS.ACTIVE).map(v=>{
    const p=P[v.ProductID],b=B[p.BrandID]||{};
    return {sku:v.SKU,kind:'variant',displayName:variantDisplayName_(v)||cleanText((b.BrandName||'')+' '+p.ProductName+' '+(v.IsDefault?'':v.VariantName)),productName:p.ProductName,variationName:v.IsDefault?'':v.VariantName||'',parentSku:p.ProductCode,barcode:v.GTIN||v.InternalBarcode||'',gtin:v.GTIN||'',internalBarcode:v.InternalBarcode||'',variantId:v.VariantID,productId:p.ProductID,brandId:p.BrandID,brandName:b.BrandName||'',baseUnit:v.BaseUnit||p.BaseUnit};
  }).sort((a,b)=>String(a.brandName+' '+a.displayName).localeCompare(String(b.brandName+' '+b.displayName),'id'));
  const result={version,rows};cachePutBig_(key,result);return result;
}
/** Pilihan paket jual tetap terpisah dari komponen barang: MP/BD tidak boleh menjadi komponen bersarang. */
function skuPackagePickerIndex_(){
  const version=dataVersion_(),key='skp1:'+version,hit=cacheGetBig_(key);if(hit)return hit;
  const catalog=shopeeCatalog_(undefined,true),rows=Object.values(catalog).filter(t=>t.active&&['multipack','bundle'].includes(t.kind)&&t.bundleType!=='REQUEST_MIX').map(t=>({sku:t.sku,kind:t.kind,saleType:t.kind,displayName:t.name,barcode:t.gtin||t.internalBarcode||'',gtin:t.gtin||'',internalBarcode:t.internalBarcode||'',searchText:t.components.map(c=>c.sku+' '+c.name).join(' '),quantity:t.components.reduce((n,c)=>n+Number(c.quantity),0),target:t})).sort((a,b)=>a.displayName.localeCompare(b.displayName,'id'));
  const result={version,rows};cachePutBig_(key,result);return result;
}
