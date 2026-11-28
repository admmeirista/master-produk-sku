/** Identitas seri dan variasi. Kemiripan teks tidak boleh mengalahkan shade/kemasan. */
function catalogIdentity_(name) {
  const raw=cleanText(name).replace(/\bref{1,2}il{1,2}(?=\b|\d)/ig,'Refill '),parts=raw.split(/\s*--\s*/),explicit=parts.length>1;
  let base=parts[0],tail=explicit?parts.slice(1).join(' '):'',refill=/\brefill\b/i.test(raw),unitKind='',attrs=[],forms=[];
  const size=/\b(\d+(?:[.,]\d+)?)\s*(ml|kg|gr|gram|g|litre|liter|ltr|l)\b/ig,sizes=[];
  function takeSize(s,side){return s.replace(size,(_,n,u)=>{let unit=u.toLowerCase();unit=/^(gr|gram|g)$/.test(unit)?'g':/^(l|ltr|litre|liter)$/.test(unit)?'l':unit;const value=n.replace(',','.')+' '+unit;if(!sizes.some(x=>x.value===value&&x.side===side))sizes.push({name:/^(ml|l)$/.test(unit)?'Volume':'Berat Isi',value,side});unitKind=/^(ml|l)$/.test(unit)?'volume':'weight';return ' ';});}
  base=takeSize(base,'base');tail=takeSize(tail,'tail');
  const maskFormula=s=>s.replace(/\bSPF\s*\d+(?:\s*PA\s*\+*)?/ig,' ').replace(/\b\d+\s*(?:in|IN)\s*\d+\b/g,' ').replace(/\b\d+(?:[.,]\d+)?\s*%/g,' ');
  if(!explicit){const scan=maskFormula(base),match=scan.match(/\b(?:shade\s*|no\.?\s*)?([A-Za-z]{1,3}\d{1,3}|0\d|\d{2,3})(?:[A-Za-z](?=\s|$))?(?:\s*([A-Za-z][A-Za-z -]*))?\s*$/i);
    if(match&&(/refill|lip|powder|bedak|foundation|cushion|two way|blush|eyebrow|eyeshadow|conceal|brow|day to day two/i.test(raw))){const at=base.lastIndexOf(match[0]);tail=match[0];base=base.slice(0,at);}}
  if(explicit&&tail){for(const term of ['liquid','gel','cream','creamy','foam','serum','lotion','cushion','spray','stick','roll on','pencil']){const re=new RegExp('\\b'+term.replace(' ','\\s+')+'\\b','i');if(re.test(tail)&&!re.test(base))forms.push(term);}}
  base=cleanText(base.replace(/\brefill\b/ig,' '));tail=cleanText(tail.replace(/\brefill\b/ig,' '));
  const shade=tail.match(/^(?:shade\s*|no\.?\s*)?([A-Za-z]{0,3}\d{1,3}(?:[A-Za-z](?=\s|$))?)(?=\b|[A-Za-z])/i);
  if(shade&&!/^(SPF|PA)/i.test(shade[1])&&!/^\d+x$/i.test(shade[1]))attrs.push({name:'Shade',value:cleanText(tail)});
  else if(tail){const bTokens=new Set(normalizeName(base).split(' ')),tokens=normalizeName(tail).split(' ');if(!tokens.every(t=>bTokens.has(t)))attrs.push({name:'Variant',value:tail});}
  let ambiguousSize=false;const selected=[];['Volume','Berat Isi'].forEach(n=>{const specific=sizes.filter(x=>x.name===n&&x.side==='tail'),common=sizes.filter(x=>x.name===n&&x.side==='base'),chosen=specific.length?specific:common;if(chosen.length>1)ambiguousSize=true;if(chosen.length)selected.push({name:n,value:chosen[0].value});});attrs=attrs.concat(selected);
  const unitBuckets=selected.map(a=>a.name).sort().join(','),format=refill?'refill':'regular';
  const familyName=cleanText(base+(refill?' Refill':'')+(forms.length?' '+forms.join(' '):'')),familyKey=normalizeName(familyName)+'|'+format+'|'+unitBuckets;
  const variantKey=attributeKey(attrs);
  return {raw,explicit,base,familyName,familyKey,attrs,variantKey,refill,forms,unitKind,shade:attrs.some(a=>a.name==='Shade')?String(shade[1]).toUpperCase():'',ambiguousSize,eligible:!!familyName&&base.length>=5&&attrs.length>0&&!ambiguousSize&&!/\bgift|\bset\b|\bpaket\b/i.test(base)};
}
function catalogIdentityConflicts_(sourceName,targetName,targetAttributes) {
  const a=catalogIdentity_(sourceName),b=catalogIdentity_(targetName),attrs=targetAttributes||[],s=attrs.find(x=>/^(shade|nomor shade|warna|tone)$/i.test(x.name)),shade=(s&&String(s.value).match(/^[A-Za-z]{0,3}\d+(?:[A-Za-z](?=\s|$))?/)?.[0])||b.shade,issues=[];
  const shadeKey=x=>String(x).replace(/^([A-Za-z]*?)0+(?=\d)/,'$1').toUpperCase();
  if(a.shade&&shade&&shadeKey(a.shade)!==shadeKey(shade))issues.push('Nomor shade berbeda: '+a.shade+' dan '+shade);
  if(a.refill!==b.refill)issues.push('Kemasan refill berbeda dengan produk lengkap');
  if((/lip\s*cream|ink[ -]?matte/i.test(sourceName)&&/lip\s*tint|ink[ -]?gloss/i.test(targetName))||(/lip\s*tint|ink[ -]?gloss/i.test(sourceName)&&/lip\s*cream|ink[ -]?matte/i.test(targetName)))issues.push('Jenis lip cream berbeda dari lip tint');
  const measure=v=>{const m=String(v||'').match(/(\d+(?:[.,]\d+)?)\s*(ml|kg|gr|gram|g|l)\b/i);if(!m)return null;const u=m[2].toLowerCase();return Number(m[1].replace(',','.'))*(u==='l'||u==='kg'?1000:1);};
  ['Volume','Berat Isi'].forEach(n=>{const source=a.attrs.find(x=>x.name===n),stored=attrs.find(x=>x.name===n)||b.attrs.find(x=>x.name===n);if(source&&stored&&measure(source.value)!==null&&measure(stored.value)!==null&&measure(source.value)!==measure(stored.value))issues.push('Ukuran berbeda: '+source.value+' dan '+stored.value);});
  const sourceKinds=a.attrs.filter(x=>x.name==='Volume'||x.name==='Berat Isi').map(x=>x.name),targetKinds=attrs.concat(b.attrs).filter(x=>x.name==='Volume'||x.name==='Berat Isi').map(x=>x.name);if(sourceKinds.length&&targetKinds.length&&!sourceKinds.some(x=>targetKinds.includes(x)))issues.push('Jenis ukuran berbeda: volume dan berat');
  return issues;
}
