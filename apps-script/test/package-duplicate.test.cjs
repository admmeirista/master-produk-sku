const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('duplicate active package copies editable components, clears identity and barcode, and creates a new package with a fifth item',async()=>{
 const forms=[],draws=[],barcodes=[],requests=[];let current;
 const c={esc:String,icon:()=>'',can:()=>true,App:{page:'bundles'},uid:()=> 'new-request',toast(){},feList:String,
 document:{createElement:()=>({})},
 modal(html){const elements={};current={html,elements,close(){this.closed=true;}};for(const match of html.matchAll(/id="([^"]+)"/g))elements['#'+match[1]]={value:'',innerHTML:'',classList:{toggle(){}}};elements['#bpName'].value=html.match(/id="bpName" value="([^"]*)"/)[1];elements['#bpSave'].parentNode={insertBefore(node){elements['#'+node.id]=node;}};forms.push(current);return current;},
 $(selector,m){return (m||current).elements[selector]||null;},
 packageLines(host,o){draws.push(o);return {focus(){}};},packageBarcode(host,data){barcodes.push(data);return {get:()=>({mode:'none',code:''})};},
 shopeeSelectionValid:(type,lines)=>lines.length>=2,busy:(btn,p)=>p,api:(action,p)=>{requests.push({action,p});return Promise.resolve({id:'new',sku:'BD000012'});}};
 vm.runInNewContext(fs.readFileSync('apps-script/src/PackageForm.html','utf8').replace(/<\/?script>/g,''),c);
 c.packageLines=(host,o)=>{draws.push(o);return {focus(){}};};c.packageBarcode=(host,data)=>{barcodes.push(data);return {get:()=>({mode:'none',code:''})};};
 const original={id:'old',sku:'BD000011',version:4,type:'MIXED',status:'ACTIVE',name:'Empat barang',barcodeType:'GTIN',barcode:'8998824552893',components:[1,2,3,4].map(i=>({sku:'PRD00000'+i+'-001',variantId:'v'+i,name:'Barang '+i,brandId:'brand'+i,brandName:'Brand '+i,quantity:i}))};
 c.bundleEditor(original.id,()=>{},original);assert.equal(draws.at(-1).writable,false);forms[0].elements['#bpDuplicate'].onclick();
 assert.equal(forms[0].closed,true);assert.equal(draws.at(-1).writable,true);assert.equal(draws.at(-1).lines.length,4);assert.equal(draws.at(-1).lines[3].quantity,4);assert.equal(draws.at(-1).lines[3].brandId,'brand4');assert.deepEqual(JSON.parse(JSON.stringify(barcodes.at(-1))),{gtin:'',internalBarcode:''});assert.ok(!current.elements['#bpDuplicate']);assert.ok(current.elements['#bpDraft']);
 current.elements['#bpAdd'].onclick();const fifth=draws.at(-1).lines[4];assert.equal(fifth.quantity,1);Object.assign(fifth,{sku:'PRD000005-001',variantId:'v5',name:'Barang 5'});current.elements['#bpName'].value='Lima barang';current.elements['#bpSave'].onclick();await new Promise(setImmediate);
 assert.equal(requests.length,1);assert.equal(requests[0].action,'bundle.save');assert.equal(requests[0].p.id,undefined);assert.equal(requests[0].p.version,undefined);assert.equal(requests[0].p.components.length,5);assert.equal(requests[0].p.saveAsDraft,false);assert.equal(original.components.length,4);assert.equal(original.barcode,'8998824552893');
});
