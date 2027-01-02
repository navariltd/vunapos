import { useEffect, useRef, useState } from "react";
import { Camera, Paperclip, X } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { Sheet } from "../../../components/ui/Sheet";
import { trackCheckoutUpload } from "../checkoutUploads";
import type { CheckoutFieldDefinition } from "../types";
import { CheckoutPhotoCapture } from "./CheckoutPhotoCapture";

export function CheckoutAttachmentField({field, profile, value, disabled, invalid, errorId, onChange}: {
  field: CheckoutFieldDefinition; profile?: string; value: string; disabled?: boolean; invalid?: boolean; errorId?: string; onChange: (value: string) => void;
}) {
  const [busy,setBusy]=useState(false), [error,setError]=useState("");
  const [sourceOpen,setSourceOpen]=useState(false);
  const [cameraOpen,setCameraOpen]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const active=useRef<AbortController|null>(null), finish=useRef<(()=>void)|null>(null);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;active.current?.abort();finish.current?.();};},[]);
  async function upload(file?: File) {
    if(!file || busy || active.current || disabled || !profile)return;
    const ac=new AbortController();active.current=ac;
    const timeout=window.setTimeout(()=>ac.abort(),60000);
    const release=trackCheckoutUpload();finish.current=release;
    setBusy(true);setError("");
    try {
      const csrfResponse=await fetch("/api/method/vunapos.api.auth.get_csrf_token",{credentials:"same-origin",signal:ac.signal});
      const csrf=await csrfResponse.json();
      const token=csrf.message?.data?.csrf_token;
      if(!csrfResponse.ok || !token)throw Error("Your session could not be verified. Sign in again.");
      const body=new FormData();
      body.append("file",file);body.append("pos_profile",profile);
      body.append("transaction_doctype",field.doctype);body.append("fieldname",field.fieldname);
      const response=await fetch("/api/method/vunapos.api.checkout_attachments.upload",{
        method:"POST",credentials:"same-origin",headers:{"X-Frappe-CSRF-Token":token},body,signal:ac.signal,
      });
      const result=await response.json();
      if(!response.ok || !result.message?.file_url?.startsWith("/private/files/"))
        throw Error("Upload failed. Choose a valid PDF or image within the site's file-size limit, then retry.");
      if(!ac.signal.aborted)onChange(result.message.file_url);
    } catch(e) {
      if(mounted.current)setError(ac.signal.aborted?"Upload interrupted. Please retry.":e instanceof Error?e.message:"Could not upload. Please retry.");
    } finally {
      release();
      window.clearTimeout(timeout);
      active.current=null;
      if(mounted.current)setBusy(false);
      if(input.current)input.current.value="";
    }
  }
  const blocked=disabled || busy || !profile;
  let filename=value.split("/").pop() || "Attachment";
  try { filename=decodeURIComponent(filename); } catch { /* Keep malformed legacy names readable. */ }
  return <div className={`space-y-2 rounded-md border bg-surface p-3 pt-4 ${invalid ? "border-error" : "border-outline-variant"}`}>
    {value && <div className="flex min-w-0 items-center gap-2">
      <Paperclip size={16} className="shrink-0 text-on-surface-variant"/>
      <a href={value.startsWith("/private/files/") ? value : undefined} target="_blank" rel="noreferrer"
        className="min-w-0 flex-1 break-all text-sm text-primary underline">{filename}</a>
      <Button type="button" variant="ghost" disabled={blocked} aria-label={"Remove "+field.label} onClick={()=>onChange("")}><X size={16}/></Button>
    </div>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined} disabled={blocked} onClick={()=>setSourceOpen(true)}><Paperclip size={16}/> {value?"Replace file":"Attach file"}</Button>
    </div>
    <div onKeyDown={event=>{event.stopPropagation();if(event.key==="Escape"){event.preventDefault();setSourceOpen(false);}}}>
    <Sheet isOpen={sourceOpen} title="Attach file" onClose={()=>setSourceOpen(false)}>
      <div className="grid gap-2">
        <Button type="button" variant="outline" autoFocus disabled={blocked} onClick={()=>{setSourceOpen(false);setCameraOpen(true);}}><Camera size={16}/> Take photo</Button>
        <Button type="button" variant="outline" disabled={blocked} onClick={()=>{setSourceOpen(false);input.current?.click();}}><Paperclip size={16}/> Choose file</Button>
      </div>
    </Sheet>
    </div>
    <input ref={input} type="file" className="hidden" aria-label={field.label}
      accept={field.fieldtype==="Attach Image"?"image/jpeg,image/png,image/webp,image/gif":"application/pdf,image/jpeg,image/png,image/webp,image/gif"}
      onChange={e=>void upload(e.target.files?.[0])} disabled={blocked}/>
    {cameraOpen && <CheckoutPhotoCapture disabled={blocked} onClose={()=>setCameraOpen(false)}
      onCapture={file=>{setCameraOpen(false);void upload(file);}}/>}
    {busy && <p role="status" className="text-sm text-on-surface-variant">Uploading…</p>}
    {busy && <Button type="button" variant="ghost" onClick={()=>active.current?.abort()}>Cancel upload</Button>}
    {error && <p role="alert" className="text-sm text-error">{error}</p>}
  </div>;
}
