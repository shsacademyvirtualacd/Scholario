/** A staff claim is usable only when the database confirms the exact authenticated profile. */
export function staffClaimConfirmed(value: unknown,userId:string):boolean {
  if(!value || typeof value!=='object' || !userId)return false;
  const receipt=value as {linked?:unknown;profile_id?:unknown;needs_admin_confirmation?:unknown};
  return receipt.linked===true && receipt.profile_id===userId && receipt.needs_admin_confirmation!==true;
}
