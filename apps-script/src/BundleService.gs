/**
 * Multipack & Bundle (Bill of Materials).
 *   Type A — konversi kemasan (UNIT_CONVERSIONS): BUKAN bundle, tidak wajib SKU baru.
 *   Type B — MULTIPACK  : 1 Child SKU × N dijual dengan identitas sendiri (SKU MP000001).
 *   Type C — MIXED      : beberapa Child SKU berbeda (SKU BD000001).
 *          — REQUEST_MIX: customer memilih isi dari daftar komponen; komposisi AKTUAL dipilih saat pemenuhan pesanan.
 * StockMode VIRTUAL  → non-stockable: tidak punya saldo sendiri, stok dihitung dari komponen (tanpa double counting).
 * StockMode PREASSEMBLED → stockable: benar-benar dirakit & disimpan sebagai barang terpisah; perakitan dijalankan
 *   oleh sistem inventory (aplikasi ini hanya menyimpan definisinya).
 * Komponen selalu Child SKU (bukan bundle) → BOM tidak mungkin bersiklus.
 */

const BUNDLE_TYPES = { MULTIPACK: 'Paket Produk Sama', MIXED: 'Paket Kombinasi', REQUEST_MIX: 'Paket Pilih Sendiri' };
/** Semua jalur registrasi memakai namespace dan lebar yang sama, di dalam transaksi terkunci. */
function bundleAllocateSku_(type) {
  if(!['MULTIPACK','MIXED','REQUEST_MIX'].includes(type))throw new AppError('Jenis paket tidak valid.');
  const prefix=type==='MULTIPACK'?MULTIPACK_PREFIX:BUNDLE_PREFIX,counter=type==='MULTIPACK'?'multipack_no':'bundle_no';
  const pattern=new RegExp('^'+prefix+'(\\d+)$','i');
  const max=db_('BUNDLE_MASTERS').rows().reduce((n,b)=>{const m=String(b.BundleSKU||'').match(pattern);return m?Math.max(n,Number(m[1])):n;},0);
  if(nextSeq_(counter,0)<=max)setSeq_(counter,max+1);
  const number=nextSeq_(counter);
  if(!Number.isSafeInteger(number)||number<1||number>999999)throw new AppError('Nomor '+prefix+' enam digit sudah penuh.');
  return padCode_(prefix,number);
}
function bundleListCached_(f){const key='bli6:'+dataVersion_();let rows=cacheGetBig_(key);if(!rows){rows=bundleListRows_();cachePutBig_(key,rows);}return bundleFilterRows_(rows,f);}

/** Build the joins once, rather than scan every component and barcode for every package. */
function bundleViewContext_(){
  const ctx={variants:indexBy_(db_('PRODUCT_VARIANTS').rows(),'VariantID'),products:indexBy_(db_('MASTER_PRODUCTS').rows(),'ProductID'),brands:indexBy_(db_('MASTER_BRANDS').rows(),'BrandID'),components:{},barcodes:{}};
  db_('BUNDLE_COMPONENTS').rows().forEach(c=>{if(c.Status===STATUS.ACTIVE)(ctx.components[c.BundleID]||(ctx.components[c.BundleID]=[])).push(c);});
  db_('VARIANT_BARCODES').rows().forEach(b=>{if(b.Status==='ACTIVE'&&b.BundleID&&!ctx.barcodes[b.BundleID])ctx.barcodes[b.BundleID]=b;});
  return ctx;
}

