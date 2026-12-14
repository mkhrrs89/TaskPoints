;(function installGoldIncidentApply(global){
  'use strict';
  const PRIMARY='taskpoints_v1';
  const PAGE_LOCK='taskpoints_active_page_v1';
  const RECOVERY_LOCK='taskpoints_recovery_write_lock_v1';
  let attemptedCoreLoad=false, applying=false;

  function requireUnchanged(raw) {
    if(!raw || global.localStorage.getItem(PRIMARY)!==raw)
      throw Error('Saved data changed. Run a fresh preview.');
  }

  function loadCore(){
    // Keep preview-only browsing free of the mutation-capable app runtime.
    if(global.TaskPointsCore?.commitGoldIncidentRepair) return Promise.resolve();
    attemptedCoreLoad=true;
    return new Promise((resolve,reject)=>{
      const script=global.document.createElement('script');
      script.src='/scoring_core.js';
      script.onload=()=>resolve();
      script.onerror=()=>reject(Error('Protected storage runtime could not be loaded. Reload before trying again.'));
      global.document.head.appendChild(script);
    });
  }

  async function apply(approved,notify=()=>{}){
    if(applying)throw Error('A Gold incident repair is already running.');
    if(!approved?.raw||!approved?.evidence||!approved?.preview)
      throw Error('Run a fresh repair preview first.');
    if(!approved.preview.metadataChanged&&!approved.preview.corrections.length)
      throw Error('No incident repair is needed.');
    if(attemptedCoreLoad||global.TaskPointsCore)
      throw Error('Reload this preview page before applying a repair.');
    if(typeof global.navigator?.locks?.request!=='function')
      throw Error('This browser cannot verify exclusive page access. No repair was applied.');
    applying=true;
    try{
      return await global.navigator.locks.request(PAGE_LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
        if(!lock)throw Error('Another TaskPoints page is active. Close other TaskPoints tabs, then preview again.');
        requireUnchanged(approved.raw);
        notify('Loading protected storage runtime…');
        await loadCore();
        const core=global.TaskPointsCore;
        if(!core?.__storageDataLossGuardInstalled||!core?.__recoveryWriteLockGuardInstalled
          ||typeof core.createVerifiedGoldRepairBackup!=='function'||typeof core.commitGoldIncidentRepair!=='function')
          throw Error('The required storage protection did not load. Reload; no correction applied.');
        requireUnchanged(approved.raw);
        notify('Creating and verifying an independent recovery snapshot…');
        const token=await core.createVerifiedGoldRepairBackup(approved.raw,'gold-incident-repair');
        requireUnchanged(approved.raw);
        notify('Applying only the approved Gold corrections…');
        const result=core.commitGoldIncidentRepair(approved.raw,approved.evidence,approved.preview,token);
        if(result?.verified!==true)throw Error('Repair could not be verified. Inspect the ledger and recovery snapshot before retrying.');
        // Require older pages to reload before saving. Do not clear the
        // existing restored hold or change IndexedDB Primary mode.
        let lockWarning='';
        try{
          const stamp=String(Date.now()).padStart(13,'0');
          const next={schemaVersion:1,active:true,token:global.crypto.randomUUID(),
            reason:'gold_incident_repair_verified',createdAtMs:stamp,createdAtISO:new Date(Number(stamp)).toISOString(),
            committedAtMs:stamp,committedAtISO:new Date(Number(stamp)).toISOString()};
          global.localStorage.setItem(RECOVERY_LOCK,JSON.stringify(next));
          if(JSON.parse(global.localStorage.getItem(RECOVERY_LOCK)||'null')?.token!==next.token)
            throw Error('Recovery lock readback mismatch');
        }catch(_){lockWarning='Gold was verified, but the reload lock could not be confirmed. Close every other TaskPoints page before continuing.';}
        return {result,lockWarning};
      });
    }finally{applying=false;}
  }
  global.TaskPointsGoldIncidentApply={apply,requiresReload:()=>attemptedCoreLoad||Boolean(global.TaskPointsCore)};
})(typeof window!=='undefined'?window:globalThis);
