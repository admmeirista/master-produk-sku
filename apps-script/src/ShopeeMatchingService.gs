/** Skor heuristik untuk usulan, bukan probabilitas dan tidak pernah merupakan persetujuan. */
function shopeeMatchText_(value){return String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
function shopeeMatchUnits_(value){
  const found=[];String(value||'').toLowerCase().replace(/(\d+(?:[.,]\d+)?)\s*(ml|liter|litre|kg|mg|gram|gr|g|l)\b/g,(_,n,u)=>{let num=Number(n.replace(',','.')),unit=/^(ml|liter|litre|l)$/.test(u)?'ml':'g';if(/^(liter|litre|l|kg)$/.test(u))num*=1000;if(u==='mg')num/=1000;found.push(String(num)+unit);return '';});return Array.from(new Set(found)).sort();
}
function shopeeMatchTokens_(value,brands){
  let s=String(value||'').toLowerCase().replace(/\d+(?:[.,]\d+)?\s*(ml|liter|litre|kg|mg|gram|gr|g|l)\b/g,' ').replace(/\b\d+\s*(pcs?|buah|sachet|saset|produk|pack)\b/g,' ');
  s=shopeeMatchText_(s);(brands||[]).forEach(b=>{s=(' '+s+' ').split(' '+shopeeMatchText_(b)+' ').join(' ').trim();});
  const stop=new Set('paket pack pcs pc buah produk product usaha satuan ecer eceran original ori asli promo hemat jual dijual dan dengan untuk perawatan kecil besar mini size ukuran terbaru new the a an'.split(' '));
  return Array.from(new Set(s.split(/\s+/).filter(w=>(w.length>1||/^\d+$/.test(w))&&!stop.has(w))));
}
function shopeeSaleText_(value){
  const ingredient='(?:niacinamide|ceramides?|hyaluronic\\s+acid\\d*|(?:australian\\s+)?super\\s+vc|glutathione|collagen|retinol|panthenol|peptides?|salicylic\\s+acid|alpha\\s+arbutin|aha|bha|pha|cica|vitamin\\s*[a-e](?:\\d+)?)';
  return String(value||'').replace(/\b(?:spf\s*\d+\s*(?:pa)?|pa)\s*\++/gi,' ').replace(new RegExp('\\b'+ingredient+'(?:\\s*\\+\\s*'+ingredient+')+\\b','gi'),' ');
}
function shopeeMatchSale_(row){
  const name=shopeeSaleText_(row.name),variation=shopeeSaleText_(row.variationName),s=name+' '+variation,extract=v=>Array.from(new Set(Array.from(String(v||'').toLowerCase().matchAll(/\b(\d+)\s*(?:pcs?|buah|sachet|saset|pack|botol|tube|pot|biji|unit|lembar)\b/g),m=>Number(m[1])))),variantQty=/\b(satuan|ecer|eceran)\b/i.test(variation)?[1]:extract(variation),qty=variantQty.length?variantQty:extract(name);
  const mixed=/\b(campur|random|mix|pilih sendiri|boleh pilih|bebas pilih|bonus|gratis|extra|buy)\b/i.test(s)||/\+/.test(s);
  const bundle=/\b\d+\s*produk\b|\bbundl\w*\b/i.test(s);
  return {type:bundle?'bundle':qty.length===1&&qty[0]>1?'multipack':'single',quantity:qty.length===1?qty[0]:1,unclear:mixed||qty.length>1||qty.some(n=>n<1||n>1000)||(!qty.length&&/\b(paket|box|dus|lusin|kotak)\b/i.test(s)),mixed};
}
/** GTIN exact: hanya kode GTIN master, bukan barcode internal atau angka dari nama/SKU lama. */
function shopeeMatchGtinKey_(value){const s=String(value||'').trim().replace(/^'/,'').replace(/\s/g,'');return /^(?:\d{8}|\d{12,14})$/.test(s)?s.padStart(14,'0'):'';}
function shopeeMatchGtinValid_(key){if(!key)return false;let sum=0;for(let i=0;i<13;i++)sum+=Number(key[i])*(i%2===0?3:1);return (10-sum%10)%10===Number(key[13]);}
function shopeePackageCompositionKey_(components){return JSON.stringify(components.map(c=>[c.sku,Number(c.quantity)]).sort((a,b)=>a[0].localeCompare(b[0])));}
function shopeePackageWords_(value){return shopeeMatchText_(value).split(/\s+/).filter(w=>w&&!/^\d+$/.test(w)&&!new Set(['paket','set','lengkap','komplit','komplet','full','fullset','complete','kombinasi','bundling','bundle','pcs','pc','produk','barang','item','dan','and','x']).has(w));}
function shopeePackageOmission_(row){
  const text=String(row.variationName||'').match(/\b(?:tanpa|kecuali|without|minus|tidak termasuk)\s+(.+)/i)||String(row.name||'').match(/\b(?:tanpa|kecuali|without|minus|tidak termasuk)\s+(.+)/i);
  return text?text[1].replace(/[)\]]+\s*$/,'').trim():'';
}
function shopeePackageCountFits_(row,components){
  const extract=text=>{const m=String(text||'').match(/\b(\d+)\s*(pcs?|buah|unit|produk|items?|barang)\b/i)||String(text||'').match(/^\s*(\d+)\s*(?=tanpa|without|kecuali|minus)/i);return m?{n:Number(m[1]),distinct:/produk|item|barang/i.test(m[2]||'')}:null;};
  const count=extract(row.variationName)||(!shopeePackageOmission_(row)?extract(row.name):null);
  return !count||count.n===(count.distinct?components.length:components.reduce((n,c)=>n+Number(c.quantity),0));
}
/** Paket dikenali dari kode/GTIN, nama yang spesifik, atau paket lengkap pada listing yang sama.
 * Semua inferensi paket tetap usulan manual; tidak ikut Setujui kecocokan kuat. */
function shopeeMatchPackage_(row,index){
  const packs=index.packages||index.docs.filter(d=>d.target.kind!=='single'),omitted=shopeePackageOmission_(row),gtin=shopeeMatchGtinKey_(row.gtin),observed=gtin?(index.byGtin[gtin]||[]):[],shape=(row.listingShape||{}).kind;
  const code=String(shape==='single'?row.parentSku:row.sellerSku||'').trim(),coded=index.bySku[code],refs=new Set();
  (row.packageReferences||[]).forEach(r=>{if(r.sku)refs.add(r.sku);if(r.gtin)(index.byGtin[shopeeMatchGtinKey_(r.gtin)]||[]).forEach(d=>refs.add(d.target.sku));});
  const title=shopeeMatchText_(String(row.name||'').replace(/\b(?:tanpa|kecuali|without|minus|tidak termasuk)\s+.+/i,'')),words=new Set(shopeePackageWords_(title));
  const brandWords=index.packageBrandWords||new Set(Object.values(index.brands).flatMap(b=>shopeeMatchText_(b).split(/\s+/)));
  function named(d){const tokens=d.packageWords||shopeePackageWords_(d.target.name);return tokens.length>=2&&tokens.some(w=>!brandWords.has(w)&&!['ml','gr','g','kg','l'].includes(w))&&tokens.filter(w=>words.has(w)).length/tokens.length>=.9;}
  function conflict(d){const t=d.target,normal=' '+shopeeMatchText_(row.name)+' ',brands=Object.keys(index.brands).filter(id=>normal.includes(' '+shopeeMatchText_(index.brands[id])+' '));
    if(brands.length&&d.brands.length&&!brands.some(id=>d.brands.includes(id)))return 'Brand paket berbeda dari listing Shopee.';
    const sizes=shopeeMatchUnits_(row.name);if(sizes.length&&d.units.length&&!d.units.every(u=>sizes.includes(u)))return 'Ukuran komponen paket berbeda.';
    if(/\b(mix|random|campur|bebas pilih|boleh pilih)\b/i.test(row.name+' '+(row.variationName||'')))return 'Komposisi paket campur belum tetap.';
    return '';
  }
  const blocked=(d,reason)=>({method:'package_composition',manualOnly:true,score:59,proposed:false,candidateSku:d&&d.target.sku,reason});
  const complete=/^(?:(?:paket|set|lengkap|komplit|komplet|full|fullset|complete|semua|pcs?|produk|items?|barang|unit|isi)|\d+|[\s()[\].,\-])+$/i.test(String(row.variationName||''))||!String(row.variationName||'').trim();
  if(!omitted){
    let choices=observed.some(d=>d.target.kind!=='single')?observed: coded&&coded.target.kind==='bundle'?[coded]:complete?packs.filter(d=>d.target.kind==='bundle'&&named(d)&&shopeePackageCountFits_(row,d.target.components)):[];
    if(!choices.length||choices.every(d=>d.target.kind==='single'))return null;
    if(choices.length!==1)return blocked(null,'Beberapa SKU master memakai kode/GTIN atau nama paket yang sama; periksa komposisinya.');
    const d=choices[0];if(d.target.kind==='single')return null;const error=conflict(d);
    if(error||!complete||!shopeePackageCountFits_(row,d.target.components))return blocked(d,error||'Pilihan variasi atau jumlah barang belum sesuai dengan paket lengkap.');
    return {method:'package_composition',manualOnly:true,score:gtin?(shopeeMatchGtinValid_(gtin)?99:94):95,proposed:true,candidateSku:d.target.sku,candidateName:d.target.name,saleType:d.target.kind,components:d.target.components.map(c=>({sku:c.sku,quantity:Number(c.quantity)})),reason:(gtin?'GTIN paket cocok unik':'Identitas paket cocok')+' · SKU komponen dan qty memakai master MP/BD · Perlu diverifikasi.'};
  }
  let bases=packs.filter(d=>d.target.kind==='bundle'&&!shopeePackageOmission_({name:d.target.name})&&(refs.has(d.target.sku)||(coded&&coded===d)||named(d)));
  if(!bases.length)return null;
  const anchored=bases.filter(d=>refs.has(d.target.sku)||(coded&&coded===d));if(anchored.length)bases=anchored;
  const labels=omitted.split(/\s*(?:\+|,|&|\bdan\b|\band\b)\s*/i).filter(Boolean),results=[];
  let failure='Komponen yang dikecualikan belum dapat dikenali secara unik.';
  for(const base of bases){
    const error=conflict(base);if(error){failure=error;continue;}
    const remove=new Set();let ambiguous=false;
    for(const label of labels){
      const normalized=shopeeMatchText_(label).replace(/\bkrim siang\b|\bsiang\b/g,'day').replace(/\bkrim malam\b|\bmalam\b/g,'night').replace(/\bpembersih\b/g,'cleanser'),tokens=normalized.split(/\s+/).filter(Boolean);
      if(!tokens.length||tokens.some(t=>/^\d+$/.test(t))){ambiguous=true;break;}
      const matches=base.target.components.filter(c=>{const item=(index.bySku[c.sku]||{}).target||c,hay=' '+shopeeMatchText_([c.sku,item.name,item.variationName].join(' '))+' ';return tokens.every(t=>hay.includes(' '+t+' '));});
      if(matches.length!==1){ambiguous=true;break;}remove.add(matches[0].sku);
    }
    if(ambiguous)continue;
    const components=base.target.components.filter(c=>!remove.has(c.sku)).map(c=>({sku:c.sku,quantity:Number(c.quantity)}));
    if(!components.length||!shopeePackageCountFits_(row,components)){failure='Jumlah barang setelah pengurangan komponen tidak sesuai variasi Shopee.';continue;}
    results.push({base,components,key:shopeePackageCompositionKey_(components)});
  }
  if(!results.length)return blocked(bases[0],failure);
  if(new Set(results.map(r=>r.key)).size!==1)return blocked(null,'Ada beberapa paket acuan dengan komposisi berbeda; pilih paket lengkap yang benar.');
  const result=results[0],cs=result.components,type=cs.length===1?(cs[0].quantity===1?'single':'multipack'):'bundle';
  const matches=type==='single'?[index.bySku[cs[0].sku]].filter(Boolean):packs.filter(d=>d.target.kind===type&&(d.compositionKey||shopeePackageCompositionKey_(d.target.components))===result.key);
  if(matches.length>1)return blocked(result.base,'Beberapa MP/BD memiliki komposisi yang sama; pilih SKU paket yang benar.');
  const target=matches.length?matches[0].target:null;
  if(gtin&&(!target||shopeeMatchGtinKey_(target.gtin)!==gtin))return blocked(result.base,'GTIN paket lengkap tidak berlaku untuk komposisi tanpa '+omitted+'. Kosongkan atau periksa GTIN variasi ini.');
  return {method:'package_composition',manualOnly:true,score:94,proposed:true,candidateSku:target?target.sku:result.base.target.sku,candidateName:target?target.name:result.base.target.name,referenceSku:result.base.target.sku,needsPackage:!target,saleType:type,quantity:cs.reduce((n,c)=>n+c.quantity,0),components:cs,reason:'Acuan '+result.base.target.sku+' · Tanpa '+omitted+' · Komposisi dan qty '+(target?'sesuai master '+target.sku:'disiapkan untuk paket baru')+' · GTIN paket lengkap tidak diwariskan.'};
}
function shopeeMatchGtin_(row,index){
  const key=shopeeMatchGtinKey_(row.gtin);if(!key)return null;
  if((index.byGtin[key]||[]).some(d=>d.target.kind!=='single'))return shopeeMatchPackage_(row,index);
  // SPF/PA dan daftar bahan dengan tanda plus tidak mengubah satu barang menjadi paket.
  const sale=shopeeMatchSale_(row);
  if(sale.type!=='single'||sale.quantity!==1||sale.unclear)return null;
  const found=(index.byGtin||{})[key]||[];
  if(found.length!==1||found[0].target.kind!=='single')return {score:found.length?59:0,proposed:false,method:'gtin',reason:found.length?'GTIN terdaftar pada beberapa SKU atau bukan SKU satuan.':'GTIN Shopee belum ditemukan pada SKU aktif master.'};
  const doc=found[0],t=doc.target,text=' '+shopeeMatchText_(row.name+' '+(row.variationName||''))+' ',brands=Object.keys(index.brands).filter(id=>text.includes(' '+shopeeMatchText_(index.brands[id])+' '));
  const units=shopeeMatchUnits_(row.variationName),sizes=units.length?units:shopeeMatchUnits_(row.name),reasons=['GTIN Shopee sama persis dan unik di master'],conflicts=[];
  if(brands.length&&doc.brands.length&&!brands.some(id=>doc.brands.includes(id)))conflicts.push('Brand berbeda');
  if(sizes.length&&doc.units.length&&!doc.units.every(u=>sizes.includes(u)))conflicts.push('Ukuran berbeda');
  // Alias variasi boleh berbeda (Romantic/Rose); konflik terhadap varian lain yang eksplisit tetap manual.
  const vt=shopeeMatchTokens_(row.variationName,[]),own=doc.variants.filter(w=>vt.includes(w)).length;
  if(vt.length&&index.docs.some(d=>d.target.kind==='single'&&d.target.sku!==t.sku&&d.target.parentSku===t.parentSku&&d.variants.length&&d.variants.every(w=>vt.includes(w))&&d.variants.length>own))conflicts.push('Variasi mengarah ke SKU master lain');
  const valid=shopeeMatchGtinValid_(key);if(!valid)reasons.push('Digit pemeriksa GTIN perlu diverifikasi');
  return {score:conflicts.length?59:valid?99:94,proposed:!conflicts.length,method:'gtin',gtin:key,candidateSku:t.sku,candidateName:t.name,reason:reasons.concat(conflicts).join(' · '),brand:doc.brands.map(id=>index.brands[id]).join(' + ')};
}
function shopeeMatchIndex_(catalog){
  const brands={},docs=[],groups={},bySku={},byGtin={};
  Object.keys(catalog).forEach(s=>{const t=catalog[s];if(t.brandId&&t.brandName)brands[t.brandId]=t.brandName;});
  Object.keys(catalog).forEach(s=>{
    const t=catalog[s];if(!t.active||t.bundleType==='REQUEST_MIX')return;
    const cs=(t.components||[]),members=cs.map(c=>catalog[c.sku]).filter(Boolean),ids=Array.from(new Set((t.brandId?[t.brandId]:members.map(m=>m.brandId)).filter(Boolean))),names=ids.map(id=>brands[id]).filter(Boolean);
    const text=[t.name,t.productName].concat(cs.map(c=>c.name)).join(' '),doc={target:t,brands:ids,tokens:shopeeMatchTokens_(text,names),units:shopeeMatchUnits_(cs.map(c=>c.name).join(' ')||text),variants:shopeeMatchTokens_(t.variationName,names),quantity:cs.reduce((n,c)=>n+Number(c.quantity),0)};
    docs.push(doc);bySku[t.sku]=doc;const gtin=shopeeMatchGtinKey_(t.gtin);if(gtin)(byGtin[gtin]=byGtin[gtin]||[]).push(doc);ids.forEach(id=>{(groups[id]=groups[id]||[]).push(doc);});
  });return {brands,docs,groups,bySku,byGtin,packageBrandWords:new Set(Object.values(brands).flatMap(b=>shopeeMatchText_(b).split(/\s+/))),packages:docs.filter(d=>d.target.kind!=='single').map(d=>Object.assign(d,{packageWords:shopeePackageWords_(d.target.name),compositionKey:shopeePackageCompositionKey_(d.target.components)}))};
}
function shopeeMatchListing_(row,index,existing,semanticOnly,reviewOnly){
  const exact=semanticOnly?null:(shopeeMatchCode_(row,index)||shopeeMatchPackage_(row,index)||shopeeMatchGtin_(row,index)||shopeeLegacyGtinMatch_(row,index));if(exact){if(existing&&exact.candidateSku!==existing.sku)return Object.assign({},exact,{proposed:false,score:Math.min(exact.score,59),reason:exact.reason+' · Target tersimpan berbeda; periksa kembali.'});return exact;}
  const text=String(row.name||'')+' '+String(row.variationName||''),normal=' '+shopeeMatchText_(text)+' ',brandIds=Object.keys(index.brands).filter(id=>{
    const words=shopeeMatchText_(index.brands[id]).split(/\s+/);return new RegExp('(?:^|\\s)'+words.join('\\s*')+'(?=\\s|$)').test(normal);
  });
  const brands=brandIds.map(id=>index.brands[id]),tokens=new Set(shopeeMatchTokens_(text,brands)),variantTokens=shopeeMatchTokens_(row.variationName,brands),variantUnits=shopeeMatchUnits_(row.variationName),units=variantUnits.length?variantUnits:shopeeMatchUnits_(text),sale=shopeeMatchSale_(row);
  function evaluate(doc,componentOnly){
    const t=doc.target,reasons=[],brand=brandIds.length===1&&doc.brands.length===1&&doc.brands[0]===brandIds[0],coverage=doc.tokens.length?doc.tokens.filter(w=>tokens.has(w)).length/doc.tokens.length:0;
    const unitMatch=units.length>0&&doc.units.length>0&&JSON.stringify(units)===JSON.stringify(doc.units),unitConflict=units.length>0&&doc.units.length>0&&!unitMatch;
    const matchedVariant=variantTokens.filter(w=>doc.tokens.includes(w)),colors=new Set('orange biru ungu pink marun warna pilihan hijau putih merah kuning blue purple violet'.split(' '));
    const rawVariant=shopeeMatchText_(row.variationName),explicitVariant=/^[a-z]$/.test(rawVariant)?shopeeMatchText_(t.variationName)===rawVariant:!variantTokens.length||matchedVariant.length===variantTokens.length||(matchedVariant.length/variantTokens.length>=.5&&matchedVariant.some(w=>!colors.has(w)));
    const variantMatch=explicitVariant&&(!doc.variants.length||doc.variants.every(w=>tokens.has(w))),quantity=componentOnly||t.kind===sale.type&&doc.quantity===sale.quantity;
    let score=Math.round((brand?18:0)+coverage*45+(unitMatch?12:!units.length&&!doc.units.length?6:0)+(variantMatch?15:0)+(quantity?10:0));
    if(brand)reasons.push('Brand '+brands[0]);else{score=Math.min(score,59);reasons.push(brandIds.length>1?'Terdapat beberapa brand':'Brand belum cocok');}
    reasons.push('Nama '+Math.round(coverage*100)+'%');
    if(unitMatch)reasons.push('Ukuran sesuai');if(unitConflict){score=Math.min(score,39);reasons.push('Ukuran berbeda');}
    if(!variantMatch){score=Math.min(score,59);reasons.push('Varian belum sesuai');}
    if(quantity)reasons.push('Jenis dan qty sesuai');else{score=Math.min(score,39);reasons.push('Jenis atau qty berbeda');}
    if(coverage<.65)score=Math.min(score,55);
    if(sale.unclear||t.kind==='bundle'){score=Math.min(score,59);reasons.push('Komposisi paket perlu diperiksa');}
    return {doc,score:Math.min(99,Math.max(0,score)),safe:brand&&coverage>=.8&&!unitConflict&&variantMatch&&quantity&&!sale.unclear&&t.kind!=='bundle',reasons};
  }
  if(existing){const doc=index.bySku[existing.sku];if(!doc)return null;const match=evaluate(doc);return {score:match.score,proposed:false,candidateSku:existing.sku,reason:match.reasons.join(' · '),brand:brands.join(' + ')};}
  const pool=brandIds.length?Array.from(new Set(brandIds.flatMap(id=>index.groups[id]||[]))):[];
  const ranked=pool.map(d=>evaluate(d,false)).sort((a,b)=>b.score-a.score||a.doc.target.sku.localeCompare(b.doc.target.sku));
  if(sale.type==='multipack'&&!sale.unclear&&!ranked.some(m=>m.safe&&m.score>=82)){
    const units=pool.filter(d=>d.target.kind==='single').map(d=>evaluate(d,true)).sort((a,b)=>b.score-a.score||a.doc.target.sku.localeCompare(b.doc.target.sku));
    const first=units[0],unique=first&&(!units[1]||first.score-units[1].score>=8);
    if(first&&first.safe&&first.score>=82&&unique){
      const sku=first.doc.target.sku,exists=index.docs.some(d=>d.target.kind==='multipack'&&d.quantity===sale.quantity&&d.target.components.length===1&&d.target.components[0].sku===sku);
      if(!exists)return {score:first.score,proposed:true,needsPackage:true,componentSku:sku,quantity:sale.quantity,candidateSku:sku,candidateName:first.doc.target.name,reason:first.reasons.join(' · ')+' · Paket '+sale.quantity+' pcs belum ada; perlu dibuat saat pemeriksaan.',brand:brands.join(' + ')};
    }
  }
  if(!ranked.length)return {score:0,proposed:false,reason:'Brand atau SKU aktif belum ditemukan di master.',brand:brands.join(' + ')};
  const best=ranked[0],ambiguous=ranked.length>1&&best.score-ranked[1].score<8;
  if(ambiguous){best.score=Math.min(best.score,74);best.reasons.push('Beberapa SKU memiliki kecocokan serupa');}
  // Usulan manual boleh memakai skor 80–81 jika semua pemeriksaan semantik tetap lolos.
  // Ambiguitas, konflik ukuran/varian/qty dan batas persetujuan otomatis tidak dilonggarkan.
  return {score:best.score,proposed:best.safe&&best.score>=(reviewOnly?80:82)&&!ambiguous,candidateSku:best.doc.target.sku,candidateName:best.doc.target.name,reason:best.reasons.join(' · '),brand:brands.join(' + '),alternatives:ranked.slice(1,3).map(m=>({sku:m.doc.target.sku,name:m.doc.target.name,score:Math.min(m.score,ambiguous?74:99)}))};
}
/** Usulan hanya pada snapshot UI; tidak mengubah keputusan/komposisi yang tersimpan. */
function shopeeAnalyzeViews_(views){
  if(!views.length)return {analyzed:0,proposed:0};
  const catalog=shopeeCatalog_(undefined,true),index=shopeeMatchIndex_(catalog),pending=[];let analyzed=0,proposed=0;
  const history=typeof db_==='function'&&views.some(r=>r.status==='needs_review'&&!r.reviewedAt&&String(r.note||'').startsWith('Data Shopee berubah sejak pemeriksaan sebelumnya;'))?shopeeRoundtripHistory_():{};
  views.forEach(r=>{
    if(r.status==='ignored')return;
    // Keep the evidence of a saved manual proposal visible, including packaging-size warnings.
    // A review proposal is never promoted to an automatic approval or a different composition.
    const savedProposal=r.status!=='approved'&&r.reviewRequested&&String(r.note||'').match(/^Usulan analisis ulang (\d{1,3})% · (.+)/);
    if(savedProposal){
      const issues=r.target?shopeeValidateTarget_({SaleType:r.saleType,SaleQuantity:r.quantity,ExpectedComponents:r.expectedComponents},r.target):
        (!(r.expectedComponents||[]).length||(r.expectedComponents||[]).some(c=>!index.bySku[c.sku]||index.bySku[c.sku].target.kind!=='single')?['SKU komponen tidak aktif / tidak ditemukan.']:[]);
      const score=Math.min(99,Number(savedProposal[1]));
      r.match={method:'saved_review',manualOnly:true,proposed:false,score:issues.length?Math.min(score,59):score,candidateSku:r.target&&r.target.sku||'',needsPackage:!r.target&&['multipack','bundle'].includes(r.saleType),saleType:r.saleType,quantity:r.quantity,components:r.expectedComponents,reason:savedProposal[2].split(' · Komposisi:')[0]+(issues.length?' · Master perlu diperiksa: '+issues.join(' '):'')};
      return;
    }
    const trusted=typeof db_==='function'&&r.target&&r.listingShape?shopeeHistoryMatch_(db_('SHOPEE_LISTINGS').byId(r.id)||{},r,index,history[r.id]):null;
    if(trusted){r.match=trusted;return;}
    const unavailable=!(r.target&&r.target.active)&&!r.reviewRequested&&!r.reviewedAt&&r.status!=='approved';
    const editable=!['approved','ignored'].includes(r.status)&&!r.reviewedAt&&!r.reviewRequested;
    const exact=editable?(shopeeMatchCode_(r,index)||shopeeMatchPackage_(r,index)||shopeeMatchGtin_(r,index)||shopeeLegacyGtinMatch_(r,index)):null;
    r.match=exact||shopeeMatchListing_(r,index,unavailable?null:r.target);
    if(exact&&exact.proposed&&!exact.needsPackage){analyzed++;pending.push(r);return;}
    if(!unavailable)return;analyzed++;
    if(!r.match||!r.match.proposed)return;
    if(r.match.needsPackage){r.previousTargetSku=r.targetSku;r.target=null;r.targetSku='';r.status='needs_review';r.reviewRequested=true;r.saleType=r.match.saleType||'multipack';r.quantity=r.match.quantity;r.expectedComponents=r.match.components||[{sku:r.match.componentSku,quantity:r.match.quantity}];proposed++;return;}
    pending.push(r);
  });
  // Hitung signature hanya untuk kandidat yang benar-benar ditampilkan, bukan seluruh master.
  const targets=pending.length?shopeeCatalog_(Array.from(new Set(pending.map(r=>r.match.candidateSku)))):{};
  pending.forEach(r=>{const t=targets[r.match.candidateSku];if(!t||!t.active)return;r.previousTargetSku=r.targetSku;r.target=t;r.targetSku=t.sku;r.status='suggested';r.saleType=t.kind;r.quantity=t.components.reduce((n,c)=>n+c.quantity,0);r.expectedComponents=t.components.map(c=>({sku:c.sku,quantity:c.quantity}));proposed++;});
  return {analyzed,proposed};
}
