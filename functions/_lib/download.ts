const formats:Record<string,string>={
  pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',txt:'text/plain',
  doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls:'application/vnd.ms-excel',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt:'application/vnd.ms-powerpoint',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};
export function downloadHeaders(path:string,title:string,size:number){
  const suffix=path.split('.').pop()?.toLowerCase()||'';
  const ext=Object.prototype.hasOwnProperty.call(formats,suffix)?suffix:'bin';
  const name=(title||'download').replace(/\.(pdf|jpeg|jpg|png|webp|txt|docx?|xlsx?|pptx?)$/i,'').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,120);
  return new Headers({'Content-Type':formats[ext]||'application/octet-stream','Content-Length':String(size),
    'Content-Disposition':'attachment; filename="'+name+'.'+ext+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
}
