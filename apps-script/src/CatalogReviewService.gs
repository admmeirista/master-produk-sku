/** Pemeriksaan katalog eksternal: menautkan dan mengaktifkan SKU yang cocok, tanpa mengalokasikan kode baru. */
/** Ringkasan pemeriksaan murni baca. Tidak memanggil aktivasi atau mengubah status apa pun. */
function catalogReviewAudit_() {
  const variants=db_('PRODUCT_VARIANTS'),products=db_('MASTER_PRODUCTS'),context={variants,products,brands:db_('MASTER_BRANDS')},counts={REVIEW:0,MATCHED:0,NO_PHOTO:0,CONFIRMED:0,IGNORED:0},seen={},activeIds={},matched={entries:0,skuCount:0,active:0,draft:0,unavailable:0,unresolvedEntries:0},issues=[];
  db_('CATALOG_REVIEWS').rows().forEach(r=>{
    const status=r.ReviewKind==='GROUPING'&&r.Status!=='IGNORED'?'REVIEW':r.Status;counts[status]=(counts[status]||0)+1;
    if(status!=='MATCHED')return;matched.entries++;
    const t=r.TargetVariantID&&catalogReviewTarget_(r.TargetVariantID,context);
    if(!t||catalogIdentityConflicts_(r.SourceName,t.name,t.attributes).length){matched.unresolvedEntries++;issues.push({name:r.SourceName,sku:t?t.sku:'',reason:'Pasangan SKU perlu diperiksa kembali'});return;}
    if(seen[t.id])return;seen[t.id]=true;matched.skuCount++;
    if(t.status==='ACTIVE'&&t.parentStatus==='ACTIVE'){matched.active++;activeIds[t.id]=true;}
    else if(t.usable&&(t.status==='DRAFT'||t.parentStatus==='DRAFT')){matched.draft++;issues.push({name:r.SourceName,sku:t.sku,reason:'SKU '+t.status+' / parent '+t.parentStatus});}
    else {matched.unavailable++;issues.push({name:r.SourceName,sku:t.sku,reason:'SKU '+t.status+' / parent '+t.parentStatus});}
  });
  const activated={};db_('PRODUCT_LIFECYCLE_HISTORY').rows().forEach(h=>{if(h.EntityType==='variant'&&h.FromStatus==='DRAFT'&&h.ToStatus==='ACTIVE'&&activeIds[h.EntityID]&&String(h.Reason||'').indexOf('Kecocokan katalog disetujui')===0)activated[h.EntityID]=true;});
  return {checkedAt:now_(),dataVersion:dataVersion_(),counts,matched,activatedByCatalog:Object.keys(activated).length,issues,masterActive:variants.rows().filter(v=>v.Status==='ACTIVE'&&(products.byId(v.ProductID)||{}).Status==='ACTIVE').length};
}
function catalogReviewActivateTarget_(user, id) {
  const V=db_('PRODUCT_VARIANTS'),P=db_('MASTER_PRODUCTS'),v=V.byId(id),p=v&&P.byId(v.ProductID);
  if(!v||!p||['ACTIVE','DRAFT'].indexOf(v.Status)<0||['ACTIVE','DRAFT'].indexOf(p.Status)<0)throw new AppError('SKU atau parent tidak tersedia untuk diaktifkan.');
  const ts=now_(),reason='Kecocokan katalog disetujui; diaktifkan ke master SKU';let changed=false;
  if(v.Status==='DRAFT'){
    lifecycleCheck_(v.Status,'ACTIVE',reason,'SKU '+v.SKU);
    V.update(v,{Status:'ACTIVE',UpdatedAt:ts});recordLifecycle_(user,'variant',v.VariantID,p.ProductID,'DRAFT','ACTIVE',reason);
    audit_(user.email,'variant.status','variant',v.VariantID,{status:'DRAFT'},{status:'ACTIVE',sku:v.SKU},{productId:p.ProductID,reason});changed=true;
  }
  if(p.Status==='DRAFT'||changed){
    const from=p.Status;if(from==='DRAFT')lifecycleCheck_(from,'ACTIVE',reason,'Produk '+p.ProductName);
    P.update(p,{Status:'ACTIVE',UpdatedBy:user.email,UpdatedAt:ts,Version:(Number(p.Version)||1)+1});
    if(from==='DRAFT'){recordLifecycle_(user,'product',p.ProductID,p.ProductID,from,'ACTIVE',reason);audit_(user.email,'product.status','product',p.ProductID,{status:from},{status:'ACTIVE'},{reason});}
  }
  return changed;
}
/** Aktivasi bertahap untuk pasangan pasti. Draft saudara yang belum cocok tidak ikut diaktifkan. */
function catalogReviewActivateMatched_(user, input) {
  const limit=Math.min(100,Math.max(1,Number(input&&input.limit)||100)),sources=indexBy_(db_('CATALOG_SOURCES').rows(),'SourceProductID'),seen={},pending=[],blocked=[];
  db_('CATALOG_REVIEWS').rows().forEach(r=>{
    if(['MATCHED','CONFIRMED'].indexOf(r.Status)<0||r.ReviewKind==='GROUPING')return;
    const t=r.TargetVariantID&&catalogReviewTarget_(r.TargetVariantID);if(!t||!t.usable)return;
    if(t.status==='ACTIVE'&&t.parentStatus==='ACTIVE')return;
    const source=sources[r.SourceProductID],key=s=>cleanBarcode(s).padStart(14,'0');
    // Kode katalog 99x bukan GTIN pabrik. Identitas sumber yang sudah tersimpan tetap sah; GTIN master tidak diisi kode tersebut.
    const sourceIdentityOnly=!t.gtin&&r.SourceGTIN&&!validateManufacturerGtin(r.SourceGTIN).ok&&source&&source.Status==='MAPPED'&&source.VariantID===t.id;
    if(catalogIdentityConflicts_(r.SourceName,t.name,t.attributes).length||(source&&source.Status==='MAPPED'&&source.VariantID!==t.id)||(r.Status==='MATCHED'&&r.SourceGTIN&&key(r.SourceGTIN)!==key(t.gtin)&&!sourceIdentityOnly)){blocked.push(r.ReviewID);return;}
    if(!seen[t.id]){seen[t.id]=true;pending.push(t.id);}
  });
  const ids=pending.slice(0,limit);ids.forEach(id=>catalogReviewActivateTarget_(user,id));
  return {activated:ids.length,remaining:Math.max(0,pending.length-ids.length),blocked:blocked.length};
}
function catalogReviewTarget_(id, context) {
  if(context&&context.targets)return context.targets[id]||null;
  const v=(context?context.variants:db_('PRODUCT_VARIANTS')).byId(id);
  if(!v)return null;
  const p=(context?context.products:db_('MASTER_PRODUCTS')).byId(v.ProductID);if(!p)return null;
  const b=(context?context.brands:db_('MASTER_BRANDS')).byId(p.BrandID)||{};
  return {id:v.VariantID,productId:p.ProductID,sku:v.SKU,parentSku:p.ProductCode,name:variantDisplayName_(v),gtin:v.GTIN||'',brand:b.BrandName||'',imageUrl:v.ImageUrl||p.ImageUrl||'',attributes:v.VariantAttributes||[],status:v.Status,parentStatus:p.Status,usable:['ACTIVE','DRAFT'].indexOf(v.Status)>=0&&['ACTIVE','DRAFT'].indexOf(p.Status)>=0};
}
function catalogReviewView_(r, detail, context) {
  const candidates=(Array.isArray(r.CandidatesJson)?r.CandidatesJson:[]).map(x=>Object.assign({},x,{target:catalogReviewTarget_(x.variantId,context)})).filter(x=>x.target&&!catalogIdentityConflicts_(r.SourceName,x.target.name,x.target.attributes).length);
  let target=r.TargetVariantID?catalogReviewTarget_(r.TargetVariantID,context):null;if(target&&catalogIdentityConflicts_(r.SourceName,target.name,target.attributes).length)target=null;
  const confidence=target?(Number(r.Confidence)||0):candidates.length?Math.min(Number(r.Confidence)||0,Number(candidates[0].score)||0):0;
  const out={id:r.ReviewID,name:r.SourceName,brand:r.SourceBrand,gtin:r.SourceGTIN,url:r.SourceURL,status:r.Status,confidence,reason:r.Reason,target:target||candidates[0]&&candidates[0].target||null,version:Number(r.Version)||1,candidateCount:candidates.length};
  if(detail)Object.assign(out,{imageUrl:r.SourceImageURL,previousReason:r.PreviousReason,candidates,reviewKind:r.ReviewKind||'IDENTITY',parentCandidates:r.ParentCandidatesJson||null,reviewNote:r.ReviewNote||'',reviewedBy:r.ReviewedBy||'',reviewedAt:r.ReviewedAt||'',analyzedAt:r.AnalyzedAt});
  return out;
}
function catalogReviewSnapshot_(detail) {
  const version=dataVersion_(),key=(detail?'cr2detail:':'cr2list:')+version,hit=cacheGetBig_(key);if(hit)return hit;
  const context={variants:db_('PRODUCT_VARIANTS'),products:db_('MASTER_PRODUCTS'),brands:db_('MASTER_BRANDS')},sourceIndex=indexBy_(db_('CATALOG_SOURCES').rows(),'SourceProductID'),all=db_('CATALOG_REVIEWS').rows().map(raw=>{
    const r=Object.assign({},raw,{CandidatesJson:(raw.CandidatesJson||[]).slice()}),source=sourceIndex[r.SourceProductID],t=source&&source.Status==='MAPPED'?catalogReviewTarget_(source.VariantID,context):null;if(r.ReviewKind==='GROUPING'&&r.Status!=='IGNORED')r.Status='REVIEW';
    if(t&&t.usable&&cleanBarcode(t.gtin)===cleanBarcode(source.GTIN)&&!catalogIdentityConflicts_(r.SourceName,t.name,t.attributes).length){
      r.CandidatesJson=r.CandidatesJson.filter(x=>x.variantId!==t.id);r.CandidatesJson.unshift({variantId:t.id,score:100,evidence:source.GTIN?'GTIN dan variasi sama':'Identitas sumber katalog sama',issues:[]});
      if(r.Status==='CONFIRMED'&&r.TargetVariantID&&r.TargetVariantID!==t.id){r.Status='REVIEW';r.TargetVariantID='';r.Reason='Persetujuan sebelumnya mengarah ke variasi lain. Periksa SKU dengan GTIN yang sesuai.';}
    }
    return r;
  }),targets={},records={},counts={REVIEW:0,MATCHED:0,NO_PHOTO:0,CONFIRMED:0,IGNORED:0};
  all.forEach(r=>{counts[r.Status]=(counts[r.Status]||0)+1;records[r.ReviewID]=r;const ids=(r.CandidatesJson||[]).map(c=>c.variantId).concat(r.TargetVariantID||[]);ids.forEach(id=>{if(id&&!Object.prototype.hasOwnProperty.call(targets,id))targets[id]=catalogReviewTarget_(id,context);});});
  const views=all.map(r=>{const v=catalogReviewView_(r,false,{targets});v.searchText=[r.SourceName,r.SourceBrand,r.SourceGTIN,r.Reason,(r.CandidatesJson||[]).map(x=>targets[x.variantId]&&targets[x.variantId].sku).join(' '),v.target&&v.target.sku].join(' ').toLowerCase();return v;});
  const list={views,counts},details={records,targets};cachePutBig_('cr2list:'+version,list);cachePutBig_('cr2detail:'+version,details);return detail?details:list;
}
function catalogReviewList_(f) {
  f=f||{};const snapshot=catalogReviewSnapshot_(),all=snapshot.views,counts=snapshot.counts;
  const q=cleanText(f.search).toLowerCase(),status=f.status===undefined?'REVIEW':f.status;
  const rows=all.filter(r=>(!status||r.status===status)&&(!q||r.searchText.indexOf(q)>=0)).sort((a,b)=>b.confidence-a.confidence||String(a.name).localeCompare(String(b.name),'id'));
  const size=Math.min(100,Math.max(10,Number(f.pageSize)||50)),page=Math.min(Math.max(1,Number(f.page)||1),Math.max(1,Math.ceil(rows.length/size))),result=paginate_(rows,page,size);
  result.rows=result.rows.map(r=>{const v=Object.assign({},r);delete v.searchText;return v;});result.counts=counts;result.sourceTotal=all.length;return result;
}
function catalogReviewGet_(id) {
  const snapshot=catalogReviewSnapshot_(true),r=snapshot.records[id];if(!r)throw new AppError('Entri pemeriksaan tidak ditemukan',[],'NOT_FOUND');return catalogReviewView_(r,true,{targets:snapshot.targets});
}
function catalogReviewSearch_(q) {
  const words=cleanText(q).toLowerCase().split(/\s+/).filter(Boolean);if(!words.length)return [];
  return db_('PRODUCT_VARIANTS').rows().filter(v=>['ACTIVE','DRAFT'].indexOf(v.Status)>=0&&words.every(w=>[v.SKU,v.GTIN,v.ProductSKUName].join(' ').toLowerCase().indexOf(w)>=0)).slice(0,30).map(v=>catalogReviewTarget_(v.VariantID)).filter(t=>t&&t.usable);
}
function catalogReviewResolve_(user,p) {
  const r=db_('CATALOG_REVIEWS').byId(p.id);if(!r)throw new AppError('Entri tidak ditemukan',[],'NOT_FOUND');
  if(Number(p.version)!==(Number(r.Version)||1))throw new AppError('Hasil pemeriksaan sudah berubah. Buka kembali entri ini.',[],'CONFLICT');
  if(['confirm','ignore','reopen'].indexOf(p.action)<0)throw new AppError('Tindakan tidak valid');
  let target=null;
  if(p.action==='confirm'){
    if(r.ReviewKind==='GROUPING')throw new AppError('Pengelompokan parent masih perlu diperiksa. Atur variasi melalui Edit produk sebelum menutup pemeriksaan ini.');
    target=catalogReviewTarget_(p.variantId);if(!target||!target.usable)throw new AppError('Pilih SKU master aktif atau Draft yang masih tersedia.');
    const identityIssues=catalogIdentityConflicts_(r.SourceName,target.name,target.attributes);if(identityIssues.length)throw new AppError(identityIssues.join('; ')+'. Pilih SKU untuk variasi yang sama.');
    if(String(p.expectedGTIN||'')!==target.gtin)throw new AppError('GTIN master sudah berubah. Periksa kembali kandidat.',[],'CONFLICT');
    const source=cleanBarcode(r.SourceGTIN),key=s=>cleanBarcode(s).padStart(14,'0');
    if(source&&validateGtin(source).ok){
      const other=db_('PRODUCT_VARIANTS').rows().some(v=>v.VariantID!==target.id&&v.GTIN&&key(v.GTIN)===key(source));
      const registry=db_('VARIANT_BARCODES').rows().some(b=>b.BarcodeType==='GTIN'&&b.Status==='ACTIVE'&&key(b.Code)===key(source)&&(b.VariantID!==target.id||b.ConversionID));
      if(other||registry)throw new AppError('GTIN sumber memiliki pemilik lain atau merupakan GTIN kemasan. Periksa pemilik GTIN di master terlebih dahulu.');
    }
    if(key(source)!==key(target.gtin)&&!p.confirmDifference)throw new AppError('GTIN sumber berbeda dari master. Konfirmasikan perbedaannya setelah diperiksa.');
  }
  if(target)catalogReviewActivateTarget_(user,target.id);
  const before={status:r.Status,target:r.TargetVariantID},ts=now_();
  db_('CATALOG_REVIEWS').update(r,{Status:p.action==='confirm'?'CONFIRMED':p.action==='ignore'?'IGNORED':'REVIEW',TargetVariantID:target?target.id:p.action==='reopen'?'':r.TargetVariantID,ReviewedBy:user.email,ReviewedAt:ts,ReviewNote:cleanText(p.note).slice(0,1000),Version:(Number(r.Version)||1)+1});
  audit_(user.email,'catalog.review','catalog_review',r.ReviewID,before,{status:r.Status,target:r.TargetVariantID});return catalogReviewView_(r,true);
}