function bundleView_(b, ctx) {
  ctx = ctx || { variants: indexBy_(db_('PRODUCT_VARIANTS').rows(), 'VariantID'), products: indexBy_(db_('MASTER_PRODUCTS').rows(), 'ProductID') };
  if(!ctx.brands)ctx.brands=indexBy_(db_('MASTER_BRANDS').rows(),'BrandID');
  if(!ctx.categories)ctx.categories=indexBy_(db_('MASTER_CATEGORIES').rows(),'CategoryID');
  const comps = (ctx.components ? (ctx.components[b.BundleID]||[]).slice() : db_('BUNDLE_COMPONENTS').filter((c) => c.BundleID === b.BundleID && c.Status === STATUS.ACTIVE))
    .sort((x, y) => x.SortOrder - y.SortOrder)
    .map((c) => {
      const v = ctx.variants[c.VariantID] || {};
      const p = ctx.products[v.ProductID] || {};
      return { id: c.ComponentID, variantId: c.VariantID, productId: v.ProductID, categoryName:(ctx.categories[p.CategoryID]||{}).CategoryName||'',brandId:p.BrandID||'',brandName:(ctx.brands[p.BrandID]||{}).BrandName||'', imageUrl:v.ImageUrl||p.ImageUrl||'', parentSku:p.ProductCode||'', sku: v.SKU, name: cleanText((p.ProductName || '') + (v.IsDefault ? '' : ' ' + (v.VariantName || ''))), quantity: c.Quantity, selectable: c.Selectable, skuStatus: v.Status === STATUS.ACTIVE && p.Status === STATUS.ACTIVE ? STATUS.ACTIVE : v.Status !== STATUS.ACTIVE ? v.Status : p.Status, baseUnit: p.BaseUnit };
    });
  const bc = ctx.barcodes ? ctx.barcodes[b.BundleID] : db_('VARIANT_BARCODES').find((x) => x.BundleID === b.BundleID && x.Status === 'ACTIVE');
  return { imageUrl:b.ImageUrl||(b.BundleType==='MULTIPACK'&&comps[0]?comps[0].imageUrl:'')||'', id: b.BundleID, sku: b.BundleSKU, type: b.BundleType, typeLabel: BUNDLE_TYPES[b.BundleType], name: b.BundleName, stockMode: b.StockMode, stockable: b.Stockable === 'STOCKABLE', pickQuantity: b.PickQuantity, status: b.Status, description: b.Description || '', version: b.Version, barcode: bc ? bc.Code : '', barcodeType: bc ? bc.BarcodeType : '', components: comps, createdAt: b.CreatedAt, updatedAt: b.UpdatedAt };
}

