import { collection, doc, onSnapshot, runTransaction, serverTimestamp, deleteField } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';
import { auth, db, ADMIN_EMAIL, ACCESS_SECTIONS, getKnownUserProfile, initHeaderAuth } from '../auth-shared.js';
const Model=window.AdminModel;
const year='2026';
function requireAdmin(){const user=auth.currentUser;if(user?.email?.toLowerCase()!==ADMIN_EMAIL)throw new Error('Sign in with the administrator account to continue.');return user;}
export const watchPeople=(next,error)=>onSnapshot(collection(db,'loginApprovals'),snapshot=>next(snapshot.docs.map(d=>({...d.data(),id:d.id}))),error);
export const watchMonths=(next,error)=>onSnapshot(collection(db,'competitions',year,'months'),snapshot=>next(snapshot.docs.map(d=>({...d.data(),id:d.id}))),error);
export async function saveAccess({base,draft,action,allowEmpty}){
  const user=requireAdmin();const ref=doc(db,'loginApprovals',base.id);
  return runTransaction(db,async transaction=>{
    const snapshot=await transaction.get(ref);if(!snapshot.exists())throw new Error('This account no longer exists.');
    if(auth.currentUser?.uid!==user.uid)throw new Error('Your sign-in changed. Reload before saving.');
    requireAdmin();
    const current=snapshot.data();
    const patch=Model.approvalChange({current,base,draft,action,allowEmpty,allowedSections:ACCESS_SECTIONS.map(s=>s.id),protectedPerson:getKnownUserProfile(current.email)?.autoApprove?getKnownUserProfile(current.email).person:''});
    transaction.update(ref,{...patch,reviewedAt:serverTimestamp(),reviewedBy:user.email});
    return {...patch,reviewedBy:user.email};
  });
}
export async function setMonthLock(id,locked,expected){
  const user=requireAdmin();if(!Model.monthRows([]).some(m=>m.id===id))throw new Error('Unknown competition month');
  const ref=doc(db,'competitions',year,'months',id);
  await runTransaction(db,async transaction=>{
    const snapshot=await transaction.get(ref);const record=snapshot.data()||{};
    if(auth.currentUser?.uid!==user.uid)throw new Error('Your sign-in changed. Reload before saving.');requireAdmin();
    if((record.locked===true)!==expected)throw new Error('This month’s lock changed. Review the latest status and try again.');
    // Deliberately never touch state arrays, scores, or manualCounts.
    transaction.set(ref,{locked,lockedAt:locked?serverTimestamp():deleteField(),lockedBy:locked?user.email:deleteField(),updatedAt:serverTimestamp()},{merge:true});
  });
}
export { auth, ADMIN_EMAIL, ACCESS_SECTIONS, getKnownUserProfile, initHeaderAuth };

// Explicit administrator recovery, never part of public scoreboard loading.
export async function restoreFebruary(base){
  const user=requireAdmin();const Recovery=window.PlateRecovery;
  const expected=Recovery.fingerprint(base);const ref=doc(db,'competitions','2026','months','february');
  return runTransaction(db,async transaction=>{
    const snapshot=await transaction.get(ref);const current=snapshot.exists()?snapshot.data():null;
    if(auth.currentUser?.uid!==user.uid)throw new Error('Your sign-in changed. Reload before recovering scores.');requireAdmin();
    const recovery=Recovery.plan(current,expected);if(recovery.alreadyRestored)return {alreadyRestored:true};
    transaction.set(ref,{
      ...recovery.patch,
      lockedAt:current?.locked===true&&current.lockedAt?current.lockedAt:serverTimestamp(),
      lockedBy:current?.locked===true&&current.lockedBy?current.lockedBy:user.email,
      updatedAt:serverTimestamp(),
      historicalRecovery:{source:Recovery.SOURCE,restoredBy:user.email,restoredAt:serverTimestamp(),previousRecord:current},
    },{merge:true});
    return {alreadyRestored:false};
  });
}

export async function aiConfiguration(uid) {
  requireAdmin();
  return runTransaction(db, async tx => {
    const feature = await tx.get(doc(db,'businessFeatureSettings',uid));
    const platform = await tx.get(doc(db,'businessAiConfig','platform'));
    const month = new Date().toISOString().slice(0,7);
    const usage = await tx.get(doc(db,'businesses',uid,'aiUsage',month));
    return { feature: feature.data() || { version:0, aiEstimates:{enabled:false,monthlyLimit:100} }, platform:platform.data() || {version:0,enabled:false}, usage:usage.data() || {used:0,inputTokens:0,outputTokens:0}, month };
  });
}
export async function saveAiConfiguration(uid, base, draft, platformOnly=false) {
  const user=requireAdmin();
  const limit=Number(draft.monthlyLimit);
  if(!platformOnly&&(String(draft.monthlyLimit).trim()===''||!Number.isInteger(limit)||limit<0||limit>10000))throw new Error('Use a monthly allowance from 0 to 10000');
  return runTransaction(db,async tx=>{
    const ref=platformOnly?doc(db,'businessAiConfig','platform'):doc(db,'businessFeatureSettings',uid);
    const current=(await tx.get(ref)).data()||{version:0};
    if(auth.currentUser?.uid!==user.uid)throw new Error('Your sign-in changed');requireAdmin();
    if((current.version||0)!==base.version)throw new Error('Add-on settings changed. Reload before saving.');
    const value={version:base.version+1,updatedAt:serverTimestamp(),updatedBy:user.email,...(platformOnly?{enabled:draft.enabled===true}:{aiEstimates:{enabled:draft.enabled===true,monthlyLimit:limit}})};
    tx.set(ref,value);return value;
  });
}
