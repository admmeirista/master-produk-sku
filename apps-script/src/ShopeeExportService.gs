/** Arsipkan template awal tanpa mengimpor ulang listing atau mengubah persetujuan. */
function shopeeOriginalTemplateSeed_(user,sourceInput){
  const source=sourceInput||(typeof SHOPEE_ORIGINAL_TEMPLATE==='undefined'?null:SHOPEE_ORIGINAL_TEMPLATE);
  if(!source||!db_('SHOPEE_LISTINGS').rows().length)return {skipped:true};
  const name='Shopee_Template_Awal_20261112.xlsx';
  const existing=db_('SHOPEE_BATCHES').find(r=>r.Status==='ready'&&r.FileName===name&&r.StoreAccount===source.store&&Number(r.TotalRows)===source.rows.length);
  if(existing)return {id:existing.BatchID};
  const batch=shopeeBatchCreate_(user,Object.assign({},source,{fileName:name})),row=shopeeBatchRecord_(batch.id);
  db_('SHOPEE_BATCHES').update(row,{Status:'ready',ImportedRows:source.rows.length});
  return {id:batch.id,archived:true};
}
function shopeeSourceMatches_(source,row){
  const clean=x=>String(x||'').replace(/\s+/g,' ').trim();
  return String(source.productId)===row.productId&&String(source.variationId||'')===row.variationId&&clean(source.name)===clean(row.name)&&clean(source.variationName)===clean(row.variationName)&&String(source.sellerSku||'').trim()===row.sellerSku&&String(source.parentSku||'').trim()===row.parentSku&&String(source.gtin||'').trim()===row.gtin;
}
function shopeeExportPrepare_(p){
  const selection=shopeeExportSelected_(p,15000);
  if(selection.rejected.length)throw new AppError(selection.rejected.length+' variasi tidak lagi disetujui, diabaikan, atau master berubah. Muat ulang daftar dan periksa pilihan.');
  const audit=shopeeApprovedPlacementAudit_(),selected=new Set(selection.rows.map(r=>r.id)),blocked=audit.issues.filter(r=>selected.has(r.id));
  if(blocked.length){const listingCount=new Set(blocked.map(r=>r.productId)).size;throw new AppError(listingCount+' listing ('+blocked.length+' variasi) perlu diperiksa sebelum ekspor.',blocked.map(r=>({id:r.id,productId:r.productId,name:r.name,variationName:r.variationName,reason:r.reason,parentSkus:((audit.rows.find(v=>v.id===r.id)||{}).listingShape||{}).originalParentSkus||[]})),'EXPORT_REVIEW_REQUIRED');}
  const audited={};audit.rows.forEach(r=>audited[r.id]=r);selection.rows.forEach(r=>{if(audited[r.id]){r.listingShape=audited[r.id].listingShape;r.exportPreview=audited[r.id].exportPreview;}});
  if(p.localReference)return {rows:selection.rows,template:null};
  const batches=db_('SHOPEE_BATCHES').rows().filter(r=>r.Status==='ready').sort((a,b)=>(a.BatchID===p.batchId?-1:b.BatchID===p.batchId?1:String(b.CreatedAt).localeCompare(String(a.CreatedAt))));
  for(const batch of batches){
    if(selection.rows.some(r=>r.store!==batch.StoreAccount))continue;
    const source=shopeeBatchManifest_(batch),index={};source.rows.forEach(r=>index[JSON.stringify([String(r.productId),String(r.variationId||'')])]=r);
    if(!selection.rows.every(r=>{const s=index[JSON.stringify([r.productId,r.variationId])];return s&&shopeeSourceMatches_(s,r);}))continue;
    const shapes=ShopeePlacement.inspect(source.rows);
    selection.rows.forEach(r=>{r.listingShape=ShopeePlacement.withParents(shapes[r.productId],r.listingShape&&r.listingShape.masterParentSkus);r.exportPreview=ShopeePlacement.preview(r.listingShape,r.target);if(!r.exportPreview.ready)throw new AppError('Bentuk variasi listing '+r.productId+' belum pasti. '+r.exportPreview.reason);});
    const template=batch.BatchID===p.loadedTemplateId?shopeeBatchView_(batch):shopeeBatchGet_({id:batch.BatchID});
    return {rows:selection.rows,template};
  }
  // Beberapa unggahan tetap memakai template masing-masing; satu variasi diekspor sekali.
  const remaining=new Set(selection.rows.map(r=>r.id)),files=[];
  for(const batch of batches){
    if(!remaining.size)break;
    if(!selection.rows.some(r=>remaining.has(r.id)&&r.store===batch.StoreAccount))continue;
    const source=shopeeBatchManifest_(batch),index={};source.rows.forEach(r=>index[JSON.stringify([String(r.productId),String(r.variationId||'')])]=r);
    const rows=selection.rows.filter(r=>remaining.has(r.id)&&r.store===batch.StoreAccount&&shopeeSourceMatches_(index[JSON.stringify([r.productId,r.variationId])]||{},r));
    if(!rows.length)continue;
    const shapes=ShopeePlacement.inspect(source.rows);
    rows.forEach(r=>{r.listingShape=ShopeePlacement.withParents(shapes[r.productId],r.listingShape&&r.listingShape.masterParentSkus);r.exportPreview=ShopeePlacement.preview(r.listingShape,r.target);if(!r.exportPreview.ready)throw new AppError('Bentuk variasi listing '+r.productId+' belum pasti. '+r.exportPreview.reason);remaining.delete(r.id);});
    files.push({template:shopeeBatchView_(batch),ids:rows.map(r=>r.id)});
  }
  if(!remaining.size)return {rows:selection.rows,files};
  throw new AppError(remaining.size+' variasi belum memiliki template asli yang sesuai. Pilih file asli terbaru, lalu ulangi unduh.',[],'TEMPLATE_REQUIRED');
}