function bundleListRows_(){
  const ctx=bundleViewContext_();
  return db_('BUNDLE_MASTERS').filter(b=>b.BundleType!=='REQUEST_MIX').map(b=>bundleView_(b,ctx)).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
function bundleList_(f){return bundleFilterRows_(bundleListRows_(),f);}
function bundleFilterRows_(all,f) {
  f = f || {};
  const q = String(f.search || '').toUpperCase();
  let rows = all.filter(b=>(!f.type||b.type===f.type)&&(f.status==='all'||!f.status?b.status!==STATUS.ARCHIVED||f.status==='all':b.status===f.status));
  if (f.variantId) rows = rows.filter((b) => b.components.some((c) => c.variantId === f.variantId));
  if (f.productId) rows = rows.filter((b) => b.components.some((c) => c.productId === f.productId));
  if (q) rows = rows.filter((b) => [b.sku, b.name, b.barcode].concat(b.components.map((c) => c.sku + ' ' + c.name)).join(' ').toUpperCase().indexOf(q) >= 0);
  return paginate_(rows, f.page, Math.min(Number(f.pageSize) || 50, 200));
}

function bundleGet_(id) {
  const b = db_('BUNDLE_MASTERS').byId(id);
  if (!b) throw new AppError('Bundle tidak ditemukan', [], 'NOT_FOUND');
  return bundleView_(b);
}

function bundleSave_(user, input, opts) {
  opts = opts || {};
  const T = db_('BUNDLE_MASTERS');
  const errs = [];
  const err = (path, message, code) => errs.push({ path, message, code: code || 'INVALID' });
  const existing = input.id ? T.byId(input.id) : null;
  if (input.id && !existing) throw new AppError('Bundle tidak ditemukan', [], 'NOT_FOUND');
  if (existing && input.version !== undefined && input.version !== null && Number(input.version) !== existing.Version) throw new AppError('Bundle baru saja diubah pengguna lain. Muat ulang.', [], 'STALE_VERSION');
  if (existing && existing.Status === STATUS.ARCHIVED) throw new AppError('Bundle yang diarsipkan tidak dapat diubah');
  const type = existing ? existing.BundleType : input.type;
  if (type === 'REQUEST_MIX') throw new AppError('Paket pilih sendiri tidak tersedia. Gunakan MP atau BD dengan isi tetap.', [], 'VALIDATION_FAILED');
  if (!BUNDLE_TYPES[type]) err('type', 'Pilih jenis: Paket Produk Sama, Paket Kombinasi, atau Paket Pilih Sendiri');
  if (existing && input.type && input.type !== existing.BundleType) err('type', 'Jenis bundle tidak dapat diubah setelah tersimpan (SKU permanen)');
  const name = cleanText(input.name);
  if (name.length < 3 || name.length > 120) err('name', 'Nama bundle 3–120 karakter');
  const stockMode = input.stockMode === 'PREASSEMBLED' ? 'PREASSEMBLED' : 'VIRTUAL';
  if (type === 'REQUEST_MIX' && stockMode === 'PREASSEMBLED') err('stockMode', 'Request mix selalu virtual — isinya baru ditentukan saat pesanan');
  const comps = (input.components || []).map((c, i) => ({ i, variantId: c.variantId, quantity: Number(c.quantity), selectable: type === 'REQUEST_MIX' ? true : false }));
  const seen = {};
  comps.forEach((c) => {
    const path = 'components.' + c.i;
    if (seen[c.variantId]) err(path, 'Komponen ganda — gabungkan jumlahnya');
    seen[c.variantId] = 1;
    if (!(Number.isInteger(c.quantity) && c.quantity >= 1 && c.quantity <= 1000)) err(path + '.quantity', 'Jumlah bilangan bulat 1–1.000');
    const v = db_('PRODUCT_VARIANTS').byId(c.variantId);
    const keepOld = existing && db_('BUNDLE_COMPONENTS').find((x) => x.BundleID === existing.BundleID && x.VariantID === c.variantId && x.Status === STATUS.ACTIVE);
    if (!keepOld) {
      try {
        assertUsableVariant_(v, path);
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        err(path, e.message);
      }
    } else if (!v) err(path, 'Komponen tidak ditemukan');
  });
  if (type === 'MULTIPACK' && (comps.length !== 1 || !(comps[0] && comps[0].quantity >= 2))) err('components', 'Paket Produk Sama = tepat 1 Kode SKU Produk dengan jumlah minimal 2');
  if (type === 'MIXED' && comps.length < 2) err('components', 'Paket Kombinasi minimal 2 Kode SKU Produk berbeda');
  let pick = null;
  if (type === 'REQUEST_MIX') {
    pick = Number(input.pickQuantity);
    if (comps.length < 2) err('components', 'Request mix minimal 2 pilihan Child SKU');
    if (!(Number.isInteger(pick) && pick >= 2 && pick <= 1000)) err('pickQuantity', 'Jumlah isi paket (dipilih customer) bilangan bulat ≥ 2');
  }
  // duplikasi definisi
  const key = masterNameKey(name);
  if (name && T.find((b) => b.NameKey === key && b.BundleID !== (existing && existing.BundleID) && b.Status !== STATUS.ARCHIVED)) err('name', 'Nama bundle sudah dipakai', 'DUPLICATE');
  if (type === 'MULTIPACK' && comps.length === 1) {
    const byBundle={};db_('BUNDLE_COMPONENTS').rows().forEach(c=>{if(c.Status===STATUS.ACTIVE)(byBundle[c.BundleID]||(byBundle[c.BundleID]=[])).push(c);});
    const same = T.filter((b) => b.BundleType === 'MULTIPACK' && b.BundleID !== (existing && existing.BundleID) && b.Status !== STATUS.ARCHIVED).find((b) => {
      const bc = byBundle[b.BundleID]||[];
      return bc.length === 1 && bc[0].VariantID === comps[0].variantId && bc[0].Quantity === comps[0].quantity;
    });
    if (same) err('components', `Multipack yang sama sudah ada: ${same.BundleSKU} ${same.BundleName}`, 'DUPLICATE');
  }
  // paket yang sudah aktif/dipakai: komposisi & mode stok tidak boleh diubah (makna SKU paket tetap) → buat paket baru
  if (existing && existing.Status !== STATUS.DRAFT) {
    const cur = db_('BUNDLE_COMPONENTS').filter((x) => x.BundleID === existing.BundleID && x.Status === STATUS.ACTIVE);
    const sig = (list) => list.map((x) => x.variantId + '×' + x.quantity).sort().join('|');
    const changed = sig(cur.map((x) => ({ variantId: x.VariantID, quantity: x.Quantity }))) !== sig(comps) || (type === 'REQUEST_MIX' && Number(existing.PickQuantity) !== pick) || existing.StockMode !== stockMode;
    if (changed) err('components', `Komposisi paket ${existing.BundleSKU} tidak dapat diubah karena sudah aktif. Buat paket baru (kode baru), lalu nonaktifkan paket lama.`, 'LOCKED');
  }
  if (errs.length) throw new AppError('Periksa kembali paket (' + errs.length + ' masalah)', errs, 'VALIDATION_FAILED');

  const ts = now_();
  let b;
  const fields = { BundleName: name, NameKey: key, StockMode: stockMode, Stockable: stockMode === 'PREASSEMBLED' ? 'STOCKABLE' : 'NON_STOCKABLE', PickQuantity: pick, Description: cleanText(input.description).slice(0, 500), UpdatedBy: user.email, UpdatedAt: ts };
  const before = existing ? bundleView_(existing) : null;
  if (existing) {
    b = existing;
    T.update(b, Object.assign(fields, { Version: (b.Version || 1) + 1 }));
  } else {
    const sku = bundleAllocateSku_(type);
    const status = input.saveAsDraft ? STATUS.DRAFT : STATUS.ACTIVE;
    b = T.insert(Object.assign({ BundleID: uuid_(), BundleSKU: sku, BundleType: type, Status: status, CreatedBy: user.email, CreatedAt: ts, Version: 1 }, fields));
    recordLifecycle_(user, 'bundle', b.BundleID, '', '', status, 'Registrasi bundle');
  }
  // BOM: komponen lama yang tidak dikirim → nonaktif (histori tetap ada); yang ada diperbarui; baru ditambahkan
  const C = db_('BUNDLE_COMPONENTS');
  const old = C.filter((c) => c.BundleID === b.BundleID && c.Status === STATUS.ACTIVE);
  old.forEach((c) => !seen[c.VariantID] && C.update(c, { Status: STATUS.INACTIVE }));
  comps.forEach((c, i) => {
    const ex = old.find((o) => o.VariantID === c.variantId);
    if (ex) {
      if (ex.Quantity !== c.quantity || ex.SortOrder !== i + 1) C.update(ex, { Quantity: c.quantity, SortOrder: i + 1, Selectable: c.selectable });
    } else C.insert({ ComponentID: uuid_(), BundleID: b.BundleID, VariantID: c.variantId, Quantity: c.quantity, Selectable: c.selectable, Status: STATUS.ACTIVE, SortOrder: i + 1, CreatedAt: ts });
  });
  // barcode bundle (opsional): GTIN produsen untuk paket, atau barcode internal
  const bcErrs = [];
  const curRow = db_('VARIANT_BARCODES').find((x) => x.BundleID === b.BundleID && x.Status === 'ACTIVE');
  const rec = { GTIN: curRow && curRow.BarcodeType === 'GTIN' ? curRow.Code : '', InternalBarcode: curRow && curRow.BarcodeType === 'INTERNAL' ? curRow.Code : '' };
  applyBarcode_(user, input.barcode, { bundleId: b.BundleID }, rec, input.barcodeChangeReason, 'barcode', 'Bundle ' + name, bcErrs);
  if (bcErrs.length) throw new AppError('Periksa kembali barcode bundle', bcErrs, 'VALIDATION_FAILED');
  const after = bundleView_(b);
  if (opts.dryRun) return after;
  audit_(user.email, existing ? 'bundle.update' : 'bundle.create', 'bundle', b.BundleID, before, after);
  return after;
}

function bundleSetStatus_(user, input) {
  const b = db_('BUNDLE_MASTERS').byId(input.id);
  if (!b) throw new AppError('Bundle tidak ditemukan', [], 'NOT_FOUND');
  if (!LIFECYCLE[input.status]) throw new AppError('Status tidak dikenal');
  if (!lifecycleCheck_(b.Status, input.status, input.reason, 'Bundle ' + b.BundleSKU)) return bundleView_(b);
  if (input.status === STATUS.ACTIVE) {
    if(b.Status===STATUS.INACTIVE&&shopeeCleanupInactiveIds_().has('bundle:'+b.BundleID))restoreShopeeCleanupComponents_(user,db_('BUNDLE_COMPONENTS').filter(c=>c.BundleID===b.BundleID&&c.Status===STATUS.ACTIVE).map(c=>db_('PRODUCT_VARIANTS').byId(c.VariantID)).filter(Boolean),'Diaktifkan kembali bersama paket '+b.BundleSKU+': '+cleanText(input.reason||'Paket akan dijual kembali'));
    const bad = bundleView_(b).components.filter((c) => c.skuStatus !== STATUS.ACTIVE);
    if (bad.length) throw new AppError('Komponen tidak aktif: ' + bad.map((c) => c.sku).join(', ') + '. Ganti komponennya dulu.');
  }
  const from = b.Status;
  db_('BUNDLE_MASTERS').update(b, { Status: input.status, UpdatedBy: user.email, UpdatedAt: now_(), Version: (b.Version || 1) + 1 });
  recordLifecycle_(user, 'bundle', b.BundleID, '', from, input.status, input.reason);
  audit_(user.email, 'bundle.status', 'bundle', b.BundleID, { status: from }, { status: input.status }, { reason: cleanText(input.reason) });
  return bundleView_(b);
}

/**
 * Komposisi aktual untuk pemenuhan pesanan (dipakai sistem fulfillment/inventory — TIDAK mengurangi stok di sini).
 * MULTIPACK/MIXED → BOM default. REQUEST_MIX → selections [{variantId|sku, quantity}] wajib, total = PickQuantity,
 * hanya dari daftar pilihan & Child SKU aktif.
 */
function bundleResolve_(input) {
  const b = db_('BUNDLE_MASTERS').byId(input.id) || db_('BUNDLE_MASTERS').find((x) => x.BundleSKU === String(input.sku || '').toUpperCase());
  if (!b) throw new AppError('Bundle tidak ditemukan', [], 'NOT_FOUND');
  const view = bundleView_(b);
  if (view.status !== STATUS.ACTIVE) throw new AppError(`Bundle ${view.sku} berstatus ${STATUS_LABEL[view.status]}`);
  const lines = [];
  if (view.type !== 'REQUEST_MIX') view.components.forEach((c) => lines.push({ variantId: c.variantId, sku: c.sku, name: c.name, quantity: c.quantity }));
  else {
    const pool = indexBy_(view.components, 'variantId');
    const bySku = indexBy_(view.components, 'sku');
    const errs = [];
    let total = 0;
    (input.selections || []).forEach((s, i) => {
      const c = pool[s.variantId] || bySku[String(s.sku || '').toUpperCase()];
      const q = Number(s.quantity);
      if (!c) return errs.push({ path: 'selections.' + i, message: `${s.sku || s.variantId} bukan pilihan bundle ini` });
      if (c.skuStatus !== STATUS.ACTIVE) return errs.push({ path: 'selections.' + i, message: `${c.sku} tidak aktif` });
      if (!(Number.isInteger(q) && q >= 1)) return errs.push({ path: 'selections.' + i, message: 'Jumlah tidak valid' });
      if (q > c.quantity) return errs.push({ path: 'selections.' + i, message: `${c.sku} maksimal ${c.quantity} per paket` });
      const ex = lines.find((l) => l.variantId === c.variantId);
      if (ex) ex.quantity += q;
      else lines.push({ variantId: c.variantId, sku: c.sku, name: c.name, quantity: q });
      total += q;
    });
    if (total !== view.pickQuantity) errs.push({ path: 'selections', message: `Total isi harus ${view.pickQuantity}, terpilih ${total}` });
    if (errs.length) throw new AppError('Komposisi request mix tidak valid', errs, 'VALIDATION_FAILED');
  }
  return { bundleSku: view.sku, bundleName: view.name, type: view.type, stockMode: view.stockMode, stockable: view.stockable, components: lines, note: view.stockable ? 'Bundle dirakit: stok dicatat pada SKU bundle; komponen dikurangi saat perakitan di sistem inventory.' : 'Bundle virtual: tidak punya stok sendiri — kurangi stok komponen sesuai komposisi ini.' };
}

/**
 * Cari / buat MULTIPACK virtual untuk (Child SKU × qty) — dipakai migrasi & import data lama.
 * Mengembalikan BundleID. Paket yang sama tidak pernah dibuat dua kali.
 */
function ensureMultipack_(user, variantId, qty, ts) {
  const ex = db_('BUNDLE_MASTERS')
    .filter((b) => b.BundleType === 'MULTIPACK' && b.Status !== STATUS.ARCHIVED)
    .find((b) => {
      const c = db_('BUNDLE_COMPONENTS').filter((x) => x.BundleID === b.BundleID && x.Status === STATUS.ACTIVE);
      return c.length === 1 && c[0].VariantID === variantId && c[0].Quantity === qty;
    });
  if (ex) return ex.BundleID;
  const v = db_('PRODUCT_VARIANTS').byId(variantId);
  const p = db_('MASTER_PRODUCTS').byId(v.ProductID);
  const sku = bundleAllocateSku_('MULTIPACK');
  let name = cleanText(p.ProductName + (v.IsDefault ? '' : ' ' + v.VariantName) + ' - Paket ' + qty + ' ' + p.BaseUnit).slice(0, 120);
  if (db_('BUNDLE_MASTERS').find((x) => x.NameKey === masterNameKey(name))) name = (name.slice(0, 110) + ' ' + sku).trim();
  const b = db_('BUNDLE_MASTERS').insert({ BundleID: uuid_(), BundleSKU: sku, BundleType: 'MULTIPACK', BundleName: name, NameKey: masterNameKey(name), StockMode: 'VIRTUAL', Stockable: 'NON_STOCKABLE', PickQuantity: null, Status: STATUS.ACTIVE, Description: 'Paket jual dari data lama', CreatedBy: user.email || user, CreatedAt: ts, UpdatedBy: user.email || user, UpdatedAt: ts, Version: 1 });
  db_('BUNDLE_COMPONENTS').insert({ ComponentID: uuid_(), BundleID: b.BundleID, VariantID: variantId, Quantity: qty, Selectable: false, Status: STATUS.ACTIVE, SortOrder: 1, CreatedAt: ts });
  return b.BundleID;
}
