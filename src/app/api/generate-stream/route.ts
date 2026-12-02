import {generateGame} from '@/lib/generation';
import {redact} from '@/lib/providers';
import {withGenerationSignal} from '@/lib/generationContext';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
export async function POST(req:Request) {
  const body=Object.fromEntries((await req.formData()).entries());
  const encoder=new TextEncoder();
  const cancellation=new AbortController();
  let connected=true;
  let cleanup=()=>{};
  const cancel=(reason?:unknown)=>{
    connected=false;
    cancellation.abort(reason);
    cleanup();
  };
  return new Response(new ReadableStream({start(controller) {
    const emit=async(event:any)=>{
      if(!connected) return;
      try {controller.enqueue(encoder.encode(JSON.stringify({...event,ts:new Date().toISOString()})+'\n'));}
      catch {cancel();}
    };
    const disconnected=()=>{
      cancel(req.signal.reason);
      try {controller.close();} catch {}
    };
    // Image and model requests can be silent for minutes; keep the HTTP response active.
    const heartbeat=setInterval(()=>void emit({type:'log',level:'info',message:'生成仍在进行，请稍候…'}),15000);
    cleanup=()=>{clearInterval(heartbeat);req.signal.removeEventListener('abort',disconnected);};
    req.signal.addEventListener('abort',disconnected,{once:true});
    if(req.signal.aborted) {disconnected();return;}
    void emit({type:'log',level:'info',message:'生成任务已连接'});
    void withGenerationSignal(cancellation.signal,()=>generateGame(body,emit))
      .catch(error=>{if(!cancellation.signal.aborted) return emit({type:'fatal',error:redact(String(error?.message||error))});})
      .finally(()=>{
        cleanup();
        if(connected) try {controller.close();} catch {}
        connected=false;
      });
  },cancel(reason){cancel(reason);}}),{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'}});
}
