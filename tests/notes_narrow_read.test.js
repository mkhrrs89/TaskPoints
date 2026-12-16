const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const files = Object.fromEntries(['toolbar.js','notes.html'].map(name=>[name,fs.readFileSync(path.join(__dirname,'..',name),'utf8')]));

function run(path,values,options={}){
 const html=files[path],toolbar=path==='toolbar.js';
 const name=toolbar?'getBestNotesTextFromStorageFallback':'getBestNotesTextFromStorage';
 const start=html.indexOf('function '+name+'()'),end=html.indexOf('function '+(toolbar?'syncNotesStorageLocationsFallback':'syncNotesStorageLocations')+'(',start);
 assert.ok(start>=0&&end>start);
 let reads=0,projected=0;
 const storage={getItem:k=>Object.hasOwn(values,k)?values[k]:null};
 const core={readTaskPointsStoredState(){reads++;return {notes:options.notes??'legacy notes'}}};
 if(!options.legacy)core.readTaskPointsStoredUiFields=fields=>{assert.deepEqual(fields,['notes']);projected++;return {notes:options.notes??'legacy notes'}};
 const args={localStorage:storage,window:{TaskPointsCore:core},TaskPointsCore:core,STORAGE_KEY:'taskpoints_v1',STORAGE_KEY_FALLBACK:'taskpoints_v1',NOTES_STORAGE_KEY:'taskpoints_notes_v1',NOTES_DIRTY_KEY:'taskpoints_notes_dirty_v1',NOTES_AUTHORITY_KEY:'taskpoints_notes_authoritative_v1'};
 const value=new Function(...Object.keys(args),html.slice(start,end)+';return '+name+'();')(...Object.values(args));
 return {value,reads,projected};
}
test('authoritative or dirty notes do not decode historical state, including intentional clear',()=>{
 for(const path of Object.keys(files))for(const marker of ['taskpoints_notes_dirty_v1','taskpoints_notes_authoritative_v1']) {
  assert.deepEqual(run(path,{taskpoints_v1:'raw',taskpoints_notes_v1:'',[marker]:'1'}),{value:'',reads:0,projected:0});
  assert.deepEqual(run(path,{taskpoints_v1:'raw',taskpoints_notes_v1:'short',[marker]:'1'}),{value:'short',reads:0,projected:0});
 }
});
test('unmarked legacy notes retain original selection and mixed-version fallback',()=>{
 for(const path of Object.keys(files)){
  assert.deepEqual(run(path,{taskpoints_v1:'raw',taskpoints_notes_v1:'short'}),{value:'legacy notes',reads:0,projected:1});
  assert.deepEqual(run(path,{taskpoints_v1:'raw',taskpoints_notes_v1:'longer notes in legacy cache'},{legacy:true}),{value:'longer notes in legacy cache',reads:1,projected:0});
  assert.deepEqual(run(path,{taskpoints_notes_v1:'offline note'}),{value:'offline note',reads:0,projected:0});
 }
});
