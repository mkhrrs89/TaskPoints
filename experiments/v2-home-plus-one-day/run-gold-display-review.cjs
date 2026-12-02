'use strict';
// Keep the original suite byte-for-byte unchanged. Compose a disposable sibling
// to reuse its real loopback server, browser instrumentation, and fixture setup.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const original=path.join(__dirname,'run-full-home.cjs');
const temporary=path.join(__dirname,'.gold-display-review-'+crypto.randomUUID()+'.cjs');
const registration="\n;require('./gold-display-review-cases.cjs')({test,assert,completionProfile,settlementFixture,ownedGoldPage,goldProof,useGoldAdjustment,openScoringPage,canonicalSnapshot,goldEntry,settleRollbackSourceMirror,configureContext,rollbackLoader,restoreCompletionCheckpoint});\n";
try {
  fs.writeFileSync(temporary,fs.readFileSync(original,'utf8')+registration,{flag:'wx'});
  const run=spawnSync(process.execPath,['--test','--test-name-pattern=M07 review',temporary],{stdio:'inherit',env:process.env});
  if(run.error) throw run.error;
  process.exitCode=run.status===null?1:run.status;
} finally { fs.rmSync(temporary,{force:true}); }
