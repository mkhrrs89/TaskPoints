(function setupCollectionRecovery() {
  const input = document.getElementById('collectionPackage');
  const restore = document.getElementById('restoreCollection');
  const forward = document.getElementById('forwardCollection');
  const forwardKey = document.getElementById('forwardCollectionKey');
  const readmit = document.getElementById('readmitCollection');
  const requestCode = document.getElementById('showDestinationCode');
  const destinationCode = document.getElementById('destinationCode');
  const status = document.getElementById('collectionRecoveryStatus');
  const runtime = window.TaskPointsStateRuntimeV2;
  let checkpoint;
  if (window.__TASKPOINTS_OWNED_TASK_SYNTHETIC__ !== true || !runtime) {
    input.disabled = true;
    status.textContent = 'This page requires the isolated synthetic environment.';
    return;
  }
  const resume=document.getElementById('resumeProfileRecovery');
  const params=new URL(window.location.href).searchParams;
  const requested=params.get('profile');
  const native=params.get('native');
  if (!requested && (native || params.get('sealNative')==='1')) {
    input.disabled=true;
    document.getElementById('nativeRecovery').hidden=false;
    const source=document.getElementById('nativeSource');
    const apply=document.getElementById('applyNativeRecovery');
    let verified;
    if (native) {
      source.value=native;
      source.disabled=true;
      apply.textContent='Restore verified native profile';
      apply.disabled=true;
      runtime.readIsolatedNativeProfileBackup(native).then(checkpoint=>{
        verified=checkpoint;
        status.textContent=`Verified native checkpoint at Task revision ${checkpoint.revision}.`;
        apply.disabled=false;
      }).catch(error=>{status.textContent=`Native recovery stopped. ${error.message}`;});
    }
    apply.addEventListener('click',async()=>{
      if (native && !confirm(`Restore the full synthetic profile sealed with “${source.selectedOptions[0].textContent}”? Images and other storage will be restored. A verified pre-recovery checkpoint is retained.`)) return;
      if (native && prompt('Final confirmation: type RESTORE in all capital letters.')!=='RESTORE') return;
      apply.disabled=true;
      try {
        if (native) {
          let id;
          try {id=await runtime.startIsolatedNativeProfileRecovery(native,verified.checksum);}
          catch (error) {
            if (error.message!=='profile_recovery_backup_lineage_unverified'
              || !confirm('Try historical recovery? Verified Task and reward history stays current.')) throw error;
            id=await runtime.startIsolatedNativeProfileRecovery(native,verified.checksum,true);
          }
          window.location.replace('rollback.html?profile='+encodeURIComponent(id));
        } else {
          await runtime.captureIsolatedNativeProfileBackup(source.value);
          status.textContent='Native copy and full-profile checkpoint verified.';
        }
      } catch (error) { status.textContent=`Native recovery stopped. ${error.message}`; }
      finally {apply.disabled=false;}
    });
    return;
  }
  Promise.resolve(requested || runtime.readIsolatedFullProfileRecovery()).then(actionId=>{
    if (!actionId) return;
    document.getElementById('profileRecovery').hidden=false;
    input.disabled=true;
    resume.addEventListener('click',async()=>{
      resume.disabled=true;
      status.textContent='Verifying full-profile recovery…';
      try {
        const result=await runtime.resumeIsolatedFullProfileRecovery(actionId);
        if (!result.confirmedDurable) throw new Error('Profile receipt could not be verified.');
        const matchup=result.receipt.intent.operation==='correct-settled-matchup';
        const photo=result.receipt.intent.operation==='change-player-photo';
        const roster=result.receipt.intent.operation==='change-game-roster';
        status.textContent=matchup ? 'Matchup and Gold adjustment verified.' : photo ? 'Player photo verified.'
          : roster ? 'Player change verified.' : 'Full profile verified.';
        document.getElementById(matchup ? 'openCorrectedMatchups' : photo || roster ? 'openRecoveredGame' : 'openRecoveredHome').hidden=false;
      } catch (error) {
        status.textContent=`Profile recovery is paused. ${error.message}`;
        resume.disabled=false;
      }
    });
    if (requested) resume.click();
  }).catch(error=>{if (requested) status.textContent=`Profile recovery is paused. ${error.message}`;});
  input.addEventListener('change', async () => {
    checkpoint = null;
    restore.disabled = true;
    forward.hidden = true;
    forwardKey.value = '';
    destinationCode.textContent = '';
    status.textContent = '';
    const file = input.files[0];
    if (!file) return;
    try {
      const selected = JSON.parse(await file.text());
      const proof = await runtime.verifyIsolatedCollectionPackage(selected);
      if (input.files[0] !== file) return;
      if (proof.restorable) checkpoint = selected;
      restore.disabled = !proof.restorable;
      forward.hidden = !proof.restorable || !selected.authority?.publicKey;
      status.textContent = `Verified ${proof.tasks} Tasks and ${proof.completions} completions. ${proof.restorable ? 'Ready to restore.' : 'This is a read-only backup.'}`;
    } catch (error) {
      if (input.files[0] === file) status.textContent = `Package refused. ${error.message}`;
    }
  });

  requestCode.addEventListener('click', async () => {
    if (!checkpoint) return;
    try {
      destinationCode.textContent = await runtime.getIsolatedCollectionDestination(checkpoint);
    } catch (error) { status.textContent = `Destination code unavailable. ${error.message}`; }
  });
  restore.addEventListener('click', async () => {
    if (!checkpoint || !confirm('Restore the verified checkpoint into this disposable V1 profile?')) return;
    readmit.disabled = restore.disabled = input.disabled = true;
    status.textContent = 'Restoring…';
    try {
      const proof = await runtime.restoreIsolatedTaskCompletionRollback(checkpoint);
      if (!proof.verified) throw new Error('Restore could not be verified.');
      status.textContent = 'Restore verified. You can open TaskPoints in this profile.';
    } catch (error) {
      status.textContent = `Restore did not complete. ${error.message}`;
    } finally { readmit.disabled = restore.disabled = input.disabled = false; }
  });

  readmit.addEventListener('click', async () => {
    if (!checkpoint || !confirm('Return this restored synthetic collection to V2? Close all other editing tabs before continuing.')) return;
    readmit.disabled = restore.disabled = input.disabled = true;
    status.textContent = 'Verifying the restored collection…';
    try {
      const proof = await runtime.readmitIsolatedDetachedCollection(checkpoint,forwardKey.value.trim());
      if (!proof.confirmedDurable) throw new Error('The new V2 owner could not be verified.');
      status.textContent = 'V2 ownership verified. You can open TaskPoints in this profile.';
      forwardKey.value = '';
    } catch (error) {
      status.textContent = `V2 handoff stopped. ${error.message}`;
    } finally { readmit.disabled = restore.disabled = input.disabled = false; }
  });
})();
