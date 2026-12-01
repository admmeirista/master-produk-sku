/**
 * Registrasi produk satu alur 3 tahap: 1 Identifikasi Produk → 2 Varian & Barcode → 3 Kemasan & Logistik (opsional).
 *
 * Satu kali simpan menyimpan Parent, seluruh Child SKU + atribut, barcode, kemasan, dan dimensi dalam SATU transaksi
 * (withLock_ + staging + jurnal): tidak pernah tersimpan setengah. Tanpa approval. "Simpan Draft" → status DRAFT.
 * User tidak mengisi kode: Parent SKU (PRD000001, urut global) dan Child SKU (PRD000001-001, urut per parent) dialokasikan
 * server di dalam lock dan PERMANEN sejak dialokasikan. Brand, kategori, GTIN, nama, kemasan tidak membentuk SKU.
 */

function productRefs_(p) {
  const b = db_('MASTER_BRANDS').byId(p.BrandID) || {};
  const c = db_('MASTER_CATEGORIES').byId(p.CategoryID) || {};
  return { brand: { id: b.BrandID, name: b.BrandName, status: b.Status }, category: { id: c.CategoryID, name: c.CategoryName, path: catIsShopee_(c) ? catShortPath_(c) : '', shopeeId: catIsShopee_(c) ? c.ExternalID : '', status: c.Status } };
}

/**
 * Detail produk untuk tampilan (baca saja), di-cache per versi data: versi naik otomatis setiap ada perubahan pada
 * tab data produk, jadi cache tidak pernah menampilkan data lama. Penyimpanan selalu memakai productDetail_ langsung.
 */
function productDetailCached_(id) {
  const key = 'pd1:' + dataVersion_() + ':' + id;
  const hit = cacheGetBig_(key);
  if (hit) return hit;
  const d = productDetail_(id);
  cachePutBig_(key, d);
  return d;
}

function productDetail_(id) {
  const p = db_('MASTER_PRODUCTS').byId(id);
  if (!p || p.Status === STATUS.DELETED) throw new AppError('Produk tidak ditemukan atau sudah dihapus', [], 'NOT_FOUND');
  const convs = groupBy_(
    db_('UNIT_CONVERSIONS')
      .filter((c) => c.ProductID === id && c.Status !== STATUS.DELETED)
      .sort((a, b) => (b.IsBaseUnit ? 1 : 0) - (a.IsBaseUnit ? 1 : 0) || a.SortOrder - b.SortOrder),
    'VariantID',
  );
  const attrs = attributesByVariant_(id);
  const dims = dimensionsByVariant_(id);
  const ext = {};
  db_('EXTERNAL_SKU_MAPPINGS')
    .filter((m) => m.ProductID === id && m.IsActive)
    .forEach((m) => {
      const vid = m.VariantID || (db_('UNIT_CONVERSIONS').byId(m.ConversionID) || {}).VariantID;
      (ext[vid] = ext[vid] || []).push({ system: m.System, sku: m.ExternalSku, conversionId: m.ConversionID || '', status: m.MappingStatus });
    });
  const variants = db_('PRODUCT_VARIANTS')
    .filter((v) => v.ProductID === id)
    .sort((a, b) => a.SortOrder - b.SortOrder)
    .map((v) => variantView_(v, convs[v.VariantID], attrs[v.VariantID] || [], ext[v.VariantID], dims[v.VariantID], p));
  const refs = productRefs_(p);
  return {
    id: p.ProductID,
    productCode: p.ProductCode,
    parentSku: p.ProductCode,
    displayName: buildSkuName(refs.brand.name, p.ProductName, [], []),
    skuFrozen: true, // SKU tidak pernah dihitung ulang (v6)
    packagingComplete: variants.filter((v) => v.status === STATUS.ACTIVE || v.status === STATUS.DRAFT).every((v) => v.packagingComplete),
    productNo: p.ProductCode,
    legacyCode: p.LegacyCode || '',
    name: p.ProductName,
    baseUnit: p.BaseUnit,
    hasVariants: p.HasVariants,
    status: p.Status,
    version: p.Version,
    createdBy: p.CreatedBy,
    createdAt: p.CreatedAt,
    updatedBy: p.UpdatedBy,
    updatedAt: p.UpdatedAt,
    brand: refs.brand,
    category: refs.category,
    description: p.Description || '',
    imageUrl: p.ImageUrl || '',
    dataSource: p.DataSource || '',
    stockable: false, // Parent SKU tidak pernah menyimpan saldo stok
    variants,
  };
}

/** Ringkasan untuk audit log (sebelum/sesudah). */
function productAuditSummary_(d) {
  return {
    name: d.name,
    productCode: d.productCode,
    brand: d.brand.name,
    category: d.category.name,
    baseUnit: d.baseUnit,
    status: d.status,
    variants: d.variants.map((v) => ({
      sku: v.sku,
      name: v.skuName,
      baseUnit: v.baseUnit,
      dimensions: v.dimensions.map((x) => `${x.unit} ${x.lengthCm || '-'}×${x.widthCm || '-'}×${x.heightCm || '-'} cm ${x.grossWeightGrams || '-'} g`),
      attributes: v.attributes.map((a) => a.name + '=' + a.value).join(', '),
      status: v.status,
      gtin: v.gtin,
      internal: v.internalBarcode,
      units: v.conversions.filter((c) => !c.isBaseUnit).map((c) => `${c.unitName}=${c.factor} ${c.containsUnit} (${c.baseUnitEquivalent})${c.sku ? ' ' + c.sku : ''}${c.status !== STATUS.ACTIVE ? ' ' + c.status : ''}`),
    })),
  };
}

