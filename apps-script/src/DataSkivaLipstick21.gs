/** User-confirmed correction, 9 Dec 2026: 21 is the series; existing 001 is mixed stock. */
const SKIVA_21_COLOURS_ = [
  ['400','Red'],['37','Red'],['12','Sweet Red'],['34','Red Pearl'],['7','Bright Red'],['35','Warm Red'],
  ['26','Red Ruby'],['900','Red Chilli'],['70','Hot Red'],['48','Deep Red'],['700','Deep Red'],['59','Red Maroon'],
  ['4','Pink Shine'],['44','Red Pink'],['2','Red Pink'],['17','Bright Pink'],['23','Pink'],['16','Pink Pearl'],
  ['15','Pink'],['8','Light Pink'],['575','Rose Pink'],['10','Rose Pearl'],['29','Orange'],['600','Bright Orange'],
  ['64','Black'],['50','Red Brown'],['57','Brown'],['272','Light Brown'],['63','Purple'],
  ['500','Jupon'],['300','Jupon'],['6','Jupon']
];
function updateSkivaLipstick21_(user) {
  const p=db_('MASTER_PRODUCTS').find(r=>r.ProductCode==='PRD000027'),brand=p&&db_('MASTER_BRANDS').byId(p.BrandID);
  if(!p||!brand||masterNameKey(brand.BrandName)!=='skiva'||p.Status!==STATUS.ACTIVE)throw new AppError('Pembaruan Skiva dihentikan: parent PRD000027 aktif dengan brand Skiva belum dapat dipastikan.');
  const other=db_('MASTER_PRODUCTS').find(r=>r.ProductID!==p.ProductID&&r.BrandID===p.BrandID&&r.Status===STATUS.ACTIVE&&/^lipstick\s+(?:no\.?\s*)?21$/i.test(String(r.ProductName||'').trim()));
  if(other)throw new AppError('Seri Skiva Lipstick 21 juga ditemukan pada '+other.ProductCode+'. Periksa parent ganda sebelum menambahkan warna.');
  const existing=db_('PRODUCT_VARIANTS').filter(v=>v.ProductID===p.ProductID),mixed=existing.find(v=>v.SKU==='PRD000027-001');
  if(!mixed||mixed.Status!==STATUS.ACTIVE)throw new AppError('Pembaruan Skiva dihentikan: SKU stok campur PRD000027-001 belum dapat dipastikan.');
  const identity={id:mixed.VariantID,sku:mixed.SKU,gtin:mixed.GTIN||'',internal:mixed.InternalBarcode||''},used=new Set([mixed.VariantID]);
  const barcodeOf=v=>v.GTIN?{mode:'gtin',code:v.GTIN}:v.InternalBarcode?{mode:'internal',code:v.InternalBarcode}:{mode:'none'};
  const variants=[{id:mixed.VariantID,attributes:[{name:'Warna',value:'Campur'}],barcode:barcodeOf(mixed),nameOverride:'Skiva Lipstick 21',nameOverrideReason:'Konfirmasi pengguna 9 Desember 2026: 21 adalah seri, SKU lama stok campur.'}];
  let added=0;
  function shade(v){const a=(Array.isArray(v.VariantAttributes)?v.VariantAttributes:[]).filter(a=>/^(warna|shade)$/i.test(a.name||''));return a.length?a.map(a=>a.value).join(' '):v.VariantName||'';}
  SKIVA_21_COLOURS_.forEach(([number,name])=>{
    const matches=existing.filter(v=>v!==mixed&&new RegExp('(?:^|\\D)'+number+'(?:\\D|$)').test(shade(v)));
    if(matches.length>1)throw new AppError('Warna Skiva '+number+' sudah memiliki beberapa SKU; periksa duplikat sebelum menambahkan.');
    const found=matches[0];if(found&&found.Status!==STATUS.ACTIVE)throw new AppError('Warna Skiva '+number+' sudah ada pada '+found.SKU+' tetapi tidak aktif; periksa sebelum menambahkan.');
    if(found&&used.has(found.VariantID))throw new AppError('Satu SKU Skiva terdeteksi untuk beberapa nomor warna; periksa atributnya.');
    if(found)used.add(found.VariantID);else added++;
    const input={attributes:[{name:'Warna',value:name+' '+number}],nameOverride:'',barcode:found?barcodeOf(found):{mode:'none'}};if(found)input.id=found.VariantID;variants.push(input);
  });
  productSave_(user,{productId:p.ProductID,version:p.Version,name:'Lipstick 21',brandId:p.BrandID,categoryId:p.CategoryID,baseUnit:p.BaseUnit,variants,acknowledgeSimilar:true});
  const saved=db_('PRODUCT_VARIANTS').filter(v=>v.ProductID===p.ProductID),old=saved.find(v=>v.VariantID===identity.id);
  if(!old||old.SKU!==identity.sku||(old.GTIN||'')!==identity.gtin||(old.InternalBarcode||'')!==identity.internal||old.VariantName!=='Campur')throw new AppError('Verifikasi SKU stok campur gagal; seluruh pembaruan dibatalkan.');
  SKIVA_21_COLOURS_.forEach(([number,name])=>{const matches=saved.filter(v=>v.Status===STATUS.ACTIVE&&v.VariantName===name+' '+number);if(matches.length!==1||!matches[0].SKU)throw new AppError('Verifikasi warna Skiva '+number+' gagal; pembaruan dibatalkan.');});
  if(p.ProductName!=='Lipstick 21')throw new AppError('Verifikasi nama seri Skiva gagal.');
  const report={verified:true,parentSku:p.ProductCode,name:'Skiva Lipstick 21',colourVariants:32,created:added,reused:32-added,mixedSku:old.SKU,totalVariants:saved.length};
  audit_(user.email,'product.skivaSeries21','product',p.ProductID,null,report,{source:'Gambar kartu warna dari pengguna; stok campur dikonfirmasi; GTIN warna baru tidak dikarang.'});
  return report;
}