/**
 * Indeks direktori (satu baris per produk + teks pencarian). Dibangun dari batch read seluruh tabel terkait,
 * lalu disimpan di CacheService per versi data — halaman Direktori tidak membaca ulang semua sheet setiap kali dibuka.
 * Setiap baris membawa ringkasan Kode SKU Produk (v) & foto, sehingga daftar varian & thumbnail tampil tanpa panggilan
 * server tambahan.
 */
function productIndex_() {
  const key = 'dir5:' + dataVersion_();
  const cached = cacheGetBig_(key);
  if (cached) return cached;
  const brands = indexBy_(db_('MASTER_BRANDS').rows(), 'BrandID');
  const cats = indexBy_(db_('MASTER_CATEGORIES').rows(), 'CategoryID');
  const stats = {};
  const st = (pid) => (stats[pid] = stats[pid] || { variants: 0, active: 0, withBarcode: 0, withPhoto: 0, withWeight: 0, skus: 0, packs: 0, text: '', v: [], img: '' });
  // berat satuan dasar per varian (kelengkapan "disarankan")
  const weighed = {};
  const baseOf = {};
  db_('MASTER_PRODUCTS').rows().forEach((p) => (baseOf[p.ProductID] = p.BaseUnit));
  db_('PRODUCT_DIMENSIONS')
    .rows()
    .forEach((d) => Number(d.GrossWeightGrams) > 0 && (weighed[d.VariantID + '|' + d.PackagingUnit] = 1));
  db_('PRODUCT_VARIANTS')
    .rows()
    .slice()
    .sort((a, b) => (Number(a.SortOrder) || 0) - (Number(b.SortOrder) || 0))
    .forEach((v) => {
      const s = st(v.ProductID);
      if (v.Status !== STATUS.DELETED) {
        s.v.push({ id: v.VariantID, sku: v.SKU, name: variantDisplayName_(v), gtin: v.GTIN || '', internal: v.InternalBarcode || '', status: v.Status, hasWeight:!!weighed[v.VariantID+'|'+(v.BaseUnit||baseOf[v.ProductID]||'PCS')], img: v.ImageUrl || '', fid: v.ImageFileId || '', ps: v.PhotoStatus || '', pn: v.PhotoNote || '', pa: v.PhotoAssignee || '', pb: v.PhotoBy || '', pt: v.PhotoAt || '', attrs: (Array.isArray(v.VariantAttributes) ? v.VariantAttributes : []).map((a) => [a.name, a.value]) });
        if (!s.img && v.ImageUrl) s.img = v.ImageUrl;
      }
      s.variants++;
      const live = v.Status === STATUS.ACTIVE || v.Status === STATUS.DRAFT;
      if (live) s.active++;
      if (live && (v.GTIN || v.InternalBarcode)) s.withBarcode++; // sisanya = "GTIN belum didata"
      if (live && v.ImageUrl) s.withPhoto++;
      if (live && weighed[v.VariantID + '|' + (v.BaseUnit || baseOf[v.ProductID] || 'PCS')]) s.withWeight++;
      if (v.SKU) s.skus++;
      s.text += ' ' + [v.SKU, v.GTIN, v.InternalBarcode, v.VariantName, normalizeName(v.ProductSKUName), normalizeName(v.NameOverride)].join(' ');
    });
  db_('UNIT_CONVERSIONS')
    .rows()
    .forEach((c) => {
      if (c.IsBaseUnit || c.Status === STATUS.DELETED) return;
      const s = st(c.ProductID);
      if (c.Status === STATUS.ACTIVE) s.packs++;
      if (c.SKU) s.skus++;
      s.text += ' ' + [c.SKU, c.GTIN, c.InternalBarcode].join(' ');
    });
  db_('VARIANT_BARCODES')
    .rows()
    .forEach((b) => b.ProductID && (st(b.ProductID).text += ' ' + b.Code));
  db_('EXTERNAL_SKU_MAPPINGS')
    .rows()
    .forEach((m) => {if(m.ProductID&&m.IsActive){const s=st(m.ProductID);s.text+=' '+m.ExternalSku;const v=s.v.find(v=>v.id===m.VariantID||v.sku===m.InternalSku);if(v)(v.aliases||(v.aliases=[])).push(m.ExternalSku);}});
  const rows = db_('MASTER_PRODUCTS')
    .filter((p) => p.Status !== STATUS.DELETED)
    .map((p) => {
      const s = stats[p.ProductID] || { variants: 0, active: 0, withBarcode: 0, withPhoto: 0, withWeight: 0, skus: 0, packs: 0, text: '', v: [], img: '' };
      // Wajib (brand, kategori, nama, SKU) selalu terpenuhi untuk produk terdaftar. Disarankan: barcode, foto, berat.
      const needs = [];
      if (s.active && s.withBarcode < s.active) needs.push('GTIN');
      if (s.active && s.withPhoto < s.active) needs.push('Foto');
      if (s.active && s.withWeight < s.active) needs.push('Berat');
      const b = brands[p.BrandID] || {};
      const c = cats[p.CategoryID] || {};
      return {
        id: p.ProductID,
        productCode: p.ProductCode,
        legacyCode: p.LegacyCode || '',
        productNoNum: p.ProductNo,
        name: p.ProductName,
        displayName: buildSkuName(b.BrandName || '', p.ProductName, [], []),
        img: p.ImageUrl || s.img,
        parentImg:p.ImageUrl||'',
        v: s.v,
        baseUnit: p.BaseUnit,
        hasVariants: p.HasVariants,
        status: p.Status,
        updatedAt: p.UpdatedAt,
        brandId: p.BrandID,
        brandName: b.BrandName,
        categoryId: p.CategoryID,
        categoryName: c.CategoryName,
        variantCount: s.variants,
        activeVariants: s.active,
        withBarcode: s.withBarcode,
        skuCount: s.skus,
        packCount: s.packs,
        complete: s.active > 0 && s.withBarcode === s.active,
        withPhoto: s.withPhoto,
        withWeight: s.withWeight,
        needs,
        q: ((p.NameKey || '') + ' ' + normalizeName(b.BrandName) + ' ' + (p.ProductCode || '') + ' ' + (p.LegacyCode || '') + ' ' + s.text).toUpperCase(),
      };
    });
  cachePutBig_(key, rows);
  return rows;
}

function productListCached_(f) {
  const key='pl1:'+dataVersion_()+':'+shopeeSignature_(f||{}),hit=cacheGetBig_(key);
  if(hit)return hit;
  const result=productList_(f);cachePutBig_(key,result);return result;
}
function productList_(f) {
  f = f || {};
  if(f.view==='skus')return productSkuList_(f);
  const q = cleanText(f.search);
  const qn = normalizeName(q).toUpperCase();
  const qu = q.toUpperCase();
  let rows = productIndex_()
    .filter((r) => (f.status === 'all' || !f.status ? true : r.status === f.status))
    .filter((r) => (!f.brandId || r.brandId === f.brandId) && (!f.categoryId || r.categoryId === f.categoryId))
    .filter((r) => {
      const n = r.needs || [];
      switch (f.completeness) {
        case 'incomplete': return !r.complete; // tanpa GTIN / barcode
        case 'nophoto': return n.indexOf('Foto') >= 0;
        case 'noweight': return n.indexOf('Berat') >= 0;
        case 'enrich': return n.length > 0;
        case 'complete': return n.length === 0;
        case 'barcode': return r.complete;
        default: return true;
      }
    })
    .filter((r) => !q || r.q.indexOf(qn) >= 0 || r.q.indexOf(qu) >= 0);
  const key = { name: 'displayName', brand: 'brandName', category: 'categoryName', productNo: 'productNoNum', skus: 'skuCount' }[f.sort] || 'updatedAt';
  const dir = f.dir === 'asc' ? 1 : -1;
  rows.sort((a, b) => (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * dir);
  const page = paginate_(rows, f.page, Math.min(Number(f.pageSize) || 25, 200));
  // scan / ketik kode persis (GTIN, barcode internal, Kode SKU Produk) → langsung tampilkan SKU-nya, bukan produk induk
  const qx = q.replace(/\s+/g, '').toUpperCase();
  if (qx.length >= 4) {
    const hits = [];
    rows.forEach((r) =>
      (r.v || []).forEach((v) => {
        if (v.status === STATUS.DELETED) return;
        if (v.gtin === qx || v.internal === qx || String(v.sku || '').toUpperCase() === qx)
          hits.push(Object.assign({}, v, { productId: r.id, productCode: r.productCode, productName: r.displayName, categoryName: r.categoryName }));
      }),
    );
    page.skus = hits.slice(0, 20);
  }
  page.rows = page.rows.map((r) => {
    const o = Object.assign({}, r);
    delete o.q;
    return o;
  });
  return page;
}

/** SKU-level pagination: filters apply to the actual item, not all siblings of a matching parent. */
function productSkuList_(f){
  const q=normalizeName(cleanText(f.search)).toUpperCase(),raw=cleanText(f.search).toUpperCase(),rows=[];
  productIndex_().forEach(p=>{
    if(f.brandId&&p.brandId!==f.brandId||f.categoryId&&p.categoryId!==f.categoryId)return;
    (p.v||[]).forEach(v=>{
      const status=p.status===STATUS.ACTIVE?v.status:p.status;
      if(f.status&&f.status!=='all'&&status!==f.status)return;
      const text=[p.productCode,p.legacyCode,p.brandName,p.name,v.name,v.sku,v.gtin,v.internal,(v.attrs||[]).map(a=>a.join(' ')).join(' '),(v.aliases||[]).join(' ')].join(' ');
      if(raw&&text.toUpperCase().indexOf(raw)<0&&normalizeName(text).toUpperCase().indexOf(q)<0)return;
      const needs=[];if(!v.gtin&&!v.internal)needs.push('GTIN');if(!v.img&&!p.parentImg)needs.push('Foto');if(!v.hasWeight)needs.push('Berat');
      if(f.completeness==='incomplete'&&(v.gtin||v.internal)||f.completeness==='nophoto'&&needs.indexOf('Foto')<0||f.completeness==='noweight'&&needs.indexOf('Berat')<0||f.completeness==='enrich'&&!needs.length||f.completeness==='complete'&&needs.length||f.completeness==='barcode'&&!v.gtin&&!v.internal)return;
      rows.push(Object.assign({},v,{status,productId:p.id,productCode:p.productCode,productName:p.displayName,brandId:p.brandId,brandName:p.brandName,categoryName:p.categoryName,baseUnit:p.baseUnit,updatedAt:p.updatedAt,needs,img:v.img||p.parentImg,productNoNum:p.productNoNum}));
    });
  });
  const key={name:'name',brand:'brandName',productNo:'productNoNum',sku:'sku'}[f.sort]||'updatedAt',dir=f.dir==='asc'?1:-1;
  rows.sort((a,b)=>((a[key]>b[key]?1:a[key]<b[key]?-1:0)||String(a.sku).localeCompare(String(b.sku)))*dir);
  const page=paginate_(rows,f.page,Math.min(Number(f.pageSize)||50,50));page.view='skus';return page;
}

/**
 * Pratinjau di tahap 1 (tidak menulis apa pun): perkiraan Parent SKU berikutnya & nama parent. Nomor final
 * dialokasikan di dalam lock saat disimpan — bila pengguna lain menyimpan lebih dulu, nomor bergeser tetapi tetap unik.
 */
function parentPreview_(p) {
  const b = p && p.brandId ? db_('MASTER_BRANDS').byId(p.brandId) : null;
  const used = {};
  db_('MASTER_PRODUCTS')
    .rows()
    .forEach((x) => (used[String(x.ProductCode).toUpperCase()] = 1));
  let n = peekSeq_('product_no');
  while (used[padCode_(PRODUCT_CODE_PREFIX, n)]) n++;
  return { parentSku: padCode_(PRODUCT_CODE_PREFIX, n), estimated: true, displayName: b ? buildSkuName(b.BrandName, p.name, [], []) : cleanText(p && p.name) };
}

/** Perbarui Nama Produk SKU otomatis setelah nama brand berubah (override & SKU tidak disentuh). */
function refreshSkuNames_(brandId) {
  const S = getSettings_();
  const b = db_('MASTER_BRANDS').byId(brandId);
  if (!b) return 0;
  const prods = indexBy_(db_('MASTER_PRODUCTS').filter((p) => p.BrandID === brandId), 'ProductID');
  let n = 0;
  db_('PRODUCT_VARIANTS')
    .filter((v) => prods[v.ProductID])
    .forEach((v) => {
      const g = buildSkuName(b.BrandName, prods[v.ProductID].ProductName, v.VariantAttributes || [], S.attribute_types);
      if (g !== v.ProductSKUName) {
        db_('PRODUCT_VARIANTS').update(v, { ProductSKUName: g, UpdatedAt: now_() });
        n++;
      }
    });
  return n;
}

/** Pencarian ringkas untuk searchable dropdown produk. */
function productSearch_(q) {
  return productList_({ search: q, status: 'all', pageSize: 20, sort: 'name', dir: 'asc' }).rows.map((r) => ({ id: r.id, name: r.name, code: r.productCode, brandName: r.brandName, status: r.status }));
}

/** Nama produk identik / mirip pada brand yang sama — PERINGATAN, tidak pernah digabung otomatis. */
function similarProducts_(name, brandId, exceptId) {
  if (!cleanText(name) || cleanText(name).length < 3) return [];
  const threshold = Number(getSettings_().fuzzy_threshold) || 0.82;
  const key = normalizeName(name);
  return db_('MASTER_PRODUCTS')
    .filter((p) => p.ProductID !== exceptId && p.Status !== STATUS.DELETED && (!brandId || p.BrandID === brandId))
    .map((p) => {
      const exact = p.NameKey === key;
      return { p, exact, score: exact ? 1 : nameSimilarity(name, p.ProductName) };
    })
    .filter((x) => x.exact || x.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => ({
      id: x.p.ProductID,
      productCode: x.p.ProductCode,
      name: x.p.ProductName,
      status: x.p.Status,
      score: x.score,
      message: x.exact ? `Kemungkinan duplikat: nama sama dengan "${x.p.ProductName}" (${x.p.ProductCode})` : `Kemungkinan duplikat: nama mirip ${Math.round(x.score * 100)}% dengan "${x.p.ProductName}" (${x.p.ProductCode})`,
    }));
}

function productCheck_(p) {
  return { similar: similarProducts_(p.name, p.brandId, p.productId) };
}

/**
 * Simpan produk baru / perubahan produk. opts.dryRun = validasi penuh tanpa menulis (pratinjau ringkasan).
 * input: { productId?, version?, brandId, categoryId, name, baseUnit, hasVariants, acknowledgeSimilar,
 *          variants: [{ id?, name, attributes:[{name,value}], status, barcode:{mode,code}, barcodeChangeReason,
 *                       conversions: [{ id?, unitName, factor, containsUnit, isTradeItem, status, barcode, barcodeChangeReason }] }] }
 */
function productSave_(user, input, opts) {
  opts = opts || {};
  input = input || {};
  const S = getSettings_();
  const errs = [];
  const err = (path, message, code) => errs.push({ path, message, code: code || 'INVALID' });
  const P = db_('MASTER_PRODUCTS');
  const V = db_('PRODUCT_VARIANTS');
  const C = db_('UNIT_CONVERSIONS');
  const existing = input.productId ? P.byId(input.productId) : null;
  if (input.productId && (!existing || existing.Status === STATUS.DELETED)) throw new AppError('Produk tidak ditemukan atau sudah dihapus', [], 'NOT_FOUND');
  if (existing && input.version !== undefined && input.version !== null && Number(input.version) !== existing.Version)
    throw new AppError('Produk ini baru saja diubah oleh pengguna lain. Muat ulang lalu ulangi perubahan Anda.', [], 'STALE_VERSION');
  const collect = (fn) => {
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      (e.details.length ? e.details : [{ path: '', message: e.message }]).forEach((d) => err(d.path, d.message, d.code));
      return null;
    }
  };

  // ---------------- Tahap 1: identifikasi produk (Parent)
  const name = properCase(input.name); // diketik huruf kecil semua → huruf awal kapital
  if (name.length < 3) err('name', 'Nama produk parent minimal 3 karakter');
  if (name.length > 120) err('name', 'Nama produk parent maksimal 120 karakter');
  const brandId = input.brandId || (existing && existing.BrandID);
  const categoryId = input.categoryId || (existing && existing.CategoryID);
  const brand = existing && brandId === existing.BrandID ? db_('MASTER_BRANDS').byId(brandId) : collect(() => activeBrand_(brandId));
  const cat = existing && categoryId === existing.CategoryID ? db_('MASTER_CATEGORIES').byId(categoryId) : collect(() => activeCategory_(categoryId));
  const dbVariants = existing ? V.filter((v) => v.ProductID === existing.ProductID) : [];
  // satuan dasar default produk (tiap Child SKU boleh override di tahap Kemasan & Logistik)
  const baseUnit = normalizeUnit(input.baseUnit) || (existing && existing.BaseUnit) || '';
  if (!baseUnit) err('baseUnit', 'Pilih satuan dasar');
  else if ((!existing || baseUnit !== existing.BaseUnit) && (S.base_units || []).indexOf(baseUnit) < 0) err('baseUnit', `Satuan dasar ${baseUnit} tidak ada di daftar (tambahkan di Settings)`);

  // ---------------- Tahap 2: varian & barcode
  const newCount = (input.variants || []).filter((v) => !v.id).length;
  if (!dbVariants.length && !newCount) err('variants', 'Minimal satu Child SKU');
  if (newCount + dbVariants.length > MAX_VARIANTS) err('variants', `Maksimal ${MAX_VARIANTS} Child SKU per produk`);
  const newStatus = existing ? (existing.Status === STATUS.DRAFT ? STATUS.DRAFT : STATUS.ACTIVE) : input.saveAsDraft ? STATUS.DRAFT : STATUS.ACTIVE;
  if (existing && existing.Status === STATUS.ARCHIVED) err('status', 'Produk berstatus Diarsipkan hanya untuk referensi historis dan tidak dapat diubah.');
  const description = input.description === undefined && existing ? existing.Description || '' : cleanText(input.description).slice(0, 1000);
  const imageUrl = cleanText(input.imageUrl);
  if (imageUrl && !/^https:\/\/[^\s]+$/.test(imageUrl)) err('imageUrl', 'URL gambar harus diawali https://');
  const ctx = { err, dbVariants, baseUnit, newStatus, brandName: brand ? brand.BrandName : '', parentName: name, types: S.attribute_types, baseUnits: S.base_units };
  const vplans = planVariants_(input, ctx).filter(Boolean);

  // ---------------- Tahap 3: kemasan & logistik (opsional)
  vplans.forEach((vp) => (vp.convs = planConversions_(vp, ctx)));
  if (existing) {
    const activeLeft =
      dbVariants.filter((v) => {
        const vp = vplans.find((x) => x.dbv && x.dbv.VariantID === v.VariantID);
        return [STATUS.ACTIVE, STATUS.DRAFT].indexOf(vp ? vp.status : v.Status) >= 0;
      }).length + vplans.filter((x) => !x.dbv && [STATUS.ACTIVE, STATUS.DRAFT].indexOf(x.status) >= 0).length;
    if (!activeLeft && existing.Status === STATUS.ACTIVE) err('variants', 'Minimal satu Child SKU harus aktif. Untuk menghentikan produk, ubah status produknya.');
  }
  vplans.forEach((vp) => {
    const units = [vp.baseUnit].concat((vp.convs || []).filter((x) => x.status === STATUS.ACTIVE).map((x) => x.unitName));
    vp.dims = planDimensions_(vp, units, err);
    // satuan beli/jual (data v4, tidak lagi di formulir): input eksplisit divalidasi; nilai tersimpan yang kemasannya sudah tidak ada dikosongkan
    ['purchaseUnit', 'salesUnit'].forEach((k) => {
      if (!vp.inv[k] || units.indexOf(vp.inv[k]) >= 0) return;
      if (vp.invExplicit[k]) err(vp.path + '.' + k, `Satuan ${vp.inv[k]} belum didefinisikan sebagai kemasan Child SKU ini`);
      else vp.inv[k] = '';
    });
    // kemasan ber-identitas sendiri wajib punya barcode kemasan (bukan barcode Child SKU)
    (vp.convs || [])
      .filter((x) => x.isTradeItem && x.status === STATUS.ACTIVE && !x.kept)
      .forEach((x) => {
        const b = x.ic.barcode || {};
        const has = x.dbc && (x.dbc.GTIN || x.dbc.InternalBarcode);
        if (!has && b.mode !== 'gtin' && b.mode !== 'internal') err(x.path + '.barcode', `Kemasan ${x.unitName} dengan identitas sendiri wajib punya barcode kemasan (GTIN kemasan, atau barcode internal)`);
      });
  });

  // barcode yang sama dipakai dua kali di formulir
  const formCodes = {};
  vplans.forEach((vp) => {
    const vl = 'varian ' + (vp.i + 1) + ' (' + vp.name + ')';
    const list = [{ b: vp.iv.barcode, path: vp.path + '.barcode', label: vl }].concat((vp.convs || []).filter((x) => x.isTradeItem && !x.kept && x.status === STATUS.ACTIVE).map((x) => ({ b: x.ic.barcode, path: x.path + '.barcode', label: 'kemasan ' + x.unitName + ' ' + vl })));
    list.forEach((x) => {
      const code = x.b && x.b.mode === 'gtin' ? cleanBarcode(x.b.code) : '';
      if (!code) return;
      if (formCodes[code]) err(x.path, `Barcode ${code} juga dipakai ${formCodes[code]}. Setiap Child SKU/kemasan wajib punya barcode sendiri.`, 'DUPLICATE');
      else formCodes[code] = x.label;
    });
  });

  if (errs.length) throw new AppError('Periksa kembali isian (' + errs.length + ' masalah)', errs, 'VALIDATION_FAILED');

  const similar = similarProducts_(name, brand.BrandID, existing ? existing.ProductID : null);
  const nameChanged = !existing || normalizeName(name) !== existing.NameKey || brand.BrandID !== existing.BrandID;
  if (nameChanged && similar.length && !input.acknowledgeSimilar && !opts.dryRun)
    throw new AppError('Kemungkinan produk duplikat pada brand ini. Pilih Parent yang sudah ada untuk menambah varian, atau lanjutkan bila memang berbeda.', similar.map((s) => ({ path: 'name', message: s.message, code: 'SIMILAR', data: s })), 'SIMILAR_EXISTS');

  // ---------------- Terapkan (di memori; ditulis sekaligus oleh commitAll_)
  const ts = now_();
  const before = existing ? productAuditSummary_(productDetail_(existing.ProductID)) : null;
  const hasVariants = vplans.some((vp) => vp.attrs.length) || dbVariants.some((v) => !vplans.some((x) => x.dbv === v) && v.AttributeKey);
  let p;
  if (existing) {
    p = existing;
    const patch = { ProductName: name, NameKey: normalizeName(name), BrandID: brand.BrandID, CategoryID: cat.CategoryID, BaseUnit: baseUnit, HasVariants: hasVariants, Description: description, UpdatedBy: user.email, UpdatedAt: ts, Version: (p.Version || 1) + 1 };
    if (imageUrl) patch.ImageUrl = imageUrl;
    P.update(p, patch);
  } else {
    const pc = allocateProductCode_();
    p = P.insert({
      ProductID: uuid_(),
      ProductNo: pc.no,
      BrandID: brand.BrandID,
      CategoryID: cat.CategoryID,
      ProductName: name,
      NameKey: normalizeName(name),
      ProductCode: pc.code,
      BaseUnit: baseUnit,
      HasVariants: hasVariants,
      Status: newStatus,
      CreatedBy: user.email,
      CreatedAt: ts,
      UpdatedBy: user.email,
      UpdatedAt: ts,
      Version: 1,
      LegacyCode: '',
      Description: description,
      ImageUrl: imageUrl,
      DataSource: cleanText(input.dataSource).slice(0, 200),
      ParentCode: '',
    });
    recordLifecycle_(user, 'product', p.ProductID, p.ProductID, '', newStatus, 'Registrasi');
  }
  // nama brand / parent berubah → nama otomatis Child SKU yang tidak dikirim formulir ikut diperbarui
  dbVariants
    .filter((v) => !vplans.some((x) => x.dbv === v))
    .forEach((v) => {
      const g = buildSkuName(brand.BrandName, name, v.VariantAttributes || [], S.attribute_types);
      if (g !== v.ProductSKUName) V.update(v, { ProductSKUName: g, UpdatedAt: ts });
    });
  const bcErrs = [];
  let order = dbVariants.reduce((m, v) => Math.max(m, v.SortOrder || 0), 0);
  vplans.forEach((vp) => {
    let v = vp.dbv;
    const named = { ProductSKUName: vp.generated, NameOverride: vp.override, NameOverrideReason: vp.overrideReason, ImageUrl: vp.imageUrl, ImageFileId: vp.imageFileId };
    if (!v) {
      v = V.insert(
        Object.assign(
          {
            VariantID: uuid_(),
            ProductID: p.ProductID,
            VariantCode: '',
            VariantName: vp.name,
            VariantAttributes: vp.attrs,
            AttributeKey: vp.key,
            SKU: '',
            GTIN: '',
            InternalBarcode: '',
            IsDefault: !vp.attrs.length,
            Status: vp.status,
            SortOrder: ++order,
            CreatedBy: user.email,
            CreatedAt: ts,
            UpdatedAt: ts,
            Stockable: 'STOCKABLE',
            BatchTracking: vp.inv.batchTracking,
            ExpiryTracking: vp.inv.expiryTracking,
            ShelfLifeMonths: vp.inv.shelfLifeMonths,
            PurchaseUnit: vp.inv.purchaseUnit,
            SalesUnit: vp.inv.salesUnit,
            BaseUnit: vp.baseUnit,
          },
          named,
        ),
      );
      writeAttributes_(v, vp.attrs);
      C.insert({ ConversionID: uuid_(), VariantID: v.VariantID, ProductID: p.ProductID, UnitName: vp.baseUnit, ConversionFactor: 1, ContainsUnit: vp.baseUnit, BaseUnitEquivalent: 1, IsBaseUnit: true, IsTradeItem: false, SKU: '', GTIN: '', InternalBarcode: '', Status: STATUS.ACTIVE, SortOrder: 0, CreatedAt: ts, UpdatedAt: ts });
    } else {
      const patch = {};
      if (v.VariantName !== vp.name) patch.VariantName = vp.name;
      if (v.Status !== vp.status) {
        patch.Status = vp.status;
        recordLifecycle_(user, 'variant', v.VariantID, p.ProductID, v.Status, vp.status, vp.iv.statusReason || 'Diubah lewat edit produk');
      }
      const inv = Object.assign({ BatchTracking: vp.inv.batchTracking, ExpiryTracking: vp.inv.expiryTracking, ShelfLifeMonths: vp.inv.shelfLifeMonths, PurchaseUnit: vp.inv.purchaseUnit, SalesUnit: vp.inv.salesUnit, BaseUnit: vp.baseUnit }, named);
      Object.keys(inv).forEach((k) => (inv[k] === null || inv[k] === undefined ? '' : inv[k]) !== (v[k] === null || v[k] === undefined ? '' : v[k]) && (patch[k] = inv[k]));
      if ((v.AttributeKey || '') !== vp.key) Object.assign(patch, { VariantAttributes: vp.attrs, AttributeKey: vp.key, IsDefault: !vp.attrs.length });
      const oldName = variantDisplayName_(v);
      if (Object.keys(patch).length) V.update(v, Object.assign(patch, { UpdatedAt: ts }));
      if (patch.AttributeKey !== undefined) writeAttributes_(v, vp.attrs);
      if (patch.BaseUnit !== undefined) C.filter((c) => c.VariantID === v.VariantID && c.IsBaseUnit).forEach((c) => C.update(c, { UnitName: vp.baseUnit, ContainsUnit: vp.baseUnit, UpdatedAt: ts }));
      if (patch.NameOverride !== undefined) audit_(user.email, 'variant.rename', 'variant', v.VariantID, { name: oldName }, { name: vp.override || vp.generated }, { reason: vp.overrideReason || 'Kembali ke nama otomatis', productId: p.ProductID, sku: v.SKU });
    }
    const vb = applyBarcode_(user, vp.iv.barcode, { productId: p.ProductID, variantId: v.VariantID }, v, vp.iv.barcodeChangeReason, vp.path + '.barcode', 'Child SKU ' + name + ' ' + vp.name, bcErrs);
    if (vb) V.update(v, { GTIN: vb.gtin, InternalBarcode: vb.internal, UpdatedAt: ts });
    vp.v = v;

    let corder = 0;
    (vp.convs || []).forEach((x) => {
      let c = x.dbc;
      const fields = { UnitName: x.unitName, ConversionFactor: x.factor, ContainsUnit: x.containsUnit, BaseUnitEquivalent: x.baseUnitEquivalent, IsTradeItem: x.isTradeItem, Status: x.status, SortOrder: ++corder };
      if (!c) {
        if (x.status !== STATUS.ACTIVE) return; // baris baru yang langsung dihapus di formulir
        c = C.insert(Object.assign({ ConversionID: uuid_(), VariantID: v.VariantID, ProductID: p.ProductID, IsBaseUnit: false, SKU: '', GTIN: '', InternalBarcode: '', CreatedAt: ts, UpdatedAt: ts, EffectiveFrom: ts }, fields));
        x.dbc = c;
      } else if (!x.kept) {
        const changed = Object.keys(fields).some((k) => fields[k] !== c[k]);
        if (changed && (c.ConversionFactor !== x.factor || c.ContainsUnit !== x.containsUnit) && x.status === STATUS.ACTIVE) {
          // perubahan isi kemasan yang sudah tersimpan → histori dengan tanggal efektif
          db_('PACKAGING_HISTORY').insert({ HistoryID: uuid_(), ConversionID: c.ConversionID, VariantID: v.VariantID, ProductID: p.ProductID, UnitName: x.unitName, OldFactor: c.ConversionFactor, NewFactor: x.factor, OldContainsUnit: c.ContainsUnit, NewContainsUnit: x.containsUnit, OldEquivalent: c.BaseUnitEquivalent, NewEquivalent: x.baseUnitEquivalent, EffectiveFrom: ts, ChangedBy: user.email, Reason: cleanText(x.ic.changeReason) || 'Edit produk' });
          fields.EffectiveFrom = ts;
        }
        if (changed) C.update(c, Object.assign(fields, { UpdatedAt: ts }));
      }
      if (x.kept) return;
      if (x.isTradeItem && x.status === STATUS.ACTIVE) {
        const cb = applyBarcode_(user, x.ic.barcode, { productId: p.ProductID, variantId: v.VariantID, conversionId: c.ConversionID }, c, x.ic.barcodeChangeReason, x.path + '.barcode', 'Kemasan ' + x.unitName + ' ' + name, bcErrs);
        if (cb) C.update(c, { GTIN: cb.gtin, InternalBarcode: cb.internal, UpdatedAt: ts });
      }
    });
    writeDimensions_(user, v, vp.dims, ts);
  });
  if (bcErrs.length) throw new AppError('Periksa kembali barcode (' + bcErrs.length + ' masalah)', bcErrs, 'VALIDATION_FAILED');
  syncSkus_(p, vplans, ts);

  const after = productDetail_(p.ProductID);
  if (opts.dryRun) return Object.assign(after, { dryRun: true, similar });
  audit_(user.email, existing ? 'product.update' : 'product.create', 'product', p.ProductID, before, productAuditSummary_(after));
  return after;
}

/**
 * Alokasi Child SKU (PRD000001-001, …) untuk Child SKU & kemasan ber-identitas yang belum punya SKU — tidak bergantung
 * pada barcode. SKU yang sudah ada tidak pernah diubah (koreksi GTIN hanya mengganti barcode; histori tercatat).
 */
function syncSkus_(p, vplans, ts) {
  const V = db_('PRODUCT_VARIANTS');
  const C = db_('UNIT_CONVERSIONS');
  const owner = skuOwnerMap_();
  const order = (vplans || []).map((x) => x.v && x.v.VariantID);
  V.filter((v) => v.ProductID === p.ProductID && !v.SKU)
    .sort((a, b) => order.indexOf(a.VariantID) - order.indexOf(b.VariantID) || a.SortOrder - b.SortOrder)
    .forEach((v) => {
      const sku = allocateChildSku_(p, owner);
      V.update(v, { SKU: sku, UpdatedAt: ts });
      owner[sku.toUpperCase()] = p.ProductName;
    });
  C.filter((c) => c.ProductID === p.ProductID && !c.IsBaseUnit && c.IsTradeItem && c.Status === STATUS.ACTIVE && !c.SKU).forEach((c) => {
    const sku = allocateChildSku_(p, owner);
    C.update(c, { SKU: sku, UpdatedAt: ts });
    owner[sku.toUpperCase()] = p.ProductName + ' (kemasan ' + c.UnitName + ')';
  });
}

/**
 * Terapkan pilihan barcode ke target (varian / kemasan). Mengembalikan {gtin, internal} baru, atau null bila
 * tidak berubah. Error dikumpulkan ke errs (bukan dilempar) agar semua masalah tampil sekaligus.
 */
function applyBarcode_(user, input, target, rec, reason, path, notes, errs) {
  input = input || { mode: 'none' };
  const cur = rec.GTIN || rec.InternalBarcode || '';
  const curType = rec.GTIN ? 'gtin' : rec.InternalBarcode ? 'internal' : 'none';
  const code = cleanBarcode(input.code);
  const mode = input.mode || 'none';
  if (cur && ((mode === curType && code === cur) || (mode === 'internal' && curType === 'internal' && !code))) return null;
  if (!cur && mode === 'none') return null;
  if (cur && cleanText(reason).length < 5) {
    errs.push({ path, message: `Barcode ${cur} sudah tersimpan. Isi alasan perubahan (min. 5 karakter) untuk menggantinya.`, code: 'REASON_REQUIRED' });
    return null;
  }
  try {
    if (cur) retireBarcode_(user, cur, cleanText(reason));
    if (mode === 'none') return { gtin: '', internal: '' };
    const b = attachBarcode_(user, input, target, path, notes, cur ? cleanText(reason) : 'registrasi');
    if (cur) audit_(user.email, 'barcode.change', target.bundleId ? 'bundle' : target.conversionId ? 'conversion' : 'variant', target.bundleId || target.conversionId || target.variantId, { code: cur }, { code: b.Code }, { reason: cleanText(reason), productId: target.productId });
    return b.BarcodeType === 'GTIN' ? { gtin: b.Code, internal: '' } : { gtin: '', internal: b.Code };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    (e.details.length ? e.details : [{ path, message: e.message }]).forEach((d) => errs.push({ path: d.path || path, message: d.message, code: d.code || e.code, data: d.data }));
    return null;
  }
}

function touchProduct_(user, productId) {
  const p = db_('MASTER_PRODUCTS').byId(productId);
  if (p) db_('MASTER_PRODUCTS').update(p, { UpdatedBy: user.email, UpdatedAt: now_(), Version: (p.Version || 1) + 1 });
}

function productAudit_(id) {
  const variantIds = {};
  db_('PRODUCT_VARIANTS')
    .filter((v) => v.ProductID === id)
    .forEach((v) => (variantIds[v.VariantID] = 1));
  return db_('AUDIT_LOGS')
    .filter((a) => a.EntityID === id || variantIds[a.EntityID] || (a.MetaJson && a.MetaJson.productId === id))
    .reverse()
    .slice(0, 100)
    .map(auditView_);
}

function auditView_(a) {
  return { id: a.LogID, createdAt: a.CreatedAt, actor: a.Actor, action: a.Action, entityType: a.EntityType, entityId: a.EntityID, before: a.BeforeJson, after: a.AfterJson, meta: a.MetaJson };
}
